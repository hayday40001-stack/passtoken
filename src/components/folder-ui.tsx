"use client";
import * as React from "react";
import {
  Archive, Box, Clock, Folder as FolderIco, Gamepad2, Gem, Inbox, Shield, ShoppingBag, Star, Tag, Zap,
} from "lucide-react";
import { toast } from "sonner";
import { FOLDER_COLORS, FOLDER_ICONS, STATUSES, type AccountStatus, type Folder, type FolderColor, type FolderIcon } from "@/lib/types";
import { cn } from "@/lib/utils";
import { folderPath, descendantIds } from "@/lib/query";
import { Button, Dialog, Input, Label, Select } from "./ui";
import { useVault } from "./vault-provider";

export const ICONS: Record<FolderIcon, React.ComponentType<{ className?: string }>> = {
  folder: FolderIco, star: Star, tag: Tag, box: Box, archive: Archive, "shopping-bag": ShoppingBag, gamepad: Gamepad2, shield: Shield,
  zap: Zap, gem: Gem, clock: Clock, inbox: Inbox,
};
export const COLOR_CLASS: Record<FolderColor, string> = {
  blue: "text-blue-500", green: "text-green-500", amber: "text-amber-500", red: "text-red-500", violet: "text-violet-500",
  pink: "text-pink-500", cyan: "text-cyan-500", slate: "text-slate-400",
};
export const COLOR_BG: Record<FolderColor, string> = {
  blue: "bg-blue-500", green: "bg-green-500", amber: "bg-amber-500", red: "bg-red-500", violet: "bg-violet-500",
  pink: "bg-pink-500", cyan: "bg-cyan-500", slate: "bg-slate-400",
};

export function FolderGlyph({ folder, className }: { folder: Pick<Folder, "icon" | "color">; className?: string }) {
  const I = ICONS[folder.icon] ?? FolderIco;
  return <I className={cn("h-4 w-4 shrink-0", COLOR_CLASS[folder.color], className)} />;
}

export function folderLabel(folders: Folder[], id: string | null): string {
  return id ? folderPath(folders, id).map((f) => f.name).join(" / ") : "—";
}

/** Folder <option> list, indented by depth. */
export function FolderOptions({ folders, exclude }: { folders: Folder[]; exclude?: Set<string> }) {
  const byParent = new Map<string | null, Folder[]>();
  for (const f of folders) byParent.set(f.parentId, [...(byParent.get(f.parentId) ?? []), f]);
  const out: React.ReactNode[] = [];
  const walk = (pid: string | null, depth: number) => {
    for (const f of (byParent.get(pid) ?? []).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "th"))) {
      if (exclude?.has(f.id)) continue;
      out.push(<option key={f.id} value={f.id}>{`${"  ".repeat(depth)}${depth ? "└ " : ""}${f.name}`}</option>);
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return <>{out}</>;
}

export function FolderDialog({ open, onClose, folder, parentId }: { open: boolean; onClose: () => void; folder?: Folder | null; parentId?: string | null }) {
  const { repo, folders, t, bump } = useVault();
  const [name, setName] = React.useState("");
  const [color, setColor] = React.useState<FolderColor>("blue");
  const [icon, setIcon] = React.useState<FolderIcon>("folder");
  const [parent, setParent] = React.useState<string>("");
  const [defStatus, setDefStatus] = React.useState<string>("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setName(folder?.name ?? "");
    setColor(folder?.color ?? "blue");
    setIcon(folder?.icon ?? "folder");
    setParent(folder ? folder.parentId ?? "" : parentId ?? "");
    setDefStatus(folder?.defaultStatus ?? "");
  }, [open, folder, parentId]);

  const exclude = folder ? new Set(descendantIds(folders, folder.id)) : undefined;

  const save = async () => {
    if (!repo || !name.trim()) return;
    setBusy(true);
    try {
      if (folder) {
        await repo.updateFolder(folder.id, { name, color, icon, parentId: parent || null, defaultStatus: (defStatus || null) as AccountStatus | null });
        await repo.logActivity({ action: "folder_update", entityType: "folder", entityId: folder.id, count: 1, details: { name } });
      } else {
        const f = await repo.createFolder({ name, color, icon, parentId: parent || null, defaultStatus: (defStatus || null) as AccountStatus | null });
        await repo.logActivity({ action: "folder_create", entityType: "folder", entityId: f.id, count: 1, details: { name } });
      }
      bump();
      onClose();
    } catch (e) {
      toast.error((e as Error).message === "FOLDER_CYCLE" ? "Cannot move a folder into its own subfolder" : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={folder ? t("edit") : t("newFolder")}
      footer={<><Button variant="ghost" onClick={onClose}>{t("cancel")}</Button><Button variant="primary" onClick={save} loading={busy} disabled={!name.trim()}>{t("save")}</Button></>}
    >
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-4">
        <div>
          <Label>{t("folderName")}</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={120} />
        </div>
        <div>
          <Label>{t("parent")}</Label>
          <Select value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">{t("root")}</option>
            <FolderOptions folders={folders} exclude={exclude} />
          </Select>
        </div>
        <div>
          <Label>{t("color")}</Label>
          <div className="flex flex-wrap gap-2">
            {FOLDER_COLORS.map((c) => (
              <button type="button" key={c} onClick={() => setColor(c)} aria-label={c} className={cn("h-7 w-7 rounded-full ring-offset-2 ring-offset-surface transition", COLOR_BG[c], color === c && "ring-2 ring-fg")} />
            ))}
          </div>
        </div>
        <div>
          <Label>{t("icon")}</Label>
          <div className="grid grid-cols-6 gap-1.5">
            {FOLDER_ICONS.map((i) => {
              const I = ICONS[i];
              return (
                <button type="button" key={i} onClick={() => setIcon(i)} aria-label={i} className={cn("flex h-9 items-center justify-center rounded-lg ring-1 ring-border transition hover:bg-elevated", icon === i && "bg-accent/15 ring-accent")}>
                  <I className={cn("h-4 w-4", COLOR_CLASS[color])} />
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <Label>{t("status")} (default)</Label>
          <Select value={defStatus} onChange={(e) => setDefStatus(e.target.value)}>
            <option value="">—</option>
            {STATUSES.map((s) => <option key={s} value={s}>{t(`status_${s}`)}</option>)}
          </Select>
        </div>
      </form>
    </Dialog>
  );
}

// ---------- drag & drop helpers ----------
export const DND_ACCOUNTS = "application/x-av-accounts";
export const DND_FOLDER = "application/x-av-folder";

export function useFolderDrop(targetId: string | null) {
  const { svc, repo, folders, t, bump } = useVault();
  const [over, setOver] = React.useState(false);
  return {
    over,
    props: {
      onDragOver: (e: React.DragEvent) => {
        if (e.dataTransfer.types.includes(DND_ACCOUNTS) || e.dataTransfer.types.includes(DND_FOLDER)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setOver(true);
        }
      },
      onDragLeave: () => setOver(false),
      onDrop: async (e: React.DragEvent) => {
        e.preventDefault();
        setOver(false);
        const acc = e.dataTransfer.getData(DND_ACCOUNTS);
        const fol = e.dataTransfer.getData(DND_FOLDER);
        try {
          if (acc && svc) {
            const ids = JSON.parse(acc) as string[];
            await svc.move(ids, targetId, folders.find((f) => f.id === targetId)?.name);
            toast.success(`${t("move")} ${ids.length} → ${folderLabel(folders, targetId)}`);
            bump();
          } else if (fol && repo && fol !== targetId) {
            await repo.updateFolder(fol, { parentId: targetId });
            bump();
          }
        } catch (err) {
          toast.error((err as Error).message === "FOLDER_CYCLE" ? "Cannot move a folder into its own subfolder" : (err as Error).message);
        }
      },
    },
  };
}
