import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach } from "vitest";
import { LocalRepo } from "@/lib/repo/local";
import { createKeyStore, unlockKeyStore } from "@/lib/crypto";
import { VaultService, AlreadyImportedError } from "@/lib/vault-service";
import { parseImport } from "@/lib/parser";
import { createBackup, openBackup, restoreBackup, parseBackupFile } from "@/lib/backup";
import type { AccountQuery } from "@/lib/types";

const IT = 1000;
const Q = (over: Partial<AccountQuery> = {}): AccountQuery => ({ scope: "all", sort: "created_at", dir: "desc", limit: 1000, ...over });
let n = 0;

async function setup() {
  const repo = new LocalRepo(`test-${n++}`);
  const { record, keys } = await createKeyStore("master-pass", IT);
  await repo.saveKeyStore(record);
  return { repo, svc: new VaultService(repo, keys), record };
}

describe("vault service end-to-end (dev mode repo)", () => {
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => { ctx = await setup(); });

  it("creates the six default folders minus trash view (5 real folders)", async () => {
    const f = await ctx.repo.listFolders();
    expect(f.map((x) => x.name).sort()).toEqual(["ขายแล้ว", "พร้อมขาย", "ยังไม่จัดหมวดหมู่", "สต็อกใหม่", "สำรอง"].sort());
  });

  it("imports a mixed paste, encrypts passwords, blocks double submit", async () => {
    const { svc, repo } = ctx;
    const folder = (await repo.listFolders()).find((f) => f.systemKey === "ready")!;
    const parsed = parseImport("4782,68762186912,example_password_01\n73057845855 example_password_02\nID : 11-41680370\nPass : example_password_04");
    const prep = await svc.prepareImport(parsed.rows, folder.id);
    const res = await svc.commitImport(prep, { folderId: folder.id, status: "ready", tags: ["lot-1"], source: "paste", actions: new Map(), confirmOverwrite: false });
    expect(res.inserted).toBe(3);
    await expect(svc.commitImport(prep, { folderId: folder.id, status: "ready", tags: [], source: "paste", actions: new Map(), confirmOverwrite: false })).rejects.toBeInstanceOf(AlreadyImportedError);

    const rows = (await repo.queryAccounts(Q())).rows;
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.loginId === "68762186912")?.seqNo).toBe("4782");
    expect(rows.every((r) => r.tags.includes("lot-1") && r.status === "ready")).toBe(true);
    // stored ciphertext only
    const secrets = await repo.getSecrets(rows.map((r) => r.id));
    for (const ct of secrets.values()) expect(ct).not.toMatch(/example_password/);
    expect(await svc.reveal(rows.find((r) => r.loginId === "11-41680370")!.id)).toBe("example_password_04");
    // activity log never contains passwords
    const log = JSON.stringify(await repo.listActivity(100));
    expect(log).not.toMatch(/example_password/);
  });

  it("detects duplicates and only overwrites with explicit confirmation", async () => {
    const { svc, repo } = ctx;
    const [ready, reserve] = (await repo.listFolders()).filter((f) => f.systemKey === "ready" || f.systemKey === "reserve");
    const first = await svc.prepareImport(parseImport("111 pwA\n222 pwB").rows, ready.id);
    await svc.commitImport(first, { folderId: ready.id, status: "ready", tags: [], source: "paste", actions: new Map(), confirmOverwrite: false });

    const second = await svc.prepareImport(parseImport("111 pwA\n222 NEWPASS\n333 pwC\n333 pwC").rows, reserve.id);
    const kinds = second.rows.map((r) => second.dups.get(r.key)?.kind ?? "new");
    expect(kinds).toEqual(["exact_other_folder", "id_conflict", "new", "in_batch_exact"]);
    const id222 = second.rows[1].key;

    // update_existing without confirmation -> skipped, password unchanged
    const a = await svc.commitImport(second, { folderId: reserve.id, status: "reserve", tags: [], source: "paste", actions: new Map([[id222, "update_existing"]]), confirmOverwrite: false });
    expect(a.updated).toBe(0);
    const acc222 = (await repo.queryAccounts(Q({ search: "222", exact: true }))).rows[0];
    expect(await svc.reveal(acc222.id)).toBe("pwB");

    const third = await svc.prepareImport(parseImport("222 NEWPASS\n111 pwA").rows, reserve.id);
    const r = await svc.commitImport(third, {
      folderId: reserve.id, status: "reserve", tags: [], source: "paste", confirmOverwrite: true,
      actions: new Map([[third.rows[0].key, "update_existing"], [third.rows[1].key, "move_existing"]]),
    });
    expect(r).toMatchObject({ updated: 1, moved: 1 });
    expect(await svc.reveal(acc222.id)).toBe("NEWPASS");
    expect((await repo.queryAccounts(Q({ search: "111", exact: true }))).rows[0].folderId).toBe(reserve.id);
    expect((await repo.getStats()).duplicates).toBe(0);
  });

  it("bulk actions: status, tags, move, renumber, duplicate, delete/restore/purge", async () => {
    const { svc, repo } = ctx;
    const prep = await svc.prepareImport(parseImport(Array.from({ length: 20 }, (_, i) => `ID${i} pw${i}`).join("\n")).rows, null);
    await svc.commitImport(prep, { folderId: null, status: "new_stock", tags: [], source: "paste", actions: new Map(), confirmOverwrite: false });
    const ids = await repo.queryAccountIds(Q());
    const sold = ids.slice(0, 5);
    await svc.setStatus(sold, "sold");
    expect((await repo.getAccounts(sold)).every((a) => a.soldAt)).toBe(true);
    await svc.tags(ids.slice(0, 3), ["vip"], []);
    expect(await repo.countAccounts(Q({ tags: ["vip"] }))).toBe(3);
    const folder = await repo.createFolder({ name: "Batch", parentId: null, color: "blue", icon: "folder" });
    await svc.move(ids.slice(0, 10), folder.id, "Batch");
    expect(await repo.countAccounts(Q({ scope: "folder", folderId: folder.id }))).toBe(10);
    await svc.renumber(ids.slice(0, 3), 101, 4);
    expect((await repo.getAccounts(ids.slice(0, 3))).map((a) => a.seqNo)).toEqual(["0101", "0102", "0103"]);
    expect(await svc.duplicate(ids.slice(0, 2))).toBe(2);
    expect((await repo.getStats()).duplicates).toBe(2);
    await svc.softDelete(ids.slice(0, 4));
    expect(await repo.countAccounts(Q({ scope: "trash" }))).toBe(4);
    await svc.restore(ids.slice(0, 1));
    await svc.purge(ids.slice(1, 4));
    expect(await repo.countAccounts(Q({ scope: "trash" }))).toBe(0);
    expect((await repo.getStats()).total).toBe(19);
  });

  it("folders: subfolders, cycle prevention, deep duplicate, delete sends contents to trash", async () => {
    const { svc, repo } = ctx;
    const parent = await repo.createFolder({ name: "P", parentId: null, color: "blue", icon: "folder" });
    const child = await repo.createFolder({ name: "C", parentId: parent.id, color: "red", icon: "star" });
    await expect(repo.updateFolder(parent.id, { parentId: child.id })).rejects.toThrow("FOLDER_CYCLE");
    const prep = await svc.prepareImport(parseImport("a1 p1\na2 p2").rows, child.id);
    await svc.commitImport(prep, { folderId: child.id, status: "ready", tags: [], source: "paste", actions: new Map(), confirmOverwrite: false });
    await svc.duplicateFolder(parent, await repo.listFolders());
    const after = await repo.listFolders();
    expect(after.filter((f) => f.name === "C")).toHaveLength(2);
    expect((await repo.getStats()).total).toBe(4);
    await svc.deleteFolders([parent.id], after);
    expect((await repo.listFolders()).some((f) => f.id === child.id)).toBe(false);
    expect(await repo.countAccounts(Q({ scope: "trash" }))).toBe(2);
  });

  it("search: partial, exact, multi-ID, tags, folder name, favorites", async () => {
    const { svc, repo } = ctx;
    const f = (await repo.listFolders()).find((x) => x.systemKey === "ready")!;
    const prep = await svc.prepareImport(parseImport("00123 a\n00456 b\n99123 c").rows, f.id);
    await svc.commitImport(prep, { folderId: f.id, status: "ready", tags: ["x"], source: "paste", actions: new Map(), confirmOverwrite: false });
    expect(await repo.countAccounts(Q({ search: "123" }))).toBe(2);
    expect(await repo.countAccounts(Q({ search: "00123", exact: true }))).toBe(1);
    expect(await repo.countAccounts(Q({ multiIds: ["00123", "99123", "nope"] }))).toBe(2);
    expect(await repo.countAccounts(Q({ search: "พร้อมขาย" }))).toBe(3);
    const ids = await repo.queryAccountIds(Q());
    await svc.setFavorite([ids[0]], true);
    expect(await repo.countAccounts(Q({ favorite: true }))).toBe(1);
  });

  it("encrypted backup round-trips into a fresh vault without overwriting", async () => {
    const { svc, repo } = ctx;
    const f = await repo.createFolder({ name: "Games", parentId: null, color: "pink", icon: "gamepad" });
    const sub = await repo.createFolder({ name: "Lot A", parentId: f.id, color: "blue", icon: "folder" });
    const prep = await svc.prepareImport(parseImport("1,000111,pw-1\n2,000222,pw-2").rows, sub.id);
    await svc.commitImport(prep, { folderId: sub.id, status: "ready", tags: ["t1"], source: "paste", actions: new Map(), confirmOverwrite: false });

    const { blob, count } = await createBackup(svc, await repo.listFolders(), "backup-pw", null);
    expect(count).toBe(2);
    const fileText = JSON.stringify(blob);
    expect(fileText).not.toMatch(/pw-1|000111/);

    const other = await setup();
    const payload = await openBackup(parseBackupFile(fileText), "backup-pw");
    const sum = await restoreBackup(other.svc, payload, await other.repo.listFolders());
    expect(sum).toMatchObject({ inserted: 2, foldersCreated: 2 });
    const restored = (await other.repo.queryAccounts(Q())).rows;
    expect(restored.map((r) => r.loginId).sort()).toEqual(["000111", "000222"]);
    expect(restored.every((r) => r.tags.includes("t1") && r.status === "ready")).toBe(true);
    expect(await other.svc.reveal(restored.find((r) => r.loginId === "000111")!.id)).toBe("pw-1");
    // restoring again skips duplicates instead of overwriting
    const again = await restoreBackup(other.svc, payload, await other.repo.listFolders());
    expect(again).toMatchObject({ inserted: 0, skipped: 2, foldersCreated: 0 });
    await expect(openBackup(parseBackupFile(fileText), "wrong")).rejects.toThrow();
  });

  it("master password unlock works against persisted key store", async () => {
    const rec = await ctx.repo.getKeyStore();
    const keys = await unlockKeyStore(rec!, "master-pass");
    const svc2 = new VaultService(ctx.repo, keys);
    const id = await ctx.svc.createAccount({ loginId: "z", password: "zz", folderId: null, status: "ready" });
    expect(await svc2.reveal(id)).toBe("zz");
  });
});
