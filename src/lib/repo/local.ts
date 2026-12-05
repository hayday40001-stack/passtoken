/**
 * DEVELOPMENT MODE repository — IndexedDB in this browser only.
 * Used automatically when Supabase credentials are absent. Stores the same
 * encrypted data shape as production (ciphertext + HMAC), never plaintext passwords.
 */
import { openDB, type IDBPDatabase } from "idb";
import type {
  AccountInsert, AccountMeta, AccountPatch, AccountQuery, ActivityEntry, Folder, ImportBatch, KeyStoreRecord, QueryPage,
  UserSettings, VaultStats,
} from "../types";
import type { ExistingRef } from "../duplicates";
import { filterAccounts, paginate } from "../query";
import { sanitizeDetails, type FolderPatch, type NewFolder, type VaultRepo } from "./types";

const DB_NAME = "account-vault-dev";
const DAY = 86_400_000;

export const DEFAULT_FOLDERS: Array<Pick<Folder, "name" | "color" | "icon" | "systemKey" | "defaultStatus" | "sortOrder">> = [
  { name: "พร้อมขาย", color: "green", icon: "shopping-bag", systemKey: "ready", defaultStatus: "ready", sortOrder: 1 },
  { name: "สต็อกใหม่", color: "blue", icon: "inbox", systemKey: "new_stock", defaultStatus: "new_stock", sortOrder: 2 },
  { name: "ขายแล้ว", color: "slate", icon: "archive", systemKey: "sold", defaultStatus: "sold", sortOrder: 3 },
  { name: "สำรอง", color: "amber", icon: "shield", systemKey: "reserve", defaultStatus: "reserve", sortOrder: 4 },
  { name: "ยังไม่จัดหมวดหมู่", color: "violet", icon: "box", systemKey: "uncategorized", defaultStatus: "uncategorized", sortOrder: 5 },
];

type Secret = { id: string; ct: string };

export interface LocalState {
  v: 1;
  settings: Partial<UserSettings>;
  folders: Folder[];
  accounts: AccountMeta[];
  secrets: Secret[];
  activity: ActivityEntry[];
  tombstones: string[];
}

export class LocalRepo implements VaultRepo {
  readonly mode = "local" as const;
  private dbp: Promise<IDBPDatabase>;
  private cache: Map<string, AccountMeta> | null = null;
  private folderCache: Folder[] | null = null;

  constructor(name = DB_NAME) {
    this.dbp = openDB(name, 1, {
      upgrade(db) {
        db.createObjectStore("kv");
        db.createObjectStore("folders", { keyPath: "id" });
        db.createObjectStore("accounts", { keyPath: "id" });
        db.createObjectStore("secrets", { keyPath: "id" });
        db.createObjectStore("activity", { keyPath: "id" }).createIndex("createdAt", "createdAt");
        db.createObjectStore("batches", { keyPath: "idempotencyKey" });
      },
    });
  }

  private async accounts(): Promise<Map<string, AccountMeta>> {
    if (!this.cache) {
      const db = await this.dbp;
      const all = (await db.getAll("accounts")) as AccountMeta[];
      this.cache = new Map(all.map((a) => [a.id, a]));
    }
    return this.cache;
  }

  async getKeyStore() {
    return ((await (await this.dbp).get("kv", "keystore")) as KeyStoreRecord | undefined) ?? null;
  }
  async saveKeyStore(rec: KeyStoreRecord, opts: { seedFolders?: boolean } = {}) {
    const db = await this.dbp;
    const first = !(await db.get("kv", "keystore"));
    await db.put("kv", rec, "keystore");
    if (first && opts.seedFolders !== false && (await db.count("folders")) === 0) {
      for (const f of DEFAULT_FOLDERS) await this.createFolder({ ...f, parentId: null });
    }
  }

  async getSettings() {
    return ((await (await this.dbp).get("kv", "settings")) as Partial<UserSettings> | undefined) ?? {};
  }
  async saveSettings(s: UserSettings) {
    await (await this.dbp).put("kv", s, "settings");
  }

  async listFolders() {
    if (!this.folderCache) this.folderCache = (await (await this.dbp).getAll("folders")) as Folder[];
    return [...this.folderCache];
  }
  async folderCounts() {
    const m = new Map<string | null, number>();
    for (const a of (await this.accounts()).values()) if (!a.deletedAt) m.set(a.folderId, (m.get(a.folderId) ?? 0) + 1);
    return m;
  }
  async createFolder(f: NewFolder): Promise<Folder> {
    const now = new Date().toISOString();
    const folder: Folder = {
      id: f.id ?? crypto.randomUUID(), parentId: f.parentId, name: f.name.trim(), color: f.color, icon: f.icon,
      systemKey: f.systemKey ?? null, defaultStatus: f.defaultStatus ?? null, pinned: false, favorite: false,
      sortOrder: f.sortOrder ?? 0, lastAccessedAt: null, createdAt: now, updatedAt: now,
    };
    await (await this.dbp).put("folders", folder);
    this.folderCache = null;
    return folder;
  }
  async updateFolder(id: string, patch: FolderPatch) {
    const db = await this.dbp;
    const f = (await db.get("folders", id)) as Folder | undefined;
    if (!f) throw new Error("Folder not found");
    if (patch.parentId !== undefined && patch.parentId !== null) {
      // cycle check
      const all = await this.listFolders();
      let cur: string | null = patch.parentId;
      while (cur) {
        if (cur === id) throw new Error("FOLDER_CYCLE");
        cur = all.find((x) => x.id === cur)?.parentId ?? null;
      }
    }
    const onlyAccess = Object.keys(patch).length === 1 && "lastAccessedAt" in patch;
    await db.put("folders", { ...f, ...patch, updatedAt: onlyAccess ? f.updatedAt : new Date().toISOString() });
    this.folderCache = null;
  }
  async deleteFolders(ids: string[]) {
    const db = await this.dbp;
    const all = await this.listFolders();
    const toDelete = new Set<string>();
    const stack = [...ids];
    while (stack.length) {
      const id = stack.pop()!;
      if (toDelete.has(id)) continue;
      toDelete.add(id);
      for (const f of all) if (f.parentId === id) stack.push(f.id);
    }
    await this.addTombstones([...toDelete]);
    const tx = db.transaction(["folders", "accounts"], "readwrite");
    for (const id of toDelete) await tx.objectStore("folders").delete(id);
    const acc = await this.accounts();
    for (const a of acc.values()) {
      if (a.folderId && toDelete.has(a.folderId)) {
        const next = { ...a, folderId: null, updatedAt: new Date().toISOString() };
        acc.set(a.id, next);
        await tx.objectStore("accounts").put(next);
      }
    }
    await tx.done;
    this.folderCache = null;
  }

  async queryAccounts(q: AccountQuery): Promise<QueryPage> {
    return paginate(filterAccounts((await this.accounts()).values(), q, await this.listFolders()), q.cursor, q.limit);
  }
  async countAccounts(q: AccountQuery) {
    return filterAccounts((await this.accounts()).values(), q, await this.listFolders()).length;
  }
  async queryAccountIds(q: AccountQuery) {
    return filterAccounts((await this.accounts()).values(), q, await this.listFolders()).map((a) => a.id);
  }
  async getAccounts(ids: string[]) {
    const acc = await this.accounts();
    return ids.map((id) => acc.get(id)).filter((a): a is AccountMeta => !!a);
  }
  async getSecrets(ids: string[]) {
    const db = await this.dbp;
    const tx = db.transaction("secrets");
    const out = new Map<string, string>();
    for (const id of ids) {
      const s = (await tx.store.get(id)) as Secret | undefined;
      if (s) out.set(id, s.ct);
    }
    await tx.done;
    return out;
  }
  async insertAccounts(rows: AccountInsert[]) {
    const db = await this.dbp;
    const acc = await this.accounts();
    const tx = db.transaction(["accounts", "secrets"], "readwrite");
    const a = tx.objectStore("accounts");
    const s = tx.objectStore("secrets");
    for (const r of rows) {
      if (acc.has(r.id)) continue; // idempotent
      const { passwordCt, ...meta } = r;
      a.put(meta);
      s.put({ id: r.id, ct: passwordCt } satisfies Secret);
    }
    await tx.done;
    for (const r of rows) {
      if (acc.has(r.id)) continue;
      const { passwordCt: _omit, ...meta } = r;
      void _omit;
      acc.set(r.id, meta);
    }
  }
  async updateAccounts(ids: string[], patch: AccountPatch) {
    const db = await this.dbp;
    const acc = await this.accounts();
    const now = new Date().toISOString();
    const tx = db.transaction(["accounts", "secrets"], "readwrite");
    const { passwordCt, ...metaPatch } = patch;
    for (const id of ids) {
      const cur = acc.get(id);
      if (!cur) continue;
      const next: AccountMeta = { ...cur, ...metaPatch, updatedAt: now };
      if (next.status === "sold" && !next.soldAt) next.soldAt = now;
      acc.set(id, next);
      tx.objectStore("accounts").put(next);
      if (passwordCt) tx.objectStore("secrets").put({ id, ct: passwordCt });
    }
    await tx.done;
  }
  async setTags(ids: string[], add: string[], remove: string[]) {
    const acc = await this.accounts();
    const rm = new Set(remove.map((t) => t.toLowerCase()));
    const db = await this.dbp;
    const tx = db.transaction("accounts", "readwrite");
    for (const id of ids) {
      const cur = acc.get(id);
      if (!cur) continue;
      const tags = cur.tags.filter((t) => !rm.has(t.toLowerCase()));
      for (const t of add) if (t.trim() && !tags.some((x) => x.toLowerCase() === t.trim().toLowerCase())) tags.push(t.trim());
      tags.sort();
      const next = { ...cur, tags, updatedAt: new Date().toISOString() };
      acc.set(id, next);
      tx.store.put(next);
    }
    await tx.done;
  }
  async listTags() {
    const s = new Set<string>();
    for (const a of (await this.accounts()).values()) if (!a.deletedAt) a.tags.forEach((t) => s.add(t));
    return [...s].sort();
  }
  async softDelete(ids: string[]) {
    const acc = await this.accounts();
    const now = new Date().toISOString();
    const db = await this.dbp;
    const tx = db.transaction("accounts", "readwrite");
    for (const id of ids) {
      const cur = acc.get(id);
      if (!cur) continue;
      const next = { ...cur, deletedAt: now, updatedAt: now };
      acc.set(id, next);
      tx.store.put(next);
    }
    await tx.done;
  }
  async restore(ids: string[]) {
    const acc = await this.accounts();
    const folders = new Set((await this.listFolders()).map((f) => f.id));
    const db = await this.dbp;
    const tx = db.transaction("accounts", "readwrite");
    for (const id of ids) {
      const cur = acc.get(id);
      if (!cur) continue;
      const next = { ...cur, deletedAt: null, updatedAt: new Date().toISOString(), folderId: cur.folderId && folders.has(cur.folderId) ? cur.folderId : null };
      acc.set(id, next);
      tx.store.put(next);
    }
    await tx.done;
  }
  async purge(ids: string[]) {
    await this.addTombstones(ids);
    const acc = await this.accounts();
    const db = await this.dbp;
    const tx = db.transaction(["accounts", "secrets"], "readwrite");
    for (const id of ids) {
      tx.objectStore("accounts").delete(id);
      tx.objectStore("secrets").delete(id);
      acc.delete(id);
    }
    await tx.done;
  }
  async purgeExpired() {
    const cutoff = new Date(Date.now() - 30 * DAY).toISOString();
    const ids = [...(await this.accounts()).values()].filter((a) => a.deletedAt && a.deletedAt < cutoff).map((a) => a.id);
    if (ids.length) await this.purge(ids);
    return ids.length;
  }
  async findByLoginIds(loginIds: string[]): Promise<ExistingRef[]> {
    const want = new Set(loginIds);
    const out: ExistingRef[] = [];
    for (const a of (await this.accounts()).values()) {
      if (!a.deletedAt && want.has(a.loginId)) out.push({ id: a.id, loginId: a.loginId, folderId: a.folderId, passwordHmac: a.passwordHmac });
    }
    return out;
  }

  async getStats(): Promise<VaultStats> {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const dow = (now.getDay() + 6) % 7; // Monday start
    const week = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow).toISOString();
    const s: VaultStats = { total: 0, ready: 0, newStock: 0, sold: 0, reserve: 0, uncategorized: 0, folders: (await this.listFolders()).length, addedToday: 0, addedWeek: 0, duplicates: 0, trash: 0 };
    const ids = new Set<string>();
    for (const a of (await this.accounts()).values()) {
      if (a.deletedAt) {
        s.trash++;
        continue;
      }
      s.total++;
      if (a.status === "ready") s.ready++;
      else if (a.status === "new_stock") s.newStock++;
      else if (a.status === "sold") s.sold++;
      else if (a.status === "reserve") s.reserve++;
      else s.uncategorized++;
      if (a.createdAt >= today) s.addedToday++;
      if (a.createdAt >= week) s.addedWeek++;
      ids.add(a.loginId);
    }
    s.duplicates = s.total - ids.size;
    return s;
  }
  async dailyCounts(days: number) {
    const buckets = new Map<string, number>();
    const now = new Date();
    const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    for (let i = days - 1; i >= 0; i--) buckets.set(keyOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)), 0);
    for (const a of (await this.accounts()).values()) {
      if (a.deletedAt) continue;
      const k = keyOf(new Date(a.createdAt));
      if (buckets.has(k)) buckets.set(k, buckets.get(k)! + 1);
    }
    return [...buckets].map(([day, count]) => ({ day, count }));
  }

  async logActivity(e: Omit<ActivityEntry, "id" | "createdAt">) {
    await (await this.dbp).put("activity", { ...e, details: sanitizeDetails(e.details), id: crypto.randomUUID(), createdAt: new Date().toISOString() });
  }
  async listActivity(limit: number, entityId?: string) {
    const db = await this.dbp;
    const out: ActivityEntry[] = [];
    let cursor = await db.transaction("activity").store.index("createdAt").openCursor(null, "prev");
    while (cursor && out.length < limit) {
      const v = cursor.value as ActivityEntry;
      if (!entityId || v.entityId === entityId || (Array.isArray(v.details.ids) && v.details.ids.includes(entityId))) out.push(v);
      cursor = await cursor.continue();
    }
    return out;
  }

  async createImportBatch(b: Omit<ImportBatch, "createdAt">) {
    const db = await this.dbp;
    if (await db.get("batches", b.idempotencyKey)) return "exists" as const;
    await db.put("batches", { ...b, createdAt: new Date().toISOString() });
    return "created" as const;
  }
  async completeImportBatch(id: string, imported: number, skipped: number) {
    const db = await this.dbp;
    const all = (await db.getAll("batches")) as ImportBatch[];
    const b = all.find((x) => x.id === id);
    if (b) await db.put("batches", { ...b, imported, skipped });
  }

  // ---------- whole-state export/import (cloud snapshot sync) ----------
  async exportState(): Promise<LocalState> {
    const db = await this.dbp;
    const activity = ((await db.getAll("activity")) as ActivityEntry[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3000);
    return {
      v: 1,
      settings: ((await db.get("kv", "settings")) as Partial<UserSettings>) ?? {},
      folders: (await db.getAll("folders")) as Folder[],
      accounts: (await db.getAll("accounts")) as AccountMeta[],
      secrets: (await db.getAll("secrets")) as Secret[],
      activity,
      tombstones: ((await db.get("kv", "tombstones")) as string[]) ?? [],
    };
  }

  /** Merges a remote state: newer updatedAt wins per record; purged ids (tombstones) stay deleted. */
  async mergeState(remote: LocalState): Promise<boolean> {
    const db = await this.dbp;
    const local = await this.exportState();
    const tomb = new Set([...local.tombstones, ...remote.tombstones]);
    let changed = false;
    const tx = db.transaction(["folders", "accounts", "secrets", "activity", "kv"], "readwrite");
    const lf = new Map(local.folders.map((f) => [f.id, f]));
    for (const f of remote.folders) {
      const cur = lf.get(f.id);
      if (tomb.has(f.id)) continue;
      if (!cur || f.updatedAt > cur.updatedAt || (f.lastAccessedAt ?? "") > (cur.lastAccessedAt ?? "")) { tx.objectStore("folders").put(f); changed = true; }
    }
    const la = new Map(local.accounts.map((a) => [a.id, a]));
    const rs = new Map(remote.secrets.map((x) => [x.id, x]));
    for (const a of remote.accounts) {
      if (tomb.has(a.id)) continue;
      const cur = la.get(a.id);
      if (!cur || a.updatedAt > cur.updatedAt) {
        tx.objectStore("accounts").put(a);
        const sec = rs.get(a.id);
        if (sec) tx.objectStore("secrets").put(sec);
        changed = true;
      }
    }
    for (const id of tomb) {
      if (la.has(id)) { tx.objectStore("accounts").delete(id); tx.objectStore("secrets").delete(id); changed = true; }
      if (lf.has(id)) { tx.objectStore("folders").delete(id); changed = true; }
    }
    const seenAct = new Set(local.activity.map((a) => a.id));
    for (const e of remote.activity) if (!seenAct.has(e.id)) tx.objectStore("activity").put(e);
    tx.objectStore("kv").put([...tomb].slice(-50000), "tombstones");
    if (Object.keys(remote.settings).length && !local.settings.view) tx.objectStore("kv").put(remote.settings, "settings");
    await tx.done;
    this.cache = null;
    this.folderCache = null;
    return changed;
  }

  private async addTombstones(ids: string[]) {
    const db = await this.dbp;
    const cur = ((await db.get("kv", "tombstones")) as string[]) ?? [];
    await db.put("kv", [...cur, ...ids].slice(-50000), "tombstones");
  }

  /** Dev-only: wipe everything. */
  async resetAll() {
    const db = await this.dbp;
    for (const s of ["kv", "folders", "accounts", "secrets", "activity", "batches"]) await db.clear(s);
    this.cache = null;
    this.folderCache = null;
  }
}
