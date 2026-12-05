/**
 * In-memory query engine used by the Development Mode (IndexedDB) repository.
 * Mirrors the semantics of the SQL function public.query_accounts().
 */
import type { AccountMeta, AccountQuery, Folder, QueryPage, SortField } from "./types";
import { duplicateLoginIds } from "./duplicates";

const FIELD: Record<SortField, (a: AccountMeta) => string> = {
  created_at: (a) => a.createdAt,
  updated_at: (a) => a.updatedAt,
  login_id: (a) => a.loginId,
  title: (a) => a.title,
  seq_no: (a) => (a.seqNo ?? "").padStart(32, "0"),
  sold_at: (a) => a.soldAt ?? "",
};

export function parseMultiIds(text: string): string[] {
  return Array.from(new Set(text.split(/[\s,;|]+/).map((s) => s.trim()).filter(Boolean)));
}

export function matchesSearch(a: AccountMeta, q: string, exact: boolean, folderNames: Map<string, string>): boolean {
  if (exact) {
    return a.loginId === q || a.title === q || a.seqNo === q || a.notes === q || a.tags.includes(q) ||
      (a.folderId != null && folderNames.get(a.folderId) === q);
  }
  const n = q.toLowerCase();
  return (
    a.loginId.toLowerCase().includes(n) ||
    a.title.toLowerCase().includes(n) ||
    (a.seqNo ?? "") === q ||
    a.notes.toLowerCase().includes(n) ||
    a.tags.some((t) => t.toLowerCase().includes(n)) ||
    (a.folderId != null && (folderNames.get(a.folderId) ?? "").toLowerCase().includes(n))
  );
}

export function filterAccounts(all: Iterable<AccountMeta>, q: AccountQuery, folders: Folder[]): AccountMeta[] {
  const folderNames = new Map(folders.map((f) => [f.id, f.name]));
  const listed: AccountMeta[] = [];
  const pool: AccountMeta[] = [];
  for (const a of all) {
    if (q.scope === "trash" ? a.deletedAt == null : a.deletedAt != null) continue;
    pool.push(a);
  }
  const dups = q.duplicatesOnly ? duplicateLoginIds(pool) : null;
  const ids = q.multiIds?.length ? new Set(q.multiIds) : null;
  const search = q.search?.trim();
  for (const a of pool) {
    if (q.scope === "folder" && a.folderId !== (q.folderId ?? null)) continue;
    if (q.status?.length && !q.status.includes(a.status)) continue;
    if (q.tags?.length && !q.tags.every((t) => a.tags.includes(t))) continue;
    if (q.favorite && !a.favorite) continue;
    if (dups && !dups.has(a.loginId)) continue;
    if (ids && !ids.has(a.loginId)) continue;
    if (q.dateField && (q.from || q.to)) {
      const v = q.dateField === "created_at" ? a.createdAt : q.dateField === "updated_at" ? a.updatedAt : a.soldAt;
      if (!v) continue;
      if (q.from && v < q.from) continue;
      if (q.to && v > q.to) continue;
    }
    if (search && !matchesSearch(a, search, !!q.exact, folderNames)) continue;
    listed.push(a);
  }
  const get = FIELD[q.sort];
  const mul = q.dir === "asc" ? 1 : -1;
  listed.sort((x, y) => {
    const a = get(x), b = get(y);
    if (a !== b) return a < b ? -mul : mul;
    return x.id < y.id ? -mul : x.id > y.id ? mul : 0;
  });
  return listed;
}

/** Offset cursor is fine in memory; the Supabase adapter uses true keyset cursors. */
export function paginate(rows: AccountMeta[], cursor: string | null | undefined, limit: number): QueryPage {
  const start = cursor ? Number.parseInt(cursor, 10) || 0 : 0;
  const slice = rows.slice(start, start + limit);
  const next = start + limit < rows.length ? String(start + limit) : null;
  return { rows: slice, nextCursor: next };
}

/** Builds folder tree helpers. */
export function folderPath(folders: Folder[], id: string | null): Folder[] {
  const map = new Map(folders.map((f) => [f.id, f]));
  const out: Folder[] = [];
  let cur = id ? map.get(id) : undefined;
  const guard = new Set<string>();
  while (cur && !guard.has(cur.id)) {
    guard.add(cur.id);
    out.unshift(cur);
    cur = cur.parentId ? map.get(cur.parentId) : undefined;
  }
  return out;
}

export function descendantIds(folders: Folder[], id: string): string[] {
  const children = new Map<string, string[]>();
  for (const f of folders) if (f.parentId) children.set(f.parentId, [...(children.get(f.parentId) ?? []), f.id]);
  const out: string[] = [];
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    out.push(cur);
    stack.push(...(children.get(cur) ?? []));
  }
  return out;
}

export type FolderSort = "name" | "created" | "updated" | "count";
export function sortFolders(list: Folder[], by: FolderSort, counts: Map<string, number>): Folder[] {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    switch (by) {
      case "name":
        return a.name.localeCompare(b.name, "th");
      case "created":
        return b.createdAt.localeCompare(a.createdAt);
      case "updated":
        return b.updatedAt.localeCompare(a.updatedAt);
      case "count":
        return (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0);
    }
  });
}
