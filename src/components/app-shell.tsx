"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity, ChevronRight, ChevronsLeft, ChevronsRight, FolderPlus, FolderTree, LayoutDashboard, Layers, Lock, MoreHorizontal,
  Pencil, Pin, Plus, Search, Settings, Star, Trash2, Upload, Vault,
} from "lucide-react";
import { isArtifact, useVault } from "./vault-provider";
import { Kbd, Menu } from "./ui";
import { DND_FOLDER, FolderDialog, FolderGlyph, useFolderDrop } from "./folder-ui";
import type { Folder } from "@/lib/types";
import { cn, isMac } from "@/lib/utils";
import { descendantIds } from "@/lib/query";
import { CommandPalette } from "./command-palette";
import { QuickImportDialog } from "./import-flow";

const NAV = [
  { href: "/dashboard", icon: LayoutDashboard, key: "dashboard" },
  { href: "/vault", icon: Layers, key: "vault" },
  { href: "/import", icon: Upload, key: "import" },
  { href: "/folders", icon: FolderTree, key: "folders" },
  { href: "/activity", icon: Activity, key: "activity" },
  { href: "/trash", icon: Trash2, key: "trash" },
  { href: "/settings", icon: Settings, key: "settings" },
] as const;

function FolderNode({ folder, depth, collapsed, onEdit, onNewSub }: { folder: Folder; depth: number; collapsed: boolean; onEdit: (f: Folder) => void; onNewSub: (id: string) => void }) {
  const { folders, folderCounts, t, repo, bump } = useVault();
  const params = useSearchParams();
  const pathname = usePathname();
  const active = pathname === "/vault" && params.get("folder") === folder.id;
  const children = folders.filter((f) => f.parentId === folder.id).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "th"));
  const [open, setOpen] = React.useState(true);
  const { over, props } = useFolderDrop(folder.id);
  const total = React.useMemo(() => descendantIds(folders, folder.id).reduce((s, id) => s + (folderCounts.get(id) ?? 0), 0), [folders, folderCounts, folder.id]);

  return (
    <div>
      <div
        {...props}
        draggable
        onDragStart={(e) => e.dataTransfer.setData(DND_FOLDER, folder.id)}
        className={cn(
          "group flex h-8 items-center gap-1.5 rounded-lg pr-1 text-[13px] transition-colors",
          active ? "bg-accent/10 text-fg" : "text-muted hover:bg-elevated hover:text-fg",
          over && "bg-accent/20 ring-1 ring-accent",
        )}
        style={{ paddingLeft: collapsed ? 8 : 6 + depth * 14 }}
        title={collapsed ? folder.name : undefined}
      >
        {!collapsed && (
          <button onClick={() => setOpen(!open)} className={cn("flex h-4 w-4 items-center justify-center", !children.length && "invisible")} aria-label="toggle">
            <ChevronRight className={cn("h-3 w-3 transition-transform", open && "rotate-90")} />
          </button>
        )}
        <Link href={`/vault?folder=${folder.id}`} className="flex min-w-0 flex-1 items-center gap-2" onClick={() => repo?.updateFolder(folder.id, { lastAccessedAt: new Date().toISOString() }).catch(() => {})}>
          <FolderGlyph folder={folder} />
          {!collapsed && <span className="truncate">{folder.name}</span>}
        </Link>
        {!collapsed && (
          <>
            {folder.pinned && <Pin className="h-3 w-3 shrink-0 opacity-60" />}
            <span className="tabular shrink-0 text-[11px] text-muted group-hover:hidden">{total || ""}</span>
            <Menu
              className="hidden group-hover:inline-flex"
              trigger={<button className="rounded p-0.5 hover:bg-border/60" aria-label="folder menu"><MoreHorizontal className="h-3.5 w-3.5" /></button>}
              items={[
                { label: t("edit"), icon: Pencil, onSelect: () => onEdit(folder) },
                { label: t("newSubfolder"), icon: FolderPlus, onSelect: () => onNewSub(folder.id) },
                { label: folder.pinned ? t("unpin") : t("pin"), icon: Pin, onSelect: async () => { await repo?.updateFolder(folder.id, { pinned: !folder.pinned }); bump(); } },
                { label: folder.favorite ? t("removeFavorite") : t("addFavorite"), icon: Star, onSelect: async () => { await repo?.updateFolder(folder.id, { favorite: !folder.favorite }); bump(); } },
              ]}
            />
          </>
        )}
      </div>
      {!collapsed && open && children.map((c) => <FolderNode key={c.id} folder={c} depth={depth + 1} collapsed={collapsed} onEdit={onEdit} onNewSub={onNewSub} />)}
    </div>
  );
}

function Sidebar({ collapsed, setCollapsed }: { collapsed: boolean; setCollapsed: (v: boolean) => void }) {
  const { t, folders, mode, lock, setQuickImport, setCommand } = useVault();
  const pathname = usePathname();
  const [dialog, setDialog] = React.useState<{ open: boolean; folder?: Folder | null; parentId?: string | null }>({ open: false });
  const roots = folders.filter((f) => !f.parentId).sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "th"));
  const favs = folders.filter((f) => f.favorite);
  const rootDrop = useFolderDrop(null);

  return (
    <aside className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-surface/60 backdrop-blur transition-[width] duration-200 md:flex", collapsed ? "w-[60px]" : "w-[248px]")}>
      <div className="flex h-14 items-center gap-2.5 px-3.5">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-b from-accent to-accent/70 shadow-glow">
          <Vault className="h-4 w-4 text-white" />
        </div>
        {!collapsed && <span className="truncate text-[13px] font-semibold tracking-[0.12em]">ACCOUNT VAULT</span>}
      </div>

      <div className="px-2.5">
        <button onClick={() => setCommand(true)} className={cn("focus-ring flex h-8 w-full items-center gap-2 rounded-lg bg-bg px-2.5 text-[13px] text-muted ring-1 ring-border hover:text-fg", collapsed && "justify-center px-0")}>
          <Search className="h-3.5 w-3.5" />
          {!collapsed && <><span className="flex-1 text-left">{t("search")}</span><Kbd>{isMac() ? "⌘" : "Ctrl"} K</Kbd></>}
        </button>
        <button onClick={() => setQuickImport(true)} className={cn("focus-ring mt-2 flex h-8 w-full items-center justify-center gap-2 rounded-lg bg-accent text-[13px] font-medium text-white shadow-sm transition hover:bg-accent/90 active:scale-[0.98]")}>
          <Plus className="h-4 w-4" />
          {!collapsed && t("quickAdd")}
        </button>
      </div>

      <nav className="mt-3 space-y-0.5 px-2.5">
        {NAV.map((n) => {
          const active = pathname === n.href;
          return (
            <Link key={n.href} href={n.href} title={collapsed ? t(n.key) : undefined} className={cn("relative flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors", active ? "bg-elevated text-fg" : "text-muted hover:bg-elevated hover:text-fg", collapsed && "justify-center px-0")}>
              {active && <motion.span layoutId="nav-active" className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-accent" />}
              <n.icon className="h-4 w-4 shrink-0" />
              {!collapsed && t(n.key)}
            </Link>
          );
        })}
      </nav>

      <div className="scrollbar-thin mt-4 min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
        {favs.length > 0 && !collapsed && (
          <div className="mb-3">
            <div className="mb-1 px-2 text-[11px] font-medium uppercase tracking-wider text-muted/70">{t("favorites")}</div>
            {favs.map((f) => (
              <Link key={f.id} href={`/vault?folder=${f.id}`} className="flex h-8 items-center gap-2 rounded-lg px-2 text-[13px] text-muted hover:bg-elevated hover:text-fg">
                <FolderGlyph folder={f} /><span className="truncate">{f.name}</span>
              </Link>
            ))}
          </div>
        )}
        <div {...rootDrop.props} className={cn("mb-1 flex items-center justify-between rounded px-2", rootDrop.over && "bg-accent/20")}>
          {!collapsed && <span className="text-[11px] font-medium uppercase tracking-wider text-muted/70">{t("folders")}</span>}
          <button onClick={() => setDialog({ open: true, parentId: null })} className="rounded p-1 text-muted hover:bg-elevated hover:text-fg" aria-label={t("newFolder")} title={t("newFolder")}>
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
        </div>
        {roots.map((f) => <FolderNode key={f.id} folder={f} depth={0} collapsed={collapsed} onEdit={(fo) => setDialog({ open: true, folder: fo })} onNewSub={(id) => setDialog({ open: true, parentId: id })} />)}
      </div>

      <div className="border-t border-border p-2.5">
        {mode === "local" && !isArtifact && !collapsed && <div className="mb-2 rounded-md bg-warning/10 px-2 py-1 text-center text-[10px] font-semibold tracking-wider text-warning">{t("devModeShort")}</div>}
        <div className={cn("flex gap-1", collapsed && "flex-col")}>
          <button onClick={() => lock()} className="flex h-8 flex-1 items-center justify-center gap-2 rounded-lg text-[13px] text-muted hover:bg-elevated hover:text-fg" title={t("lockVault")}>
            <Lock className="h-4 w-4" />{!collapsed && t("lock")}
          </button>
          <button onClick={() => setCollapsed(!collapsed)} className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-elevated hover:text-fg" title={collapsed ? t("expand") : t("collapse")} aria-label={collapsed ? t("expand") : t("collapse")}>
            {collapsed ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
          </button>
        </div>
      </div>
      <FolderDialog open={dialog.open} folder={dialog.folder} parentId={dialog.parentId} onClose={() => setDialog({ open: false })} />
    </aside>
  );
}

function MobileNav() {
  const { t, setQuickImport } = useVault();
  const pathname = usePathname();
  const items = [NAV[0], NAV[1], null, NAV[3], NAV[6]] as const;
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/85 backdrop-blur-xl md:hidden">
      <div className="mx-auto grid h-[60px] max-w-md grid-cols-5 items-center px-2">
        {items.map((n, i) =>
          n === null ? (
            <div key="fab" className="flex justify-center">
              <button onClick={() => setQuickImport(true)} aria-label={t("quickAdd")} className="-mt-6 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-white shadow-glow transition active:scale-95">
                <Plus className="h-6 w-6" strokeWidth={2.5} />
              </button>
            </div>
          ) : (
            <Link key={i} href={n.href} className={cn("flex flex-col items-center gap-0.5 py-1 text-[10px] font-medium", pathname === n.href ? "text-accent" : "text-muted")}>
              <n.icon className="h-5 w-5" />
              {t(n.key)}
            </Link>
          ),
        )}
      </div>
      <div className="pb-safe" />
    </nav>
  );
}

function MobileTopBar() {
  const { t, lock, setCommand, mode } = useVault();
  return (
    <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-border bg-bg/85 px-3 pt-safe backdrop-blur-xl md:hidden" style={{ height: "calc(3rem + env(safe-area-inset-top))" }}>
      <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-b from-accent to-accent/70"><Vault className="h-4 w-4 text-white" /></div>
      <span className="text-[12px] font-semibold tracking-[0.14em]">ACCOUNT VAULT</span>
      {mode === "local" && !isArtifact && <span className="rounded bg-warning/15 px-1.5 py-0.5 text-[9px] font-bold text-warning">DEV</span>}
      <div className="flex-1" />
      <button onClick={() => setCommand(true)} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted active:bg-elevated" aria-label={t("search")}><Search className="h-5 w-5" /></button>
      <Link href="/trash" className="flex h-9 w-9 items-center justify-center rounded-lg text-muted active:bg-elevated" aria-label={t("trash")}><Trash2 className="h-5 w-5" /></Link>
      <button onClick={() => lock()} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted active:bg-elevated" aria-label={t("lock")}><Lock className="h-5 w-5" /></button>
    </header>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { setCommand, setQuickImport, lock, mode, t } = useVault();
  const router = useRouter();
  const [collapsed, setCollapsed] = React.useState(false);
  const [online, setOnline] = React.useState(true);

  React.useEffect(() => {
    try {
      setCollapsed(localStorage.getItem("av-sidebar") === "1");
    } catch {}
    const on = () => setOnline(navigator.onLine);
    on();
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, []);

  // Global keyboard shortcuts
  React.useEffect(() => {
    let g = false;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable;
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); setCommand(true); return; }
      if (mod && e.shiftKey && e.key.toLowerCase() === "l") { e.preventDefault(); lock(); return; }
      if (mod && e.key.toLowerCase() === "i") { e.preventDefault(); setQuickImport(true); return; }
      if (typing || mod) return;
      if (e.key === "n") { e.preventDefault(); setQuickImport(true); }
      if (g) {
        const map: Record<string, string> = { d: "/dashboard", v: "/vault", f: "/folders", t: "/trash", s: "/settings", a: "/activity", i: "/import" };
        if (map[e.key]) router.push(map[e.key]);
        g = false;
      } else if (e.key === "g") {
        g = true;
        setTimeout(() => (g = false), 800);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setCommand, setQuickImport, lock, router]);

  return (
    <div className="flex min-h-dvh">
      <Sidebar collapsed={collapsed} setCollapsed={(v) => { setCollapsed(v); try { localStorage.setItem("av-sidebar", v ? "1" : "0"); } catch {} }} />
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileTopBar />
        {mode === "local" && !isArtifact && <div className="hidden border-b border-warning/20 bg-warning/[0.06] px-6 py-1.5 text-center text-[11px] text-warning md:block">{t("devMode")}</div>}
        <AnimatePresence>
          {!online && (
            <motion.div initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }} className="overflow-hidden bg-danger/10 text-center text-xs text-danger">
              <div className="py-1.5">{t("offline")}</div>
            </motion.div>
          )}
        </AnimatePresence>
        <main className="min-w-0 flex-1 pb-[calc(76px+env(safe-area-inset-bottom))] md:pb-0">{children}</main>
      </div>
      <MobileNav />
      <CommandPalette />
      <QuickImportDialog />
    </div>
  );
}
