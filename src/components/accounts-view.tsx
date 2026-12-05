"use client";
import * as React from "react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDownUp, Check, CheckSquare, Copy, CopyPlus, Eye, EyeOff, FolderInput, History, Inbox, LayoutGrid, List, ListFilter,
  MoreHorizontal, Pencil, Plus, RotateCcw, Rows3, Search, Star, Tag, Tags, Trash2, X, Hash, Share2, ScanSearch,
} from "lucide-react";
import { toast } from "sonner";
import { useVault } from "./vault-provider";
import { Badge, Button, Checkbox, Dialog, EmptyState, Input, Menu, Select, Skeleton, Switch, Textarea, type MenuItem } from "./ui";
import { AccountDialog, ConfirmDialog, MoveDialog, RenumberDialog, TagsDialog } from "./account-dialogs";
import { CopyExportDialog } from "./copy-export";
import { DND_ACCOUNTS, FolderGlyph, folderLabel } from "./folder-ui";
import { STATUSES, type AccountMeta, type AccountQuery, type AccountStatus, type SortField } from "@/lib/types";
import { parseMultiIds } from "@/lib/query";
import { cn, copyText, formatDate } from "@/lib/utils";

const STATUS_TONE: Record<AccountStatus, "success" | "accent" | "neutral" | "warning"> = {
  ready: "success", new_stock: "accent", sold: "neutral", reserve: "warning", uncategorized: "neutral",
};

export function StatusBadge({ s }: { s: AccountStatus }) {
  const { t } = useVault();
  return <Badge tone={STATUS_TONE[s]}>{s === "ready" && <span className="h-1.5 w-1.5 rounded-full bg-success" />}{t(`status_${s}`)}</Badge>;
}

interface Filters {
  status: AccountStatus[];
  tags: string[];
  favorite: boolean;
  duplicates: boolean;
  dateField: "" | "created_at" | "updated_at" | "sold_at";
  from: string;
  to: string;
}
const EMPTY_FILTERS: Filters = { status: [], tags: [], favorite: false, duplicates: false, dateField: "", from: "", to: "" };

function useDebounced<T>(v: T, ms: number) {
  const [d, setD] = React.useState(v);
  React.useEffect(() => {
    const h = setTimeout(() => setD(v), ms);
    return () => clearTimeout(h);
  }, [v, ms]);
  return d;
}

/** Inline editable text cell (double-click / tap pencil). */
function InlineEdit({ value, onSave, className, mono }: { value: string; onSave: (v: string) => Promise<void>; className?: string; mono?: boolean }) {
  const [editing, setEditing] = React.useState(false);
  const [v, setV] = React.useState(value);
  React.useEffect(() => setV(value), [value]);
  if (!editing) {
    return (
      <span onDoubleClick={(e) => { e.stopPropagation(); setEditing(true); }} className={cn("block min-w-0 cursor-text truncate", mono && "font-mono", !value && "text-muted/50", className)} title={value}>
        {value || "—"}
      </span>
    );
  }
  const commit = async () => {
    setEditing(false);
    if (v !== value) await onSave(v);
  };
  return (
    <input
      autoFocus
      value={v}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") void commit(); if (e.key === "Escape") { setV(value); setEditing(false); } }}
      className={cn("h-7 w-full min-w-0 rounded-md bg-bg px-1.5 text-[13px] outline-none ring-2 ring-accent/60", mono && "font-mono")}
    />
  );
}

export function AccountsView({ scope, folderId = null, title, subtitle }: { scope: "all" | "folder" | "trash"; folderId?: string | null; title: string; subtitle?: React.ReactNode }) {
  const { repo, svc, folders, settings, updateSettings, t, version, bump } = useVault();
  const [search, setSearch] = React.useState("");
  const [exact, setExact] = React.useState(false);
  const [multi, setMulti] = React.useState<string[]>([]);
  const [filters, setFilters] = React.useState<Filters>(EMPTY_FILTERS);
  const [sort, setSort] = React.useState<{ f: SortField; d: "asc" | "desc" }>({ f: "created_at", d: "desc" });
  const [rows, setRows] = React.useState<AccountMeta[]>([]);
  const [cursor, setCursor] = React.useState<string | null>(null);
  const [total, setTotal] = React.useState<number | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = React.useState(false);
  const lastIdx = React.useRef<number | null>(null);
  const [revealed, setRevealed] = React.useState<Map<string, string>>(new Map());
  const [dlg, setDlg] = React.useState<null | "move" | "addTags" | "removeTags" | "renumber" | "copy" | "delete" | "purge" | "filters" | "multi" | "add" | "emptyTrash">(null);
  const [editing, setEditing] = React.useState<AccountMeta | null>(null);
  const [actionIds, setActionIds] = React.useState<string[]>([]);
  const [multiText, setMultiText] = React.useState("");
  const loadingMore = React.useRef(false);
  const reqId = React.useRef(0);
  const dSearch = useDebounced(search, 250);
  const view = settings.view;

  const query = React.useMemo<Omit<AccountQuery, "cursor">>(() => ({
    scope, folderId, search: dSearch, exact, multiIds: multi, status: filters.status, tags: filters.tags, favorite: filters.favorite,
    duplicatesOnly: filters.duplicates, dateField: filters.dateField || undefined,
    from: filters.from ? new Date(filters.from + "T00:00:00").toISOString() : undefined,
    to: filters.to ? new Date(filters.to + "T23:59:59.999").toISOString() : undefined,
    sort: sort.f, dir: sort.d, limit: Math.max(50, settings.pageSize),
  }), [scope, folderId, dSearch, exact, multi, filters, sort, settings.pageSize]);

  // load first page whenever query/data changes
  React.useEffect(() => {
    if (!repo) return;
    const id = ++reqId.current;
    setLoading(true);
    Promise.all([repo.queryAccounts({ ...query, cursor: null }), repo.countAccounts(query)])
      .then(([page, count]) => {
        if (id !== reqId.current) return;
        setRows(page.rows);
        setCursor(page.nextCursor);
        setTotal(count);
      })
      .catch((e) => toast.error((e as Error).message))
      .finally(() => id === reqId.current && setLoading(false));
  }, [repo, query, version]);

  React.useEffect(() => { setSelected(new Set()); setAllMatching(false); }, [query]);
  // hide revealed passwords after 30s and on unmount
  React.useEffect(() => {
    if (!revealed.size) return;
    const h = setTimeout(() => setRevealed(new Map()), 30_000);
    return () => clearTimeout(h);
  }, [revealed]);

  const loadMore = React.useCallback(async () => {
    if (!repo || !cursor || loadingMore.current) return;
    loadingMore.current = true;
    const id = reqId.current;
    try {
      const page = await repo.queryAccounts({ ...query, cursor });
      if (id !== reqId.current) return;
      setRows((r) => [...r, ...page.rows]);
      setCursor(page.nextCursor);
    } finally {
      loadingMore.current = false;
    }
  }, [repo, cursor, query]);

  // ---------- virtualization ----------
  const listRef = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(1024);
  React.useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const isMobile = width < 720;
  const effectiveView = view === "table" && isMobile ? "list" : view;
  const cols = effectiveView === "card" ? Math.max(1, Math.floor(width / 280)) : 1;
  const rowCount = Math.ceil(rows.length / cols);
  const rowH = effectiveView === "table" ? 44 : effectiveView === "list" ? 64 : 152;
  const v = useWindowVirtualizer({ count: rowCount, estimateSize: () => rowH, overscan: 10, scrollMargin: listRef.current?.offsetTop ?? 0 });
  const items = v.getVirtualItems();
  React.useEffect(() => {
    const last = items.at(-1);
    if (last && last.index >= rowCount - 8) void loadMore();
  }, [items, rowCount, loadMore]);

  // ---------- selection ----------
  const toggle = (id: string, idx: number, shift: boolean) => {
    setAllMatching(false);
    setSelected((prev) => {
      const next = new Set(prev);
      if (shift && lastIdx.current !== null) {
        const [a, b] = [Math.min(lastIdx.current, idx), Math.max(lastIdx.current, idx)];
        for (let i = a; i <= b; i++) next.add(rows[i].id);
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    lastIdx.current = idx;
  };
  const allLoadedSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const selCount = allMatching ? total ?? selected.size : selected.size;
  const resolveIds = async (): Promise<string[]> => (allMatching && svc ? svc.allIds(query) : [...selected]);

  const runBulk = async (fn: (ids: string[]) => Promise<unknown>, msg?: string) => {
    try {
      const ids = actionIds.length ? actionIds : await resolveIds();
      if (!ids.length) return;
      await fn(ids);
      if (msg) toast.success(msg);
      setSelected(new Set());
      setAllMatching(false);
      setActionIds([]);
      bump();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const openFor = (ids: string[], d: NonNullable<typeof dlg>) => { setActionIds(ids); setDlg(d); };
  const openBulk = (d: NonNullable<typeof dlg>) => { setActionIds([]); setDlg(d); };

  // ---------- per-row actions ----------
  const reveal = async (a: AccountMeta) => {
    if (!svc) return;
    if (revealed.has(a.id)) return setRevealed((m) => { const n = new Map(m); n.delete(a.id); return n; });
    try {
      const pw = await svc.reveal(a.id);
      setRevealed((m) => new Map(m).set(a.id, pw));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const copy = async (a: AccountMeta, what: "id" | "pw" | "both") => {
    if (!svc) return;
    try {
      const text = what === "id" ? a.loginId : what === "pw" ? await svc.reveal(a.id) : `${a.loginId} ${await svc.reveal(a.id)}`;
      const clear = what === "id" ? 0 : settings.clipboardClearSeconds;
      if (await copyText(text, clear)) toast.success(clear ? t("copiedClear", { s: clear }) : t("copied"));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const quickPatch = async (a: AccountMeta, patch: Partial<AccountMeta>) => {
    if (!svc) return;
    try {
      await svc.updateAccount(a, patch);
      setRows((rs) => rs.map((r) => (r.id === a.id ? { ...r, ...patch } : r))); // optimistic
      bump();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const softDeleteOne = async (a: AccountMeta) => {
    if (!svc) return;
    await svc.softDelete([a.id]);
    setRows((rs) => rs.filter((r) => r.id !== a.id));
    toast.success(t("deleted"), { action: { label: t("undo"), onClick: () => { void svc.restore([a.id]).then(bump); } } });
    bump();
  };

  const rowMenu = (a: AccountMeta): MenuItem[] =>
    scope === "trash"
      ? [
          { label: t("restore"), icon: RotateCcw, onSelect: () => runBulkFor([a.id], (ids) => svc!.restore(ids), t("restore")) },
          { label: t("deleteForever"), icon: Trash2, danger: true, onSelect: () => openFor([a.id], "purge") },
        ]
      : [
          { label: t("copyId"), icon: Copy, onSelect: () => copy(a, "id") },
          { label: t("copyPassword"), icon: Copy, onSelect: () => copy(a, "pw") },
          { label: t("copyBoth"), icon: Copy, onSelect: () => copy(a, "both") },
          { label: revealed.has(a.id) ? t("hide") : t("show"), icon: revealed.has(a.id) ? EyeOff : Eye, onSelect: () => reveal(a) },
          { separator: true, label: "" },
          { label: t("edit"), icon: Pencil, onSelect: () => setEditing(a) },
          ...STATUSES.filter((s) => s !== a.status).map((s) => ({ label: `${t("changeStatus")}: ${t(`status_${s}`)}`, icon: Check, onSelect: () => quickPatch(a, { status: s }) })),
          { label: t("move"), icon: FolderInput, onSelect: () => openFor([a.id], "move") },
          { label: t("duplicate"), icon: CopyPlus, onSelect: () => runBulkFor([a.id], (ids) => svc!.duplicate(ids), t("saved")) },
          { label: a.favorite ? t("removeFavorite") : t("addFavorite"), icon: Star, onSelect: () => quickPatch(a, { favorite: !a.favorite }) },
          { label: t("history"), icon: History, onSelect: () => setEditing(a) },
          { separator: true, label: "" },
          { label: t("delete"), icon: Trash2, danger: true, onSelect: () => softDeleteOne(a) },
        ];
  const runBulkFor = async (ids: string[], fn: (ids: string[]) => Promise<unknown>, msg?: string) => {
    try {
      await fn(ids);
      if (msg) toast.success(msg);
      bump();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const dragProps = (a: AccountMeta) => ({
    draggable: scope !== "trash" && !isMobile,
    onDragStart: (e: React.DragEvent) => {
      const ids = selected.has(a.id) ? [...selected] : [a.id];
      e.dataTransfer.setData(DND_ACCOUNTS, JSON.stringify(ids));
      e.dataTransfer.effectAllowed = "move";
    },
  });

  const pw = (a: AccountMeta) => (
    <span className="flex min-w-0 items-center gap-1">
      <span className={cn("truncate font-mono text-[12.5px]", !revealed.has(a.id) && "tracking-widest text-muted")}>{revealed.get(a.id) ?? "••••••••"}</span>
      {scope !== "trash" && (
        <>
          <button onClick={(e) => { e.stopPropagation(); void reveal(a); }} className="shrink-0 rounded p-1 text-muted hover:bg-border/50 hover:text-fg" aria-label={revealed.has(a.id) ? t("hide") : t("show")}>
            {revealed.has(a.id) ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
          <button onClick={(e) => { e.stopPropagation(); void copy(a, "pw"); }} className="shrink-0 rounded p-1 text-muted hover:bg-border/50 hover:text-fg" aria-label={t("copyPassword")}><Copy className="h-3.5 w-3.5" /></button>
        </>
      )}
    </span>
  );

  const daysLeft = (a: AccountMeta) => (a.deletedAt ? Math.max(0, 30 - Math.floor((Date.now() - Date.parse(a.deletedAt)) / 86_400_000)) : 0);

  // ---------- renderers ----------
  const TableRow = ({ a, idx }: { a: AccountMeta; idx: number }) => (
    <div {...dragProps(a)} onClick={(e) => (e.shiftKey || selected.size ? toggle(a.id, idx, e.shiftKey) : undefined)}
      className={cn("group grid h-11 items-center gap-3 border-b border-border/60 px-3 text-[13px] transition-colors hover:bg-elevated/60",
        "grid-cols-[18px_18px_56px_minmax(140px,1.4fr)_minmax(140px,1.2fr)_minmax(80px,1fr)_110px_minmax(90px,0.8fr)_90px_28px]",
        selected.has(a.id) && "bg-accent/[0.07]")} data-testid="account-row">
      <Checkbox checked={allMatching || selected.has(a.id)} onChange={(_, e) => toggle(a.id, idx, e.shiftKey)} label="select" />
      <button onClick={(e) => { e.stopPropagation(); void quickPatch(a, { favorite: !a.favorite }); }} aria-label={t("favorite")}>
        <Star className={cn("h-3.5 w-3.5", a.favorite ? "fill-amber-400 text-amber-400" : "text-muted/40 hover:text-muted")} />
      </button>
      <InlineEdit value={a.seqNo ?? ""} mono className="text-muted" onSave={(v) => quickPatch(a, { seqNo: v || null })} />
      <span className="flex min-w-0 items-center gap-1">
        <button onClick={(e) => { e.stopPropagation(); void copy(a, "id"); }} className="truncate text-left font-mono text-[12.5px] hover:text-accent" title={t("copyId")}>{a.loginId}</button>
      </span>
      {pw(a)}
      <InlineEdit value={a.title} onSave={(v) => quickPatch(a, { title: v })} />
      <span>{scope === "trash" ? <Badge tone="danger">{t("daysLeft", { n: daysLeft(a) })}</Badge> : <StatusPicker a={a} onPick={(s) => quickPatch(a, { status: s })} />}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-muted">
        {a.folderId ? <><FolderGlyph folder={folders.find((f) => f.id === a.folderId) ?? { icon: "folder", color: "slate" }} className="h-3.5 w-3.5" /><span className="truncate">{folders.find((f) => f.id === a.folderId)?.name ?? "—"}</span></> : "—"}
        {a.tags.slice(0, 2).map((tg) => <Badge key={tg}>{tg}</Badge>)}
      </span>
      <span className="text-[12px] text-muted tabular">{formatDate(a.createdAt, settings.language)}</span>
      <Menu trigger={<button className="rounded p-1 text-muted opacity-60 hover:bg-border/50 group-hover:opacity-100" aria-label={t("more")}><MoreHorizontal className="h-4 w-4" /></button>} items={rowMenu(a)} />
    </div>
  );

  const ListRow = ({ a, idx }: { a: AccountMeta; idx: number }) => (
    <div {...dragProps(a)} className={cn("flex h-16 items-center gap-3 border-b border-border/60 px-3 active:bg-elevated", selected.has(a.id) && "bg-accent/[0.07]")}
      onClick={() => (selected.size ? toggle(a.id, idx, false) : setEditing(a))} data-testid="account-row">
      <Checkbox checked={allMatching || selected.has(a.id)} onChange={(_, e) => toggle(a.id, idx, e.shiftKey)} label="select" className="h-5 w-5" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          {a.seqNo && <span className="font-mono text-[11px] text-muted">#{a.seqNo}</span>}
          <span className="truncate font-mono text-[14px] font-medium">{a.loginId}</span>
          {a.favorite && <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted">
          {scope === "trash" ? <Badge tone="danger">{t("daysLeft", { n: daysLeft(a) })}</Badge> : <StatusBadge s={a.status} />}
          {revealed.has(a.id) ? <span className="truncate font-mono text-fg">{revealed.get(a.id)}</span> : <span className="truncate">{a.title || folders.find((f) => f.id === a.folderId)?.name}</span>}
        </div>
      </div>
      {scope !== "trash" && (
        <>
          <button onClick={(e) => { e.stopPropagation(); void copy(a, "id"); }} className="flex h-10 w-9 items-center justify-center rounded-lg text-muted active:bg-border/60" aria-label={t("copyId")}><span className="text-[10px] font-bold">ID</span></button>
          <button onClick={(e) => { e.stopPropagation(); void copy(a, "pw"); }} className="flex h-10 w-9 items-center justify-center rounded-lg text-muted active:bg-border/60" aria-label={t("copyPassword")}><Copy className="h-4 w-4" /></button>
        </>
      )}
      <Menu trigger={<button className="flex h-10 w-8 items-center justify-center rounded-lg text-muted active:bg-border/60" aria-label={t("more")}><MoreHorizontal className="h-4 w-4" /></button>} items={rowMenu(a)} />
    </div>
  );

  const Card = ({ a, idx }: { a: AccountMeta; idx: number }) => (
    <div {...dragProps(a)} className={cn("flex h-[140px] flex-col rounded-xl bg-surface p-3.5 ring-1 ring-border transition hover:ring-accent/40", selected.has(a.id) && "ring-2 ring-accent")} data-testid="account-row">
      <div className="flex items-start gap-2">
        <Checkbox checked={allMatching || selected.has(a.id)} onChange={(_, e) => toggle(a.id, idx, e.shiftKey)} label="select" />
        <div className="min-w-0 flex-1">
          <button onClick={() => copy(a, "id")} className="block w-full truncate text-left font-mono text-[14px] font-medium hover:text-accent">{a.loginId}</button>
          <div className="truncate text-[12px] text-muted">{a.seqNo ? `#${a.seqNo} · ` : ""}{a.title || folderLabel(folders, a.folderId)}</div>
        </div>
        <Menu trigger={<button className="rounded p-1 text-muted hover:bg-border/50" aria-label={t("more")}><MoreHorizontal className="h-4 w-4" /></button>} items={rowMenu(a)} />
      </div>
      <div className="mt-3 rounded-lg bg-bg px-2 py-1.5">{pw(a)}</div>
      <div className="mt-auto flex items-center gap-1.5">
        {scope === "trash" ? <Badge tone="danger">{t("daysLeft", { n: daysLeft(a) })}</Badge> : <StatusBadge s={a.status} />}
        {a.tags.slice(0, 2).map((tg) => <Badge key={tg}>{tg}</Badge>)}
        {a.price != null && <span className="ml-auto text-[12px] font-medium tabular">฿{a.price.toLocaleString()}</span>}
      </div>
    </div>
  );

  const filterCount = filters.status.length + filters.tags.length + Number(filters.favorite) + Number(filters.duplicates) + Number(!!filters.dateField && !!(filters.from || filters.to)) + (multi.length ? 1 : 0);

  return (
    <div className="mx-auto w-full max-w-[1400px] px-3 py-4 md:px-6 md:py-6">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold tracking-tight md:text-2xl">{title}</h1>
          <div className="mt-0.5 text-[13px] text-muted">{subtitle}{total !== null && <span className="tabular">{subtitle ? " · " : ""}{t("items", { n: total.toLocaleString() })}</span>}</div>
        </div>
        {scope === "trash" ? (
          total ? <Button variant="danger" size="sm" onClick={() => setDlg("emptyTrash")}><Trash2 className="h-4 w-4" />{t("emptyTrashAll")}</Button> : null
        ) : (
          <Button variant="primary" size="sm" className="hidden md:inline-flex" onClick={() => setDlg("add")}><Plus className="h-4 w-4" />{t("addAccount")}</Button>
        )}
      </div>

      {/* toolbar */}
      <div className="sticky top-[calc(3rem+env(safe-area-inset-top))] z-20 -mx-3 mb-2 flex flex-wrap items-center gap-2 bg-bg/90 px-3 py-2 backdrop-blur md:top-0 md:-mx-6 md:px-6">
        <div className="relative min-w-[180px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("searchPlaceholder")} className="pl-9 pr-16" data-testid="search" />
          <button onClick={() => setExact(!exact)} className={cn("absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1", exact ? "bg-accent/15 text-accent ring-accent/40" : "text-muted ring-border")} title={t("exact")}>
            {exact ? "=" : "≈"} {t("exact")}
          </button>
        </div>
        <Button variant="secondary" size="icon" onClick={() => { setMultiText(multi.join("\n")); setDlg("multi"); }} title={t("multiSearch")} aria-label={t("multiSearch")} className={cn(multi.length && "ring-accent text-accent")}><ScanSearch className="h-4 w-4" /></Button>
        <Button variant="secondary" size="sm" onClick={() => setDlg("filters")} className={cn("h-10 md:h-9", filterCount && "text-accent ring-accent/50")}>
          <ListFilter className="h-4 w-4" /><span className="hidden sm:inline">{t("filters")}</span>{filterCount > 0 && <span className="rounded bg-accent px-1 text-[10px] text-white">{filterCount}</span>}
        </Button>
        <div className="flex items-center">
          <Select value={sort.f} onChange={(e) => setSort({ ...sort, f: e.target.value as SortField })} className="w-[120px]" aria-label={t("sort")}>
            <option value="created_at">{t("createdAt")}</option>
            <option value="updated_at">{t("updatedAt")}</option>
            <option value="login_id">ID</option>
            <option value="seq_no">{t("seqNo")}</option>
            <option value="title">{t("title")}</option>
            <option value="sold_at">{t("soldAt")}</option>
          </Select>
          <button onClick={() => setSort({ ...sort, d: sort.d === "asc" ? "desc" : "asc" })} className="ml-1 flex h-10 w-9 items-center justify-center rounded-lg text-muted ring-1 ring-border hover:text-fg md:h-9" aria-label="direction">
            <ArrowDownUp className={cn("h-4 w-4 transition-transform", sort.d === "asc" && "rotate-180")} />
          </button>
        </div>
        <div className="flex rounded-lg p-0.5 ring-1 ring-border">
          {([["table", Rows3, t("viewTable")], ["list", List, t("viewList")], ["card", LayoutGrid, t("viewCard")]] as const).map(([k, I, label]) => (
            <button key={k} onClick={() => updateSettings({ view: k })} className={cn("flex h-8 w-8 items-center justify-center rounded-md", view === k ? "bg-elevated text-fg shadow-sm" : "text-muted", k === "table" && "hidden md:flex")} title={label} aria-label={label}>
              <I className="h-4 w-4" />
            </button>
          ))}
        </div>
      </div>

      {multi.length > 0 && (
        <div className="mb-2 flex items-center gap-2 text-[12px] text-accent">
          <ScanSearch className="h-3.5 w-3.5" /> {t("multiSearch")}: {multi.length}
          <button onClick={() => setMulti([])} className="rounded p-0.5 hover:bg-accent/10" aria-label={t("clearFilters")}><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {/* select-all bar */}
      {rows.length > 0 && (
        <div className="mb-1 flex h-8 items-center gap-3 px-3 text-[12px] text-muted">
          <Checkbox checked={allLoadedSelected || allMatching} indeterminate={selected.size > 0 && !allLoadedSelected} onChange={(v) => { setAllMatching(false); setSelected(v ? new Set(rows.map((r) => r.id)) : new Set()); }} label={t("selectAll")} />
          <span>{t("selectAll")}</span>
          {allLoadedSelected && total !== null && total > rows.length && !allMatching && (
            <button className="font-medium text-accent" onClick={() => setAllMatching(true)}>{t("selectAllMatching", { n: total.toLocaleString() })}</button>
          )}
          {effectiveView === "table" && <span className="ml-auto hidden text-[11px] md:inline">Shift+Click = range · Double-click = edit</span>}
        </div>
      )}

      {effectiveView === "table" && rows.length > 0 && (
        <div className="grid grid-cols-[18px_18px_56px_minmax(140px,1.4fr)_minmax(140px,1.2fr)_minmax(80px,1fr)_110px_minmax(90px,0.8fr)_90px_28px] gap-3 border-b border-border px-3 pb-2 text-[11px] font-medium uppercase tracking-wide text-muted">
          <span /><span /><span>{t("seqNo")}</span><span>ID</span><span>{t("password")}</span><span>{t("title")}</span><span>{t("status")}</span><span>{t("folder")}</span><span>{t("createdAt")}</span><span />
        </div>
      )}

      <div ref={listRef} className={cn(effectiveView !== "card" && "overflow-hidden rounded-xl bg-surface/50 ring-1 ring-border/60", effectiveView === "table" && "rounded-t-none")}>
        {loading && !rows.length ? (
          <div className="space-y-2 p-3">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
        ) : rows.length === 0 ? (
          scope === "trash" ? <EmptyState icon={Trash2} title={t("emptyTrash")} hint={t("trashHint")} />
            : dSearch || filterCount ? <EmptyState icon={Search} title={t("emptySearch")} action={<Button variant="secondary" onClick={() => { setSearch(""); setFilters(EMPTY_FILTERS); setMulti([]); }}>{t("clearFilters")}</Button>} />
              : <EmptyState icon={Inbox} title={t("emptyVault")} hint={t("emptyVaultHint")} action={<QuickAddButton />} />
        ) : (
          <div style={{ height: v.getTotalSize(), position: "relative" }}>
            {items.map((vi) => (
              <div key={vi.key} className={cn(effectiveView === "card" && "grid gap-3 pb-3")}
                style={{ position: "absolute", top: 0, left: 0, right: 0, transform: `translateY(${vi.start - v.options.scrollMargin}px)`, ...(effectiveView === "card" ? { gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` } : {}) }}>
                {Array.from({ length: cols }, (_, c) => {
                  const idx = vi.index * cols + c;
                  const a = rows[idx];
                  if (!a) return null;
                  return effectiveView === "table" ? <TableRow key={a.id} a={a} idx={idx} /> : effectiveView === "list" ? <ListRow key={a.id} a={a} idx={idx} /> : <Card key={a.id} a={a} idx={idx} />;
                })}
              </div>
            ))}
          </div>
        )}
      </div>
      {cursor && <div className="py-4 text-center text-xs text-muted">{t("loading")}</div>}

      {/* floating bulk action bar */}
      <AnimatePresence>
        {selCount > 0 && (
          <motion.div initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }} transition={{ type: "spring", stiffness: 500, damping: 40 }}
            className="fixed inset-x-2 bottom-[calc(92px+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-3xl items-center gap-1 overflow-x-auto rounded-2xl bg-elevated p-1.5 shadow-pop md:bottom-6" data-testid="bulk-bar">
            <span className="flex shrink-0 items-center gap-1.5 px-2 text-[13px] font-medium"><CheckSquare className="h-4 w-4 text-accent" />{t("selected", { n: selCount.toLocaleString() })}</span>
            <div className="mx-1 h-5 w-px shrink-0 bg-border" />
            {scope === "trash" ? (
              <>
                <BarBtn icon={RotateCcw} label={t("restore")} onClick={() => runBulk((ids) => svc!.restore(ids), t("restore"))} />
                <BarBtn icon={Trash2} label={t("deleteForever")} danger onClick={() => openBulk("purge")} />
              </>
            ) : (
              <>
                <BarBtn icon={Share2} label={t("copyExport")} onClick={() => openBulk("copy")} />
                <BarBtn icon={FolderInput} label={t("move")} onClick={() => openBulk("move")} />
                <Menu align="start" trigger={<BarBtn icon={Check} label={t("status")} />} items={STATUSES.map((s) => ({ label: t(`status_${s}`), onSelect: () => runBulk((ids) => svc!.setStatus(ids, s), t("saved")) }))} />
                <Menu align="start" trigger={<BarBtn icon={MoreHorizontal} label={t("more")} />} items={[
                  { label: t("addTags"), icon: Tag, onSelect: () => openBulk("addTags") },
                  { label: t("removeTags"), icon: Tags, onSelect: () => openBulk("removeTags") },
                  { label: t("renumber"), icon: Hash, onSelect: () => openBulk("renumber") },
                  { label: t("duplicate"), icon: CopyPlus, onSelect: () => runBulk((ids) => svc!.duplicate(ids), t("saved")) },
                  { label: t("addFavorite"), icon: Star, onSelect: () => runBulk((ids) => svc!.setFavorite(ids, true)) },
                ]} />
                <BarBtn icon={Trash2} label={t("delete")} danger onClick={() => openBulk("delete")} />
              </>
            )}
            <button onClick={() => { setSelected(new Set()); setAllMatching(false); }} className="ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-border/50" aria-label={t("clearSelection")}><X className="h-4 w-4" /></button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* dialogs */}
      <MoveDialog open={dlg === "move"} onClose={() => setDlg(null)} onMove={(fid) => runBulk((ids) => svc!.move(ids, fid, folders.find((f) => f.id === fid)?.name), t("saved"))} />
      <TagsDialog open={dlg === "addTags" || dlg === "removeTags"} mode={dlg === "removeTags" ? "remove" : "add"} onClose={() => setDlg(null)}
        onApply={(tags) => runBulk((ids) => (dlg === "removeTags" ? svc!.tags(ids, [], tags) : svc!.tags(ids, tags, [])), t("saved"))} />
      <RenumberDialog open={dlg === "renumber"} onClose={() => setDlg(null)} onApply={(s, p) => runBulk(async (ids) => {
        const ordered = rows.filter((r) => ids.includes(r.id)).map((r) => r.id);
        await svc!.renumber(ordered.length === ids.length ? ordered : ids, s, p);
      }, t("saved"))} />
      <ConfirmDialog open={dlg === "delete"} onClose={() => setDlg(null)} title={t("areYouSure")} description={`${t("selected", { n: selCount })} → ${t("trash")}`} confirmLabel={t("delete")} danger onConfirm={() => runBulk((ids) => svc!.softDelete(ids), t("deleted"))} />
      <ConfirmDialog open={dlg === "purge"} onClose={() => setDlg(null)} title={t("deleteForever")} description={t("areYouSure")} confirmLabel={t("deleteForever")} danger onConfirm={() => runBulk((ids) => svc!.purge(ids), t("deleted"))} />
      <ConfirmDialog open={dlg === "emptyTrash"} onClose={() => setDlg(null)} title={t("emptyTrashAll")} description={`${t("items", { n: total ?? 0 })} — ${t("areYouSure")}`} confirmLabel={t("deleteForever")} danger
        onConfirm={async () => { const ids = await svc!.allIds(query); await svc!.purge(ids); bump(); }} />
      <CopyExportDialog open={dlg === "copy"} onClose={() => setDlg(null)} ids={dlg === "copy" ? (allMatching ? [] : [...selected]) : []} allQuery={allMatching ? query : null} />
      <AccountDialog open={dlg === "add" || !!editing} account={editing} defaultFolderId={folderId} onClose={() => { setDlg(null); setEditing(null); }} />

      <Dialog open={dlg === "multi"} onClose={() => setDlg(null)} title={t("multiSearch")} description={t("multiSearchHint")}
        footer={<><Button variant="ghost" onClick={() => { setMulti([]); setDlg(null); }}>{t("clearFilters")}</Button><Button variant="primary" onClick={() => { setMulti(parseMultiIds(multiText)); setDlg(null); }}>{t("search")}</Button></>}>
        <Textarea value={multiText} onChange={(e) => setMultiText(e.target.value)} rows={8} className="font-mono text-[13px]" autoFocus />
        <p className="mt-2 text-xs text-muted">{parseMultiIds(multiText).length} ID</p>
      </Dialog>

      <Dialog open={dlg === "filters"} onClose={() => setDlg(null)} title={t("filters")}
        footer={<><Button variant="ghost" onClick={() => setFilters(EMPTY_FILTERS)}>{t("clearFilters")}</Button><Button variant="primary" onClick={() => setDlg(null)}>{t("confirm")}</Button></>}>
        <FiltersForm filters={filters} setFilters={setFilters} />
      </Dialog>
    </div>
  );
}

function BarBtn({ icon: I, label, onClick, danger }: { icon: React.ComponentType<{ className?: string }>; label: string; onClick?: (e: React.MouseEvent) => void; danger?: boolean }) {
  return (
    <button onClick={onClick} className={cn("flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors", danger ? "text-danger hover:bg-danger/10" : "hover:bg-border/50")}>
      <I className="h-4 w-4" /><span className="hidden sm:inline">{label}</span>
    </button>
  );
}

function StatusPicker({ a, onPick }: { a: AccountMeta; onPick: (s: AccountStatus) => void }) {
  const { t } = useVault();
  return (
    <Menu align="start" trigger={<button className="rounded-md hover:ring-1 hover:ring-border" aria-label={t("changeStatus")}><StatusBadge s={a.status} /></button>}
      items={STATUSES.map((s) => ({ label: t(`status_${s}`), icon: s === a.status ? Check : undefined, onSelect: () => s !== a.status && onPick(s) }))} />
  );
}

function FiltersForm({ filters, setFilters }: { filters: Filters; setFilters: (f: Filters) => void }) {
  const { t, repo } = useVault();
  const [tags, setTags] = React.useState<string[]>([]);
  React.useEffect(() => { repo?.listTags().then(setTags).catch(() => {}); }, [repo]);
  const toggleIn = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  return (
    <div className="space-y-5">
      <div>
        <div className="mb-2 text-xs font-medium text-muted">{t("status")}</div>
        <div className="flex flex-wrap gap-1.5">
          {STATUSES.map((s) => (
            <button key={s} onClick={() => setFilters({ ...filters, status: toggleIn(filters.status, s) })} className={cn("rounded-lg px-2.5 py-1.5 text-[13px] ring-1", filters.status.includes(s) ? "bg-accent/15 text-accent ring-accent/50" : "ring-border")}>{t(`status_${s}`)}</button>
          ))}
        </div>
      </div>
      {tags.length > 0 && (
        <div>
          <div className="mb-2 text-xs font-medium text-muted">{t("tags")}</div>
          <div className="flex flex-wrap gap-1.5">
            {tags.map((tg) => (
              <button key={tg} onClick={() => setFilters({ ...filters, tags: toggleIn(filters.tags, tg) })} className={cn("rounded-lg px-2.5 py-1 text-[13px] ring-1", filters.tags.includes(tg) ? "bg-accent/15 text-accent ring-accent/50" : "ring-border")}>{tg}</button>
            ))}
          </div>
        </div>
      )}
      <div className="flex items-center justify-between"><span className="text-[13px]">{t("onlyFavorites")}</span><Switch checked={filters.favorite} onChange={(v) => setFilters({ ...filters, favorite: v })} /></div>
      <div className="flex items-center justify-between"><span className="text-[13px]">{t("onlyDuplicates")}</span><Switch checked={filters.duplicates} onChange={(v) => setFilters({ ...filters, duplicates: v })} /></div>
      <div>
        <div className="mb-2 text-xs font-medium text-muted">{t("dateRange")}</div>
        <Select value={filters.dateField} onChange={(e) => setFilters({ ...filters, dateField: e.target.value as Filters["dateField"] })}>
          <option value="">—</option>
          <option value="created_at">{t("createdAt")}</option>
          <option value="updated_at">{t("updatedAt")}</option>
          <option value="sold_at">{t("soldAt")}</option>
        </Select>
        {filters.dateField && (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} aria-label={t("from")} />
            <Input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} aria-label={t("to")} />
          </div>
        )}
      </div>
    </div>
  );
}

function QuickAddButton() {
  const { setQuickImport, t } = useVault();
  return <Button variant="primary" onClick={() => setQuickImport(true)}><Plus className="h-4 w-4" />{t("quickAdd")}</Button>;
}

