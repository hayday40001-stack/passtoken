"use client";
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronRight, CopyPlus, FolderInput, FolderPlus, MoreHorizontal, Pencil, Pin, Star, Trash2, X, Home } from "lucide-react";
import { toast } from "sonner";
import { useVault } from "@/components/vault-provider";
import { Button, Checkbox, Dialog, EmptyState, Menu, Select } from "@/components/ui";
import { DND_FOLDER, FolderDialog, FolderGlyph, FolderOptions, useFolderDrop } from "@/components/folder-ui";
import { ConfirmDialog } from "@/components/account-dialogs";
import { AccountsView } from "@/components/accounts-view";
import type { Folder } from "@/lib/types";
import { descendantIds, folderPath, sortFolders, type FolderSort } from "@/lib/query";
import { cn, formatDate } from "@/lib/utils";

function FolderCard({ f, selected, onSelect, onEdit, onDelete, onMove, count }: { f: Folder; selected: boolean; onSelect: (v: boolean) => void; onEdit: () => void; onDelete: () => void; onMove: () => void; count: number }) {
  const { t, repo, svc, folders, bump, settings } = useVault();
  const drop = useFolderDrop(f.id);
  const subs = folders.filter((x) => x.parentId === f.id).length;
  return (
    <div {...drop.props} draggable onDragStart={(e) => e.dataTransfer.setData(DND_FOLDER, f.id)}
      className={cn("group relative rounded-xl bg-surface p-3.5 ring-1 ring-border transition hover:ring-accent/40", selected && "ring-2 ring-accent", drop.over && "bg-accent/10 ring-accent")}>
      <div className="flex items-start gap-2">
        <Checkbox checked={selected} onChange={onSelect} label="select folder" />
        <Link href={`/vault?folder=${f.id}`} className="min-w-0 flex-1" onClick={() => repo?.updateFolder(f.id, { lastAccessedAt: new Date().toISOString() }).catch(() => {})}>
          <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-lg bg-bg ring-1 ring-border"><FolderGlyph folder={f} className="h-5 w-5" /></div>
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[14px] font-medium">{f.name}</span>
            {f.pinned && <Pin className="h-3 w-3 shrink-0 text-muted" />}
            {f.favorite && <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />}
          </div>
          <div className="mt-0.5 text-[12px] text-muted tabular">{t("items", { n: count })}{subs ? ` · ${subs} ${t("folders")}` : ""} · {formatDate(f.updatedAt, settings.language)}</div>
        </Link>
        <Menu trigger={<button className="rounded p-1 text-muted hover:bg-border/50" aria-label={t("more")}><MoreHorizontal className="h-4 w-4" /></button>} items={[
          { label: t("edit"), icon: Pencil, onSelect: onEdit },
          { label: f.pinned ? t("unpin") : t("pin"), icon: Pin, onSelect: async () => { await repo?.updateFolder(f.id, { pinned: !f.pinned }); bump(); } },
          { label: f.favorite ? t("removeFavorite") : t("addFavorite"), icon: Star, onSelect: async () => { await repo?.updateFolder(f.id, { favorite: !f.favorite }); bump(); } },
          { label: t("move"), icon: FolderInput, onSelect: onMove },
          { label: t("duplicate"), icon: CopyPlus, onSelect: async () => { try { await svc?.duplicateFolder(f, folders); bump(); toast.success(t("saved")); } catch (e) { toast.error((e as Error).message); } } },
          { separator: true, label: "" },
          { label: t("delete"), icon: Trash2, danger: true, onSelect: onDelete },
        ]} />
      </div>
    </div>
  );
}

export function FoldersView() {
  const { folders, folderCounts, t, svc, repo, bump } = useVault();
  const [sort, setSort] = React.useState<FolderSort>("name");
  const [parent, setParent] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [dialog, setDialog] = React.useState<{ open: boolean; folder?: Folder | null; parentId?: string | null }>({ open: false });
  const [del, setDel] = React.useState<string[] | null>(null);
  const [moveIds, setMoveIds] = React.useState<string[] | null>(null);
  const [moveTarget, setMoveTarget] = React.useState("");

  const totals = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const f of folders) m.set(f.id, descendantIds(folders, f.id).reduce((s, id) => s + (folderCounts.get(id) ?? 0), 0));
    return m;
  }, [folders, folderCounts]);
  const list = sortFolders(folders.filter((f) => f.parentId === parent), sort, totals);
  const path = folderPath(folders, parent);

  return (
    <div className="mx-auto w-full max-w-[1400px] px-3 py-4 md:px-6 md:py-6">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{t("folders")}</h1>
          <nav className="mt-1 flex flex-wrap items-center gap-1 text-[13px] text-muted" aria-label="breadcrumb">
            <button onClick={() => setParent(null)} className="flex items-center gap-1 hover:text-fg"><Home className="h-3.5 w-3.5" />{t("root")}</button>
            {path.map((p) => <React.Fragment key={p.id}><ChevronRight className="h-3 w-3" /><button onClick={() => setParent(p.id)} className="hover:text-fg">{p.name}</button></React.Fragment>)}
          </nav>
        </div>
        <Select value={sort} onChange={(e) => setSort(e.target.value as FolderSort)} className="w-36" aria-label={t("sort")}>
          <option value="name">{t("sortName")}</option><option value="created">{t("sortCreated")}</option><option value="updated">{t("sortUpdated")}</option><option value="count">{t("sortCount")}</option>
        </Select>
        <Button variant="primary" onClick={() => setDialog({ open: true, parentId: parent })}><FolderPlus className="h-4 w-4" />{t("newFolder")}</Button>
      </div>

      {selected.size > 0 && (
        <div className="mb-3 flex items-center gap-2 rounded-xl bg-elevated p-1.5 shadow-pop">
          <span className="px-2 text-[13px] font-medium">{t("selected", { n: selected.size })}</span>
          <Button size="sm" variant="ghost" onClick={() => setMoveIds([...selected])}><FolderInput className="h-4 w-4" />{t("move")}</Button>
          <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDel([...selected])}><Trash2 className="h-4 w-4" />{t("delete")}</Button>
          <button className="ml-auto rounded p-1.5 text-muted" onClick={() => setSelected(new Set())} aria-label={t("clearSelection")}><X className="h-4 w-4" /></button>
        </div>
      )}

      {list.length === 0 ? <EmptyState icon={FolderPlus} title={t("noFolders")} action={<Button variant="primary" onClick={() => setDialog({ open: true, parentId: parent })}>{t("newFolder")}</Button>} /> : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {list.map((f) => (
            <div key={f.id} onDoubleClick={() => setParent(f.id)}>
              <FolderCard f={f} count={totals.get(f.id) ?? 0} selected={selected.has(f.id)}
                onSelect={(v) => setSelected((s) => { const n = new Set(s); if (v) n.add(f.id); else n.delete(f.id); return n; })}
                onEdit={() => setDialog({ open: true, folder: f })} onDelete={() => setDel([f.id])} onMove={() => setMoveIds([f.id])} />
              {folders.some((x) => x.parentId === f.id) && <button className="mt-1 w-full text-left text-[11px] text-accent" onClick={() => setParent(f.id)}>{t("folders")} →</button>}
            </div>
          ))}
        </div>
      )}

      <FolderDialog open={dialog.open} folder={dialog.folder} parentId={dialog.parentId} onClose={() => setDialog({ open: false })} />
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} title={t("delete")} description={t("deleteFolderConfirm", { n: del?.length ?? 0 })} confirmLabel={t("delete")} danger
        onConfirm={async () => { await svc?.deleteFolders(del ?? [], folders); setSelected(new Set()); bump(); toast.success(t("deleted")); }} />
      <Dialog open={!!moveIds} onClose={() => setMoveIds(null)} size="sm" title={t("moveTo")}
        footer={<><Button variant="ghost" onClick={() => setMoveIds(null)}>{t("cancel")}</Button><Button variant="primary" onClick={async () => {
          try {
            for (const id of moveIds ?? []) await repo?.updateFolder(id, { parentId: moveTarget || null });
            setSelected(new Set());
            setMoveIds(null);
            bump();
          } catch (e) {
            toast.error((e as Error).message === "FOLDER_CYCLE" ? "Cannot move a folder into its own subfolder" : (e as Error).message);
          }
        }}>{t("move")}</Button></>}>
        <Select value={moveTarget} onChange={(e) => setMoveTarget(e.target.value)}>
          <option value="">{t("root")}</option>
          <FolderOptions folders={folders} exclude={new Set((moveIds ?? []).flatMap((id) => descendantIds(folders, id)))} />
        </Select>
      </Dialog>
    </div>
  );
}

export function VaultView() {
  const params = useSearchParams();
  const folderId = params.get("folder");
  const { folders, t } = useVault();
  const folder = folders.find((f) => f.id === folderId) ?? null;
  const path = folderPath(folders, folderId);
  const subs = folders.filter((f) => f.parentId === folderId && folderId);
  return (
    <>
      {folderId && (
        <div className="mx-auto w-full max-w-[1400px] px-3 pt-4 md:px-6">
          <nav className="flex flex-wrap items-center gap-1 text-[12px] text-muted" aria-label="breadcrumb">
            <Link href="/folders" className="hover:text-fg">{t("folders")}</Link>
            {path.map((p) => <React.Fragment key={p.id}><ChevronRight className="h-3 w-3" /><Link href={`/vault?folder=${p.id}`} className="hover:text-fg">{p.name}</Link></React.Fragment>)}
          </nav>
          {subs.length > 0 && (
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
              {subs.map((s) => <Link key={s.id} href={`/vault?folder=${s.id}`} className="flex shrink-0 items-center gap-2 rounded-lg bg-surface px-3 py-2 text-[13px] ring-1 ring-border hover:ring-accent/40"><FolderGlyph folder={s} />{s.name}</Link>)}
            </div>
          )}
        </div>
      )}
      <AccountsView key={folderId ?? "all"} scope={folderId ? "folder" : "all"} folderId={folderId} title={folder?.name ?? t("vault")} />
    </>
  );
}

export function TrashView() {
  const { t } = useVault();
  return <AccountsView scope="trash" title={t("trash")} subtitle={t("trashHint")} />;
}
