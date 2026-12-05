"use client";
import * as React from "react";
import { Command } from "cmdk";
import { useRouter } from "next/navigation";
import { Activity, FolderTree, LayoutDashboard, Layers, Lock, Moon, Plus, Search, Settings, Sun, Trash2, Upload } from "lucide-react";
import { useVault } from "./vault-provider";
import { FolderGlyph, folderLabel } from "./folder-ui";
import type { AccountMeta } from "@/lib/types";
import { copyText } from "@/lib/utils";
import { toast } from "sonner";

export function CommandPalette() {
  const { command, setCommand, t, folders, repo, svc, setQuickImport, lock, settings, updateSettings, phase } = useVault();
  const router = useRouter();
  const [q, setQ] = React.useState("");
  const [hits, setHits] = React.useState<AccountMeta[]>([]);

  React.useEffect(() => {
    if (!command) setQ("");
  }, [command]);
  React.useEffect(() => {
    if (!repo || q.trim().length < 2) return setHits([]);
    const h = setTimeout(() => {
      repo.queryAccounts({ scope: "all", search: q.trim(), sort: "updated_at", dir: "desc", limit: 8 }).then((p) => setHits(p.rows)).catch(() => {});
    }, 150);
    return () => clearTimeout(h);
  }, [q, repo]);

  if (phase !== "unlocked" || !command) return null;
  const go = (href: string) => { setCommand(false); router.push(href); };
  const item = "flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2.5 text-[13px] aria-selected:bg-accent/15 aria-selected:text-fg text-muted";

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/50 p-3 pt-[10vh] backdrop-blur-[2px]" onClick={() => setCommand(false)}>
      <Command className="w-full max-w-xl overflow-hidden rounded-2xl bg-surface shadow-pop" onClick={(e) => e.stopPropagation()} loop shouldFilter={true}
        onKeyDown={(e) => e.key === "Escape" && setCommand(false)}>
        <div className="flex items-center gap-2 border-b border-border px-4">
          <Search className="h-4 w-4 text-muted" />
          <Command.Input autoFocus value={q} onValueChange={setQ} placeholder={t("commandPlaceholder")} className="h-12 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted/70" />
        </div>
        <Command.List className="scrollbar-thin max-h-[60vh] overflow-y-auto p-2">
          <Command.Empty className="py-8 text-center text-sm text-muted">{t("emptySearch")}</Command.Empty>
          {hits.length > 0 && (
            <Command.Group heading={t("results")} className="mb-1 text-[11px] text-muted [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5">
              {hits.map((a) => (
                <Command.Item key={a.id} value={`acc ${a.loginId} ${a.title} ${q}`} className={item}
                  onSelect={async () => {
                    if (!svc) return;
                    const pw = await svc.reveal(a.id);
                    await copyText(`${a.loginId} ${pw}`, settings.clipboardClearSeconds);
                    toast.success(t("copied"));
                    setCommand(false);
                  }}>
                  <span className="font-mono text-fg">{a.loginId}</span>
                  <span className="truncate">{a.title || folderLabel(folders, a.folderId)}</span>
                  <span className="ml-auto text-[11px]">{t("copyBoth")}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}
          <Command.Group heading={t("commands")} className="text-[11px] text-muted [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5">
            <Command.Item className={item} onSelect={() => { setCommand(false); setQuickImport(true); }}><Plus className="h-4 w-4" />{t("quickAdd")}<span className="ml-auto text-[11px]">N</span></Command.Item>
            <Command.Item className={item} onSelect={() => { setCommand(false); lock(); }}><Lock className="h-4 w-4" />{t("lockVault")}</Command.Item>
            <Command.Item className={item} onSelect={() => updateSettings({ theme: settings.theme === "dark" ? "light" : "dark" })}>
              {settings.theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}{t("theme")}
            </Command.Item>
          </Command.Group>
          <Command.Group heading={t("goTo")} className="text-[11px] text-muted [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5">
            {([["/dashboard", LayoutDashboard, "dashboard"], ["/vault", Layers, "vault"], ["/import", Upload, "import"], ["/folders", FolderTree, "folders"], ["/activity", Activity, "activity"], ["/trash", Trash2, "trash"], ["/settings", Settings, "settings"]] as const).map(([h, I, k]) => (
              <Command.Item key={h} className={item} onSelect={() => go(h)}><I className="h-4 w-4" />{t(k)}</Command.Item>
            ))}
            {folders.map((f) => (
              <Command.Item key={f.id} value={`folder ${folderLabel(folders, f.id)}`} className={item} onSelect={() => go(`/vault?folder=${f.id}`)}>
                <FolderGlyph folder={f} />{folderLabel(folders, f.id)}
              </Command.Item>
            ))}
          </Command.Group>
        </Command.List>
      </Command>
    </div>
  );
}
