/**
 * High-level vault operations. Plaintext passwords exist only transiently in here,
 * right before encryption or right after an explicit reveal/copy/export.
 */
import type { AccountInsert, AccountMeta, AccountPatch, AccountQuery, AccountStatus, Folder, UserSettings } from "./types";
import type { VaultRepo } from "./repo/types";
import { chunks } from "./repo/types";
import { decryptSecret, encryptSecret, fingerprint, openBytes, sealBytes, type VaultKeys } from "./crypto";
import { detectDuplicates, type DupAction, type DupInfo, type ExistingRef } from "./duplicates";
import type { ParsedRow } from "./parser";
import { descendantIds } from "./query";
import type { ExportRow } from "./formatter";

export interface PreparedImport {
  idempotencyKey: string;
  rows: Array<ParsedRow & { accountId: string; hmac: string }>;
  dups: Map<string, DupInfo>;
}

export interface ImportOptions {
  folderId: string | null;
  status: AccountStatus;
  tags: string[];
  source: "paste" | "file" | "backup";
  actions: Map<string, DupAction>; // row key -> action (only for duplicate rows)
  confirmOverwrite: boolean; // must be true for update_existing to apply
  extra?: Map<string, Partial<AccountMeta>>; // row key -> metadata overrides (used by backup restore)
}

export interface ImportResult {
  inserted: number;
  updated: number;
  moved: number;
  skipped: number;
  batchId: string;
}

export class AlreadyImportedError extends Error {
  constructor() {
    super("This batch was already imported");
  }
}

const yieldToUI = () => new Promise((r) => setTimeout(r, 0));

export class VaultService {
  constructor(public repo: VaultRepo, private keys: VaultKeys) {}

  // ---------- secrets ----------
  async reveal(id: string): Promise<string> {
    const ct = (await this.repo.getSecrets([id])).get(id);
    if (!ct) throw new Error("Secret not found");
    return decryptSecret(this.keys, ct, id);
  }
  async revealMany(ids: string[], onProgress?: (done: number) => void): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    let done = 0;
    for (const c of chunks(ids)) {
      const cts = await this.repo.getSecrets(c);
      await Promise.all(c.map(async (id) => {
        const ct = cts.get(id);
        if (ct) out.set(id, await decryptSecret(this.keys, ct, id));
      }));
      done += c.length;
      onProgress?.(done);
      await yieldToUI();
    }
    return out;
  }

  private async encryptRow(id: string, password: string) {
    return { passwordCt: await encryptSecret(this.keys, password, id), passwordHmac: await fingerprint(this.keys, password) };
  }

  // ---------- import ----------
  async prepareImport(parsed: ParsedRow[], targetFolderId: string | null): Promise<PreparedImport> {
    const okRows = parsed.filter((r) => r.state === "ok");
    const rows = await Promise.all(okRows.map(async (r) => ({ ...r, accountId: crypto.randomUUID(), hmac: await fingerprint(this.keys, r.password) })));
    const existing = await this.repo.findByLoginIds(rows.map((r) => r.loginId));
    const dups = detectDuplicates(rows.map((r) => ({ key: r.key, loginId: r.loginId, hmac: r.hmac })), existing, targetFolderId);
    return { idempotencyKey: crypto.randomUUID(), rows, dups };
  }

  async commitImport(prep: PreparedImport, opt: ImportOptions, onProgress?: (done: number, total: number) => void): Promise<ImportResult> {
    const batchId = crypto.randomUUID();
    const status = await this.repo.createImportBatch({
      id: batchId, idempotencyKey: prep.idempotencyKey, source: opt.source, folderId: opt.folderId, total: prep.rows.length, imported: 0, skipped: 0,
    });
    if (status === "exists") throw new AlreadyImportedError();

    const res: ImportResult = { inserted: 0, updated: 0, moved: 0, skipped: 0, batchId };
    const toInsert: Array<(typeof prep.rows)[number]> = [];
    const updates: Array<{ existing: ExistingRef; row: (typeof prep.rows)[number] }> = [];
    const moves: string[] = [];
    const keepTag: string[] = [];

    for (const r of prep.rows) {
      const dup = prep.dups.get(r.key);
      if (!dup) {
        toInsert.push(r);
        continue;
      }
      const action = opt.actions.get(r.key) ?? "skip";
      switch (action) {
        case "skip":
          res.skipped++;
          break;
        case "keep_existing":
          keepTag.push(...dup.existing.map((e) => e.id));
          res.skipped++;
          break;
        case "keep_both":
          toInsert.push(r);
          break;
        case "update_existing":
          if (!opt.confirmOverwrite || !dup.existing[0]) res.skipped++;
          else updates.push({ existing: dup.existing[0], row: r });
          break;
        case "move_existing":
          moves.push(...dup.existing.map((e) => e.id));
          break;
      }
    }

    const total = toInsert.length + updates.length;
    let done = 0;
    const now = Date.now();
    for (const c of chunks(toInsert)) {
      const inserts: AccountInsert[] = await Promise.all(c.map(async (r, i) => {
        const enc = await this.encryptRow(r.accountId, r.password);
        const extra = opt.extra?.get(r.key) ?? {};
        return {
          id: r.accountId, folderId: opt.folderId, seqNo: r.seqNo, loginId: r.loginId, title: r.title ?? "", status: opt.status,
          tags: [...new Set([...(extra.tags ?? []), ...opt.tags])], notes: r.notes ?? "", price: null, favorite: false,
          soldAt: opt.status === "sold" ? new Date().toISOString() : null,
          // keep paste order stable when sorting by created_at desc
          createdAt: new Date(now + done + i).toISOString(), updatedAt: new Date(now + done + i).toISOString(),
          deletedAt: null, importBatchId: batchId, ...extra, ...enc,
        } satisfies AccountInsert;
      }));
      await this.repo.insertAccounts(inserts);
      done += c.length;
      res.inserted += c.length;
      onProgress?.(done, total);
      await yieldToUI();
    }
    for (const u of updates) {
      const enc = await this.encryptRow(u.existing.id, u.row.password);
      await this.repo.updateAccounts([u.existing.id], { ...enc, ...(u.row.seqNo ? { seqNo: u.row.seqNo } : {}) });
      await this.repo.logActivity({ action: "update", entityType: "account", entityId: u.existing.id, count: 1, details: { fields: ["password"], via: "import", login_id: u.row.loginId } });
      res.updated++;
      onProgress?.(++done, total);
    }
    if (moves.length) {
      await this.repo.updateAccounts([...new Set(moves)], { folderId: opt.folderId });
      res.moved = new Set(moves).size;
    }
    if (keepTag.length && opt.tags.length) await this.repo.setTags([...new Set(keepTag)], opt.tags, []);

    await this.repo.completeImportBatch(batchId, res.inserted, res.skipped);
    await this.repo.logActivity({
      action: opt.source === "backup" ? "restore_backup" : "import", entityType: "account", entityId: null, count: res.inserted,
      details: { inserted: res.inserted, updated: res.updated, moved: res.moved, skipped: res.skipped, folder_id: opt.folderId, batch_id: batchId },
    });
    return res;
  }

  // ---------- single account ----------
  async createAccount(input: { loginId: string; password: string; folderId: string | null; status: AccountStatus; title?: string; seqNo?: string | null; notes?: string; tags?: string[]; price?: number | null }) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const enc = await this.encryptRow(id, input.password);
    await this.repo.insertAccounts([{
      id, folderId: input.folderId, seqNo: input.seqNo ?? null, loginId: input.loginId, title: input.title ?? "", status: input.status,
      tags: input.tags ?? [], notes: input.notes ?? "", price: input.price ?? null, favorite: false, soldAt: input.status === "sold" ? now : null,
      createdAt: now, updatedAt: now, deletedAt: null, importBatchId: null, ...enc,
    }]);
    await this.repo.logActivity({ action: "create", entityType: "account", entityId: id, count: 1, details: { login_id: input.loginId } });
    return id;
  }

  async updateAccount(before: AccountMeta, patch: AccountPatch & { password?: string }) {
    const { password, ...rest } = patch;
    const full: AccountPatch = { ...rest };
    if (password !== undefined && password !== "") Object.assign(full, await this.encryptRow(before.id, password));
    await this.repo.updateAccounts([before.id], full);
    const fields = Object.keys(rest).filter((k) => JSON.stringify((before as unknown as Record<string, unknown>)[k]) !== JSON.stringify((rest as Record<string, unknown>)[k]));
    if (password) fields.push("password");
    if (!fields.length) return;
    const changes: Record<string, string> = {};
    for (const f of fields) {
      if (f === "password") continue;
      const v = (rest as Record<string, unknown>)[f];
      const b = (before as unknown as Record<string, unknown>)[f];
      changes[`${f}`] = `${b == null ? "" : String(b)} → ${v == null ? "" : String(v)}`.slice(0, 200);
    }
    const action = fields.length === 1 && fields[0] === "status" ? "status" : fields.length === 1 && fields[0] === "folderId" ? "move" : "update";
    await this.repo.logActivity({ action, entityType: "account", entityId: before.id, count: 1, details: { fields, login_id: before.loginId, ...changes } });
  }

  // ---------- bulk ----------
  private logIds(ids: string[]) {
    return ids.length <= 50 ? ids : ids.slice(0, 50);
  }
  async move(ids: string[], folderId: string | null, folderName?: string) {
    await this.repo.updateAccounts(ids, { folderId });
    await this.repo.logActivity({ action: "move", entityType: "account", entityId: ids.length === 1 ? ids[0] : null, count: ids.length, details: { to: folderName ?? folderId ?? "-", ids: this.logIds(ids) } });
  }
  async setStatus(ids: string[], status: AccountStatus) {
    await this.repo.updateAccounts(ids, { status, ...(status === "sold" ? {} : { soldAt: null }) });
    await this.repo.logActivity({ action: "status", entityType: "account", entityId: ids.length === 1 ? ids[0] : null, count: ids.length, details: { status, ids: this.logIds(ids) } });
  }
  async setFavorite(ids: string[], favorite: boolean) {
    await this.repo.updateAccounts(ids, { favorite });
  }
  async tags(ids: string[], add: string[], remove: string[]) {
    await this.repo.setTags(ids, add, remove);
    await this.repo.logActivity({ action: "update", entityType: "account", entityId: ids.length === 1 ? ids[0] : null, count: ids.length, details: { fields: ["tags"], add, remove, ids: this.logIds(ids) } });
  }
  async renumber(ids: string[], start: number, pad: number) {
    const metas = await this.repo.getAccounts(ids);
    for (let i = 0; i < metas.length; i++) {
      const n = String(start + i);
      await this.repo.updateAccounts([metas[i].id], { seqNo: pad > 0 ? n.padStart(pad, "0") : n });
    }
    await this.repo.logActivity({ action: "update", entityType: "account", entityId: null, count: ids.length, details: { fields: ["seqNo"], start, ids: this.logIds(ids) } });
  }
  async softDelete(ids: string[]) {
    await this.repo.softDelete(ids);
    await this.repo.logActivity({ action: "delete", entityType: "account", entityId: ids.length === 1 ? ids[0] : null, count: ids.length, details: { ids: this.logIds(ids) } });
  }
  async restore(ids: string[]) {
    await this.repo.restore(ids);
    await this.repo.logActivity({ action: "restore", entityType: "account", entityId: ids.length === 1 ? ids[0] : null, count: ids.length, details: { ids: this.logIds(ids) } });
  }
  async purge(ids: string[]) {
    await this.repo.purge(ids);
    await this.repo.logActivity({ action: "purge", entityType: "account", entityId: null, count: ids.length, details: {} });
  }

  /** Duplicates accounts (re-encrypting under new ids because ciphertext is bound to the id). */
  async duplicate(ids: string[], targetFolderId?: string | null) {
    const metas = await this.repo.getAccounts(ids);
    const secrets = await this.revealMany(ids);
    const now = Date.now();
    const rows: AccountInsert[] = [];
    for (let i = 0; i < metas.length; i++) {
      const m = metas[i];
      const pw = secrets.get(m.id);
      if (pw == null) continue;
      const id = crypto.randomUUID();
      rows.push({
        ...m, id, folderId: targetFolderId === undefined ? m.folderId : targetFolderId, title: m.title, favorite: false,
        createdAt: new Date(now + i).toISOString(), updatedAt: new Date(now + i).toISOString(), deletedAt: null, importBatchId: null,
        ...(await this.encryptRow(id, pw)),
      });
    }
    secrets.clear();
    await this.repo.insertAccounts(rows);
    await this.repo.logActivity({ action: "create", entityType: "account", entityId: null, count: rows.length, details: { via: "duplicate" } });
    return rows.length;
  }

  // ---------- folders ----------
  async duplicateFolder(folder: Folder, folders: Folder[]) {
    const map = new Map<string, string>();
    const tree = descendantIds(folders, folder.id);
    for (const fid of tree) {
      const f = folders.find((x) => x.id === fid)!;
      const parent = fid === folder.id ? folder.parentId : map.get(f.parentId!) ?? null;
      const created = await this.repo.createFolder({ name: fid === folder.id ? `${f.name} (copy)` : f.name, parentId: parent, color: f.color, icon: f.icon, defaultStatus: f.defaultStatus, sortOrder: f.sortOrder });
      map.set(fid, created.id);
      const ids = await this.repo.queryAccountIds({ scope: "folder", folderId: fid, sort: "created_at", dir: "asc", limit: 100000 });
      if (ids.length) await this.duplicate(ids, created.id);
    }
    await this.repo.logActivity({ action: "folder_create", entityType: "folder", entityId: map.get(folder.id) ?? null, count: tree.length, details: { via: "duplicate", name: folder.name } });
  }

  async deleteFolders(ids: string[], folders: Folder[]) {
    const all = new Set(ids.flatMap((id) => descendantIds(folders, id)));
    for (const fid of all) {
      const accIds = await this.repo.queryAccountIds({ scope: "folder", folderId: fid, sort: "created_at", dir: "asc", limit: 100000 });
      if (accIds.length) await this.repo.softDelete(accIds); // contents go to trash, recoverable for 30 days
    }
    await this.repo.deleteFolders(ids);
    await this.repo.logActivity({ action: "folder_delete", entityType: "folder", entityId: null, count: all.size, details: { names: folders.filter((f) => all.has(f.id)).map((f) => f.name) } });
  }

  // ---------- export ----------
  async exportRows(ids: string[], includePassword: boolean, folders: Folder[], onProgress?: (n: number) => void): Promise<ExportRow[]> {
    const metas = await this.repo.getAccounts(ids);
    const pw = includePassword ? await this.revealMany(ids, onProgress) : null;
    const names = new Map(folders.map((f) => [f.id, f.name]));
    const rows = metas.map((m) => ({
      seqNo: m.seqNo, loginId: m.loginId, password: pw?.get(m.id), title: m.title, folder: m.folderId ? names.get(m.folderId) ?? "" : "",
      status: m.status, tags: m.tags, notes: m.notes, price: m.price, createdAt: m.createdAt, soldAt: m.soldAt,
    }));
    pw?.clear();
    return rows;
  }

  async allIds(q: Omit<AccountQuery, "cursor" | "limit">) {
    return this.repo.queryAccountIds({ ...q, limit: 100000 });
  }

  /** Encrypts an opaque byte payload with the vault data key (cloud snapshot). */
  seal(bytes: Uint8Array, aad: string) {
    return sealBytes(this.keys, bytes, aad);
  }
  open(payload: string, aad: string) {
    return openBytes(this.keys, payload, aad);
  }

  async saveSettings(s: UserSettings) {
    await this.repo.saveSettings(s);
  }
}
