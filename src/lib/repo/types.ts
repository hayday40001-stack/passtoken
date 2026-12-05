import type {
  AccountInsert, AccountMeta, AccountPatch, AccountQuery, ActivityEntry, Folder, ImportBatch, KeyStoreRecord, QueryPage,
  UserSettings, VaultStats,
} from "../types";
import type { ExistingRef } from "../duplicates";

export type NewFolder = Pick<Folder, "name" | "parentId" | "color" | "icon"> & Partial<Pick<Folder, "systemKey" | "defaultStatus" | "sortOrder">> & { id?: string };
export type FolderPatch = Partial<Pick<Folder, "name" | "parentId" | "color" | "icon" | "pinned" | "favorite" | "defaultStatus" | "lastAccessedAt" | "sortOrder">>;

export interface VaultRepo {
  readonly mode: "supabase" | "local";

  getKeyStore(): Promise<KeyStoreRecord | null>;
  saveKeyStore(rec: KeyStoreRecord): Promise<void>;

  getSettings(): Promise<Partial<UserSettings>>;
  saveSettings(s: UserSettings): Promise<void>;

  listFolders(): Promise<Folder[]>;
  folderCounts(): Promise<Map<string | null, number>>;
  createFolder(f: NewFolder): Promise<Folder>;
  updateFolder(id: string, patch: FolderPatch): Promise<void>;
  deleteFolders(ids: string[]): Promise<void>; // cascades to subfolders; accounts lose folder (caller trashes them first)

  queryAccounts(q: AccountQuery): Promise<QueryPage>;
  countAccounts(q: AccountQuery): Promise<number>;
  queryAccountIds(q: AccountQuery): Promise<string[]>;
  getAccounts(ids: string[]): Promise<AccountMeta[]>;
  getSecrets(ids: string[]): Promise<Map<string, string>>; // id -> ciphertext
  insertAccounts(rows: AccountInsert[]): Promise<void>; // idempotent on id
  updateAccounts(ids: string[], patch: AccountPatch): Promise<void>;
  setTags(ids: string[], add: string[], remove: string[]): Promise<void>;
  listTags(): Promise<string[]>;
  softDelete(ids: string[]): Promise<void>;
  restore(ids: string[]): Promise<void>;
  purge(ids: string[]): Promise<void>;
  purgeExpired(): Promise<number>;
  findByLoginIds(loginIds: string[]): Promise<ExistingRef[]>;

  getStats(): Promise<VaultStats>;
  dailyCounts(days: number): Promise<Array<{ day: string; count: number }>>;

  logActivity(e: Omit<ActivityEntry, "id" | "createdAt">): Promise<void>;
  listActivity(limit: number, entityId?: string): Promise<ActivityEntry[]>;

  createImportBatch(b: Omit<ImportBatch, "createdAt">): Promise<"created" | "exists">;
  completeImportBatch(id: string, imported: number, skipped: number): Promise<void>;
}

export const CHUNK = 500;
export function chunks<T>(arr: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Strips anything that could be secret before an activity entry is persisted. */
export function sanitizeDetails(d: ActivityEntry["details"]): ActivityEntry["details"] {
  const out: ActivityEntry["details"] = {};
  for (const [k, v] of Object.entries(d)) {
    if (/pass|secret|ct$|cipher|key/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}
