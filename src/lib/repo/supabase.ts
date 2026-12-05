/**
 * Production repository backed by Supabase (PostgreSQL + RLS).
 * Only the anon key is used client-side; every row is protected by owner-only RLS.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AccountInsert, AccountMeta, AccountPatch, AccountQuery, AccountStatus, ActivityEntry, Folder, FolderColor, FolderIcon,
  ImportBatch, KeyStoreRecord, QueryPage, UserSettings, VaultStats,
} from "../types";
import type { ExistingRef } from "../duplicates";
import { chunks, sanitizeDetails, type FolderPatch, type NewFolder, type VaultRepo } from "./types";

type Row = Record<string, unknown>;
const s = (v: unknown) => (v == null ? null : String(v));

function toAccount(r: Row): AccountMeta {
  return {
    id: String(r.id), folderId: s(r.folder_id), seqNo: s(r.seq_no), loginId: String(r.login_id), title: String(r.title ?? ""),
    status: r.status as AccountStatus, tags: (r.tag_names as string[]) ?? [], notes: String(r.notes ?? ""),
    price: r.price == null ? null : Number(r.price), favorite: !!r.favorite, soldAt: s(r.sold_at), createdAt: String(r.created_at),
    updatedAt: String(r.updated_at), deletedAt: s(r.deleted_at), passwordHmac: String(r.password_hmac), importBatchId: s(r.import_batch_id),
  };
}
function toFolder(r: Row): Folder {
  return {
    id: String(r.id), parentId: s(r.parent_id), name: String(r.name), color: r.color as FolderColor, icon: r.icon as FolderIcon,
    systemKey: (r.system_key as AccountStatus) ?? null, defaultStatus: (r.default_status as AccountStatus) ?? null, pinned: !!r.pinned,
    favorite: !!r.favorite, sortOrder: Number(r.sort_order ?? 0), lastAccessedAt: s(r.last_accessed_at), createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}
function queryParams(q: AccountQuery): Row {
  return {
    scope: q.scope, folder_id: q.folderId ?? null, status: q.status ?? [], tags: q.tags ?? [], favorite: !!q.favorite,
    duplicates: !!q.duplicatesOnly, search: q.search ?? "", exact: !!q.exact, multi_ids: q.multiIds ?? [],
    date_field: q.dateField ?? null, from: q.from ?? null, to: q.to ?? null, sort: q.sort, dir: q.dir, limit: q.limit,
  };
}

export class SupabaseRepo implements VaultRepo {
  readonly mode = "supabase" as const;
  constructor(private sb: SupabaseClient, private userId: string) {}

  private check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
    if (res.error) throw new Error(res.error.message);
    return res.data;
  }

  async getKeyStore(): Promise<KeyStoreRecord | null> {
    const r = this.check(await this.sb.from("vault_keys").select("*").maybeSingle()) as Row | null;
    if (!r) return null;
    return {
      kdf: "PBKDF2-SHA256", iterations: Number(r.kdf_iterations), salt: String(r.kdf_salt), wrappedKey: String(r.wrapped_key),
      recoverySalt: s(r.recovery_salt), recoveryWrappedKey: s(r.recovery_wrapped_key), version: Number(r.version),
    };
  }
  async saveKeyStore(rec: KeyStoreRecord) {
    this.check(
      await this.sb.from("vault_keys").upsert({
        user_id: this.userId, kdf_iterations: rec.iterations, kdf_salt: rec.salt, wrapped_key: rec.wrappedKey,
        recovery_salt: rec.recoverySalt, recovery_wrapped_key: rec.recoveryWrappedKey, version: rec.version, updated_at: new Date().toISOString(),
      }),
    );
  }

  async getSettings() {
    const r = this.check(await this.sb.from("user_settings").select("settings").maybeSingle()) as Row | null;
    return (r?.settings as Partial<UserSettings>) ?? {};
  }
  async saveSettings(st: UserSettings) {
    this.check(await this.sb.from("user_settings").upsert({ user_id: this.userId, settings: st, updated_at: new Date().toISOString() }));
  }

  async listFolders() {
    return (this.check(await this.sb.from("folders").select("*").order("sort_order").order("name")) as Row[]).map(toFolder);
  }
  async folderCounts() {
    const rows = this.check(await this.sb.rpc("folder_counts")) as Row[];
    return new Map(rows.map((r) => [s(r.folder_id), Number(r.count)]));
  }
  async createFolder(f: NewFolder) {
    const r = this.check(
      await this.sb.from("folders").insert({
        ...(f.id ? { id: f.id } : {}), parent_id: f.parentId, name: f.name.trim(), color: f.color, icon: f.icon,
        system_key: f.systemKey ?? null, default_status: f.defaultStatus ?? null, sort_order: f.sortOrder ?? 0,
      }).select("*").single(),
    ) as Row;
    return toFolder(r);
  }
  async updateFolder(id: string, p: FolderPatch) {
    const row: Row = {};
    if (p.name !== undefined) row.name = p.name.trim();
    if (p.parentId !== undefined) row.parent_id = p.parentId;
    if (p.color !== undefined) row.color = p.color;
    if (p.icon !== undefined) row.icon = p.icon;
    if (p.pinned !== undefined) row.pinned = p.pinned;
    if (p.favorite !== undefined) row.favorite = p.favorite;
    if (p.defaultStatus !== undefined) row.default_status = p.defaultStatus;
    if (p.lastAccessedAt !== undefined) row.last_accessed_at = p.lastAccessedAt;
    if (p.sortOrder !== undefined) row.sort_order = p.sortOrder;
    const res = await this.sb.from("folders").update(row).eq("id", id);
    if (res.error) throw new Error(res.error.code === "23514" ? "FOLDER_CYCLE" : res.error.message);
  }
  async deleteFolders(ids: string[]) {
    for (const c of chunks(ids)) this.check(await this.sb.from("folders").delete().in("id", c));
  }

  async queryAccounts(q: AccountQuery): Promise<QueryPage> {
    const p = queryParams(q);
    if (q.cursor) {
      const [key, id] = JSON.parse(q.cursor) as [string, string];
      p.cursor_key = key;
      p.cursor_id = id;
    }
    const rows = this.check(await this.sb.rpc("query_accounts", { p })) as Row[];
    const last = rows.at(-1);
    return {
      rows: rows.map(toAccount),
      nextCursor: rows.length === q.limit && last ? JSON.stringify([last.sort_key, last.id]) : null,
    };
  }
  async countAccounts(q: AccountQuery) {
    return Number(this.check(await this.sb.rpc("count_accounts", { p: queryParams(q) })));
  }
  async queryAccountIds(q: AccountQuery) {
    return (this.check(await this.sb.rpc("query_account_ids", { p: queryParams(q) })) as unknown[]).map((x) =>
      typeof x === "string" ? x : String((x as Row).query_account_ids),
    );
  }
  async getAccounts(ids: string[]) {
    const out: AccountMeta[] = [];
    const cols = "id,folder_id,seq_no,login_id,title,status,tag_names,notes,price,favorite,sold_at,created_at,updated_at,deleted_at,password_hmac,import_batch_id";
    for (const c of chunks(ids, 300)) out.push(...(this.check(await this.sb.from("accounts").select(cols).in("id", c)) as unknown as Row[]).map(toAccount));
    const order = new Map(ids.map((id, i) => [id, i]));
    return out.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  }
  async getSecrets(ids: string[]) {
    const m = new Map<string, string>();
    for (const c of chunks(ids, 300)) {
      for (const r of this.check(await this.sb.from("accounts").select("id,password_ct").in("id", c)) as Row[]) m.set(String(r.id), String(r.password_ct));
    }
    return m;
  }
  async insertAccounts(rows: AccountInsert[]) {
    for (const c of chunks(rows)) {
      this.check(
        await this.sb.from("accounts").upsert(
          c.map((r) => ({
            id: r.id, user_id: this.userId, folder_id: r.folderId, seq_no: r.seqNo, login_id: r.loginId, password_ct: r.passwordCt,
            password_hmac: r.passwordHmac, title: r.title, status: r.status, notes: r.notes, price: r.price, favorite: r.favorite,
            sold_at: r.soldAt, import_batch_id: r.importBatchId, created_at: r.createdAt,
          })),
          { onConflict: "id", ignoreDuplicates: true },
        ),
      );
      const tagged = c.filter((r) => r.tags.length);
      const byTags = new Map<string, string[]>();
      for (const r of tagged) {
        const k = r.tags.join("\u0000");
        byTags.set(k, [...(byTags.get(k) ?? []), r.id]);
      }
      for (const [k, ids] of byTags) await this.setTags(ids, k.split("\u0000"), []);
    }
  }
  async updateAccounts(ids: string[], p: AccountPatch) {
    const row: Row = {};
    if (p.folderId !== undefined) row.folder_id = p.folderId;
    if (p.seqNo !== undefined) row.seq_no = p.seqNo;
    if (p.loginId !== undefined) row.login_id = p.loginId;
    if (p.title !== undefined) row.title = p.title;
    if (p.status !== undefined) row.status = p.status;
    if (p.notes !== undefined) row.notes = p.notes;
    if (p.price !== undefined) row.price = p.price;
    if (p.favorite !== undefined) row.favorite = p.favorite;
    if (p.soldAt !== undefined) row.sold_at = p.soldAt;
    if (p.passwordCt !== undefined) row.password_ct = p.passwordCt;
    if (p.passwordHmac !== undefined) row.password_hmac = p.passwordHmac;
    if (Object.keys(row).length) for (const c of chunks(ids)) this.check(await this.sb.from("accounts").update(row).in("id", c));
    if (p.tags !== undefined) {
      const current = await this.getAccounts(ids);
      for (const a of current) await this.setTags([a.id], p.tags, a.tags.filter((t) => !p.tags!.includes(t)));
    }
  }
  async setTags(ids: string[], add: string[], remove: string[]) {
    for (const c of chunks(ids)) this.check(await this.sb.rpc("set_account_tags", { p_ids: c, p_add: add, p_remove: remove }));
  }
  async listTags() {
    return (this.check(await this.sb.from("tags").select("name").order("name")) as Row[]).map((r) => String(r.name));
  }
  async softDelete(ids: string[]) {
    const now = new Date().toISOString();
    for (const c of chunks(ids)) this.check(await this.sb.from("accounts").update({ deleted_at: now }).in("id", c));
  }
  async restore(ids: string[]) {
    for (const c of chunks(ids)) this.check(await this.sb.from("accounts").update({ deleted_at: null }).in("id", c));
  }
  async purge(ids: string[]) {
    for (const c of chunks(ids)) this.check(await this.sb.from("accounts").delete().in("id", c));
  }
  async purgeExpired() {
    return Number(this.check(await this.sb.rpc("purge_expired_trash")));
  }
  async findByLoginIds(loginIds: string[]): Promise<ExistingRef[]> {
    const out: ExistingRef[] = [];
    for (const c of chunks(Array.from(new Set(loginIds)), 300)) {
      const rows = this.check(await this.sb.from("accounts").select("id,login_id,folder_id,password_hmac").is("deleted_at", null).in("login_id", c)) as Row[];
      out.push(...rows.map((r) => ({ id: String(r.id), loginId: String(r.login_id), folderId: s(r.folder_id), passwordHmac: String(r.password_hmac) })));
    }
    return out;
  }

  async getStats(): Promise<VaultStats> {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const r = this.check(await this.sb.rpc("vault_stats", { p_tz: tz })) as Row;
    return {
      total: Number(r.total), ready: Number(r.ready), newStock: Number(r.new_stock), sold: Number(r.sold), reserve: Number(r.reserve),
      uncategorized: Number(r.uncategorized), folders: Number(r.folders), addedToday: Number(r.added_today), addedWeek: Number(r.added_week),
      duplicates: Number(r.duplicates), trash: Number(r.trash),
    };
  }
  async dailyCounts(days: number) {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    return (this.check(await this.sb.rpc("daily_counts", { p_days: days, p_tz: tz })) as Row[]).map((r) => ({ day: String(r.day), count: Number(r.count) }));
  }

  async logActivity(e: Omit<ActivityEntry, "id" | "createdAt">) {
    this.check(
      await this.sb.from("activity_logs").insert({
        user_id: this.userId, action: e.action, entity_type: e.entityType, entity_id: e.entityId, count: e.count, details: sanitizeDetails(e.details),
      }),
    );
  }
  async listActivity(limit: number, entityId?: string) {
    let q = this.sb.from("activity_logs").select("*").order("created_at", { ascending: false }).limit(limit);
    if (entityId) q = q.or(`entity_id.eq.${entityId},details->ids.cs.${JSON.stringify([entityId])}`);
    return (this.check(await q) as Row[]).map((r) => ({
      id: String(r.id), action: r.action as ActivityEntry["action"], entityType: r.entity_type as ActivityEntry["entityType"],
      entityId: s(r.entity_id), count: Number(r.count), details: (r.details as ActivityEntry["details"]) ?? {}, createdAt: String(r.created_at),
    }));
  }

  async createImportBatch(b: Omit<ImportBatch, "createdAt">) {
    const res = await this.sb.from("import_batches").insert({
      id: b.id, user_id: this.userId, idempotency_key: b.idempotencyKey, source: b.source, folder_id: b.folderId, total: b.total,
    });
    if (res.error) {
      if (res.error.code === "23505") return "exists" as const;
      throw new Error(res.error.message);
    }
    return "created" as const;
  }
  async completeImportBatch(id: string, imported: number, skipped: number) {
    this.check(await this.sb.from("import_batches").update({ imported, skipped, status: "done", completed_at: new Date().toISOString() }).eq("id", id));
  }
}
