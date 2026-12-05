"use client";
import * as React from "react";
import { Copy, Download, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { useVault } from "./vault-provider";
import { Button, Dialog, Input, Label, Select, Switch, Textarea } from "./ui";
import { ReauthDialog } from "./account-dialogs";
import { DEFAULT_FORMAT, PRESET_LABELS, formatItems, toCSV, toJSON, toTXT, toXLSX, type ExportRow, type FormatOptions } from "@/lib/formatter";
import type { AccountQuery, CopyPresetId } from "@/lib/types";
import { cn, copyText, saveFile, stamp } from "@/lib/utils";

/**
 * Smart Copy & Export. Passwords are excluded by default; including them in a file
 * export requires re-entering the master password.
 */
export function CopyExportDialog({ open, onClose, ids: givenIds, allQuery }: { open: boolean; onClose: () => void; ids: string[]; allQuery?: Omit<AccountQuery, "cursor"> | null }) {
  const [ids, setIds] = React.useState<string[]>(givenIds);
  const { svc, folders, settings, t } = useVault();
  const [opts, setOpts] = React.useState<FormatOptions>(DEFAULT_FORMAT);
  const [rows, setRows] = React.useState<ExportRow[] | null>(null);
  const [withPw, setWithPw] = React.useState(false); // passwords loaded into memory?
  const [busy, setBusy] = React.useState(false);
  const [reauth, setReauth] = React.useState<null | "copy" | "export">(null);
  const [format, setFormat] = React.useState<"txt" | "csv" | "json" | "xlsx">("txt");
  const verified = React.useRef(false);

  React.useEffect(() => {
    if (!open) {
      setRows(null);
      setWithPw(false);
      verified.current = false;
      return;
    }
    setOpts({ ...DEFAULT_FORMAT, preset: settings.copyPreset, template: settings.customTemplate, saleHeader: settings.saleHeader, startSeq: settings.defaultStartSeq, includePassword: false });
    if (!svc) return;
    (async () => {
      const resolved = allQuery ? await svc.allIds(allQuery) : givenIds;
      setIds(resolved);
      setRows(await svc.exportRows(resolved, false, folders));
    })().catch((e) => toast.error((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, svc]);

  const loadPasswords = async () => {
    if (!svc || withPw) return;
    setBusy(true);
    try {
      setRows(await svc.exportRows(ids, true, folders));
      setWithPw(true);
    } finally {
      setBusy(false);
    }
  };

  const set = <K extends keyof FormatOptions>(k: K, v: FormatOptions[K]) => setOpts((o) => ({ ...o, [k]: v }));
  const effective = { ...opts, includePassword: opts.includePassword && withPw };
  const previewRows = rows?.slice(0, 50) ?? [];
  const preview = rows ? formatItems(previewRows.map((r) => ({ seqNo: r.seqNo, loginId: r.loginId, password: r.password, title: r.title, price: r.price })), effective) : "";

  const doCopy = async () => {
    if (!rows || !svc) return;
    const text = formatItems(rows.map((r) => ({ seqNo: r.seqNo, loginId: r.loginId, password: r.password, title: r.title, price: r.price })), effective);
    if (await copyText(text, effective.includePassword ? settings.clipboardClearSeconds : 0)) {
      toast.success(effective.includePassword && settings.clipboardClearSeconds ? t("copiedClear", { s: settings.clipboardClearSeconds }) : t("copied"));
      await svc.repo.logActivity({ action: "copy", entityType: "account", entityId: null, count: rows.length, details: { preset: opts.preset, with_password: effective.includePassword } });
    }
  };

  const doExport = async () => {
    if (!rows || !svc) return;
    const inc = effective.includePassword;
    const name = `account-vault-${stamp()}`;
    let blob: Blob;
    if (format === "csv") blob = new Blob([toCSV(rows, inc)], { type: "text/csv;charset=utf-8" });
    else if (format === "json") blob = new Blob([toJSON(rows, inc)], { type: "application/json" });
    else if (format === "xlsx") blob = await toXLSX(rows, inc);
    else blob = new Blob([toTXT(rows, effective)], { type: "text/plain;charset=utf-8" });
    if (!(await saveFile(blob, `${name}.${format}`))) return;
    await svc.repo.logActivity({ action: "export", entityType: "account", entityId: null, count: rows.length, details: { format, with_password: inc } });
    toast.success(t("exported"));
  };

  const togglePassword = (v: boolean) => {
    set("includePassword", v);
    if (v) void loadPasswords();
  };

  return (
    <>
      <Dialog open={open} onClose={onClose} size="xl" title={`${t("copyExport")} · ${t("items", { n: ids.length })}`}>
        <div className="grid gap-5 md:grid-cols-[320px_1fr]">
          <div className="space-y-4">
            <div>
              <Label>{t("presets")}</Label>
              <div className="grid grid-cols-3 gap-1.5 md:grid-cols-2">
                {(Object.keys(PRESET_LABELS) as CopyPresetId[]).map((p) => (
                  <button key={p} onClick={() => set("preset", p)} className={cn("rounded-lg px-2 py-2 text-left text-xs ring-1 transition", opts.preset === p ? "bg-accent/10 ring-accent" : "ring-border hover:bg-elevated")}>
                    <span className="font-semibold">{p}.</span> {PRESET_LABELS[p][settings.language]}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-bg px-3 py-2.5 ring-1 ring-border">
              <span className="text-[13px]">{t("includePassword")}</span>
              <Switch checked={opts.includePassword} onChange={togglePassword} label={t("includePassword")} />
            </div>
            {(opts.preset === "C" || opts.preset === "E" || opts.preset === "F") && (
              <div className="grid grid-cols-2 gap-3">
                <div><Label>{t("startSeq")}</Label><Input inputMode="numeric" value={opts.startSeq} onChange={(e) => set("startSeq", parseInt(e.target.value.replace(/\D/g, ""), 10) || 0)} /></div>
                <div><Label>{t("padZeros")}</Label><Select value={opts.padWidth} onChange={(e) => set("padWidth", Number(e.target.value))}>{[0, 2, 3, 4].map((n) => <option key={n} value={n}>{n ? "0".repeat(n - 1) + "1" : "—"}</option>)}</Select></div>
                <label className="col-span-2 flex items-center gap-2 text-[13px]"><input type="checkbox" checked={opts.useOriginalSeq} onChange={(e) => set("useOriginalSeq", e.target.checked)} />{t("useOriginalSeq")}</label>
              </div>
            )}
            {opts.preset === "F" && (
              <div><Label>{t("template")}</Label><Input value={opts.template} onChange={(e) => set("template", e.target.value)} className="font-mono" /><p className="mt-1 text-[11px] text-muted">{t("templateHelp")}</p></div>
            )}
            {opts.preset === "E" && <div><Label>{t("headerText")} (E)</Label><Input value={opts.saleHeader} onChange={(e) => set("saleHeader", e.target.value)} /></div>}
            <div><Label>{t("headerText")}</Label><Input value={opts.header} onChange={(e) => set("header", e.target.value)} placeholder={t("status_ready")} /></div>
            <div><Label>{t("footerText")}</Label><Input value={opts.footer} onChange={(e) => set("footer", e.target.value)} /></div>
            <div>
              <Label>{t("separator")}</Label>
              <Select value={opts.itemSeparator} onChange={(e) => set("itemSeparator", e.target.value as FormatOptions["itemSeparator"])}>
                <option value="newline">{t("sepNewline")}</option>
                <option value="blank">{t("sepBlank")}</option>
                <option value="custom">{t("sepCustom")}</option>
              </Select>
              {opts.itemSeparator === "custom" && <Input className="mt-2 font-mono" value={opts.customSeparator} onChange={(e) => set("customSeparator", e.target.value)} placeholder="\n---\n" />}
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <Label className="mb-0">{t("preview")} {rows && rows.length > 50 && <span className="text-muted">(50 / {rows.length})</span>}</Label>
            <Textarea readOnly value={rows ? preview : t("loading")} className="h-72 resize-none font-mono text-[12.5px] md:h-[420px]" data-testid="copy-preview" />
            {effective.includePassword && <p className="flex items-center gap-1.5 text-[12px] text-warning"><ShieldAlert className="h-3.5 w-3.5" />{t("passwordWarning")}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" onClick={doCopy} loading={busy} disabled={!rows} data-testid="do-copy"><Copy className="h-4 w-4" />{t("copyToClipboard")}</Button>
              <div className="flex-1" />
              <Select value={format} onChange={(e) => setFormat(e.target.value as typeof format)} className="w-28">
                <option value="txt">TXT</option><option value="csv">CSV</option><option value="json">JSON</option><option value="xlsx">XLSX</option>
              </Select>
              <Button variant="secondary" disabled={!rows || busy} onClick={() => (effective.includePassword && !verified.current ? setReauth("export") : void doExport())}>
                <Download className="h-4 w-4" />{t("exportFile")}
              </Button>
            </div>
          </div>
        </div>
      </Dialog>
      <ReauthDialog open={reauth !== null} onClose={() => setReauth(null)} onSuccess={() => { verified.current = true; void doExport(); }} />
    </>
  );
}
