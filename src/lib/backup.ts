/**
 * Encrypted backup & restore. A backup is a JSON payload encrypted with a
 * backup password (PBKDF2 + AES-256-GCM) plus a SHA-256 integrity hash.
 * Restore never overwrites: it goes through the normal import pipeline,
 * where duplicates are skipped unless the user chooses otherwise.
 */
import { decryptWithPassword, encryptWithPassword, type EncryptedBlob } from "./crypto";
import type { AccountMeta, AccountStatus, Folder } from "./types";
import { STATUSES } from "./types";
import type { VaultService } from "./vault-service";
import { descendantIds, folderPath } from "./query";
import type { ParsedRow } from "./parser";

export interface BackupPayload {
  app: "account-vault";
  version: 1;
  createdAt: string;
  scope: "all" | "folder";
  folders: Array<{ path: string[]; color: Folder["color"]; icon: Folder["icon"]; defaultStatus: AccountStatus | null }>;
  accounts: Array<{
    folderPath: string[];
    seqNo: string | null;
    loginId: string;
    password: string;
    title: string;
    status: AccountStatus;
    tags: string[];
    notes: string;
    price: number | null;
    favorite: boolean;
    createdAt: string;
    soldAt: string | null;
  }>;
}

export async function createBackup(
  svc: VaultService,
  folders: Folder[],
  backupPassword: string,
  scopeFolderId: string | null,
  onProgress?: (n: number, total: number) => void,
): Promise<{ blob: EncryptedBlob; count: number }> {
  const scopeIds = scopeFolderId ? new Set(descendantIds(folders, scopeFolderId)) : null;
  const pathOf = (id: string | null) => (id ? folderPath(folders, id).map((f) => f.name) : []);
  const chosenFolders = folders.filter((f) => !scopeIds || scopeIds.has(f.id));
  let ids: string[] = [];
  if (scopeIds) {
    for (const fid of scopeIds) ids.push(...(await svc.repo.queryAccountIds({ scope: "folder", folderId: fid, sort: "created_at", dir: "asc", limit: 100000 })));
  } else {
    ids = await svc.repo.queryAccountIds({ scope: "all", sort: "created_at", dir: "asc", limit: 100000 });
  }
  const metas = await svc.repo.getAccounts(ids);
  const secrets = await svc.revealMany(ids, (n) => onProgress?.(n, ids.length));
  const payload: BackupPayload = {
    app: "account-vault",
    version: 1,
    createdAt: new Date().toISOString(),
    scope: scopeIds ? "folder" : "all",
    folders: chosenFolders.map((f) => ({ path: pathOf(f.id), color: f.color, icon: f.icon, defaultStatus: f.defaultStatus })),
    accounts: metas.map((m) => ({
      folderPath: pathOf(m.folderId), seqNo: m.seqNo, loginId: m.loginId, password: secrets.get(m.id) ?? "", title: m.title,
      status: m.status, tags: m.tags, notes: m.notes, price: m.price, favorite: m.favorite, createdAt: m.createdAt, soldAt: m.soldAt,
    })),
  };
  secrets.clear();
  const json = JSON.stringify(payload);
  const blob = await encryptWithPassword(backupPassword, json);
  return { blob, count: payload.accounts.length };
}

export function parseBackupFile(text: string): EncryptedBlob {
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new Error("INVALID_FILE");
  }
  const b = obj as Partial<EncryptedBlob>;
  if (b.format !== "account-vault-backup" || b.version !== 1 || typeof b.payload !== "string" || typeof b.salt !== "string" || typeof b.sha256 !== "string") {
    throw new Error("INVALID_FILE");
  }
  return b as EncryptedBlob;
}

/** Decrypts + validates structure. Throws WrongPasswordError / integrity errors. */
export async function openBackup(blob: EncryptedBlob, password: string): Promise<BackupPayload> {
  const text = await decryptWithPassword(password, blob);
  const p = JSON.parse(text) as BackupPayload;
  if (p.app !== "account-vault" || p.version !== 1 || !Array.isArray(p.accounts) || !Array.isArray(p.folders)) throw new Error("INVALID_FILE");
  for (const a of p.accounts) {
    if (typeof a.loginId !== "string" || typeof a.password !== "string" || !STATUSES.includes(a.status)) throw new Error("INVALID_FILE");
  }
  return p;
}

export interface RestoreSummary {
  inserted: number;
  skipped: number;
  foldersCreated: number;
}

/** Restores into the current vault. Folders are matched by path; duplicates skipped (never overwritten). */
export async function restoreBackup(
  svc: VaultService,
  payload: BackupPayload,
  existingFolders: Folder[],
  onProgress?: (done: number, total: number) => void,
): Promise<RestoreSummary> {
  const folders = [...existingFolders];
  let foldersCreated = 0;
  const keyOf = (path: string[]) => path.join("\u0000");
  const byPath = new Map<string, string>();
  for (const f of folders) byPath.set(keyOf(folderPath(folders, f.id).map((x) => x.name)), f.id);

  const ensure = async (path: string[], meta?: BackupPayload["folders"][number]): Promise<string | null> => {
    if (!path.length) return null;
    const k = keyOf(path);
    if (byPath.has(k)) return byPath.get(k)!;
    const parent = await ensure(path.slice(0, -1));
    const created = await svc.repo.createFolder({ name: path.at(-1)!, parentId: parent, color: meta?.color ?? "blue", icon: meta?.icon ?? "folder", defaultStatus: meta?.defaultStatus ?? null });
    folders.push(created);
    byPath.set(k, created.id);
    foldersCreated++;
    return created.id;
  };
  for (const f of [...payload.folders].sort((a, b) => a.path.length - b.path.length)) await ensure(f.path, f);

  const groups = new Map<string, BackupPayload["accounts"]>();
  for (const a of payload.accounts) groups.set(keyOf(a.folderPath), [...(groups.get(keyOf(a.folderPath)) ?? []), a]);

  let inserted = 0, skipped = 0, done = 0;
  for (const [k, list] of groups) {
    const folderId = k ? await ensure(k.split("\u0000")) : null;
    const rows: ParsedRow[] = list.map((a, i) => ({
      key: `b${done + i}`, line: i + 1, raw: "", seqNo: a.seqNo, loginId: a.loginId, password: a.password, title: a.title, notes: a.notes, state: "ok", format: "backup",
    }));
    const extra = new Map<string, Partial<AccountMeta>>(list.map((a, i) => [`b${done + i}`, {
      status: a.status, tags: a.tags, price: a.price, favorite: a.favorite, createdAt: a.createdAt, soldAt: a.soldAt,
    }]));
    const prep = await svc.prepareImport(rows, folderId);
    const res = await svc.commitImport(prep, { folderId, status: "uncategorized", tags: [], source: "backup", actions: new Map(), confirmOverwrite: false, extra });
    inserted += res.inserted;
    skipped += res.skipped;
    done += list.length;
    onProgress?.(done, payload.accounts.length);
  }
  return { inserted, skipped, foldersCreated };
}
