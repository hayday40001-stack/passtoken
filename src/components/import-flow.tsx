"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AlertTriangle, CheckCircle2, ClipboardPaste, Copy as CopyIco, FileUp, HelpCircle, Loader2, Sparkles, Trash, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import { useVault } from "./vault-provider";
import { Badge, Button, Dialog, Label, Progress, Select, TagInput, Textarea } from "./ui";
import { FolderOptions, folderLabel } from "./folder-ui";
import { parseImport, summarize, validateRow, type ParsedRow } from "@/lib/parser";
import { allowedActions, type DupAction, type DupInfo } from "@/lib/duplicates";
import { AlreadyImportedError, type ImportResult, type PreparedImport } from "@/lib/vault-service";
import { STATUSES, type AccountStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

type Filter = "all" | "ambiguous" | "invalid" | "dups";
const SAMPLE = `4782,68762186912,example_password_01
73057845855,example_password_02
121 68762186912 example_password_01
ID : 11-41680370
Pass : example_password_04`;

export function ImportFlow({ onClose, compact = false }: { onClose?: () => void; compact?: boolean }) {
  const { svc, folders, settings, updateSettings, t, bump, repo } = useVault();
  const router = useRouter();
  const [step, setStep] = React.useState<"input" | "preview" | "saving" | "done">("input");
  const [text, setText] = React.useState("");
  const [rows, setRows] = React.useState<ParsedRow[]>([]);
  const [prep, setPrep] = React.useState<PreparedImport | null>(null);
  const [preparing, setPreparing] = React.useState(false);
  const [actions, setActions] = React.useState<Map<string, DupAction>>(new Map());
  const [confirmOverwrite, setConfirmOverwrite] = React.useState(false);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [progress, setProgress] = React.useState(0);
  const [result, setResult] = React.useState<ImportResult | null>(null);
  const [source, setSource] = React.useState<"paste" | "file">("paste");
  const [allTags, setAllTags] = React.useState<string[]>([]);
  const sessionKey = React.useRef<string>(crypto.randomUUID());
  const savingRef = React.useRef(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const initialFolder = settings.lastUsedFolderId && folders.some((f) => f.id === settings.lastUsedFolderId)
    ? settings.lastUsedFolderId
    : settings.defaultFolderId && folders.some((f) => f.id === settings.defaultFolderId) ? settings.defaultFolderId : folders.find((f) => f.systemKey === "new_stock")?.id ?? "";
  const [folderId, setFolderId] = React.useState<string>(initialFolder);
  const folder = folders.find((f) => f.id === folderId);
  const [status, setStatus] = React.useState<AccountStatus>(folder?.defaultStatus ?? "new_stock");
  const [tags, setTags] = React.useState<string[]>([]);

  React.useEffect(() => {
    if (!folderId && initialFolder) setFolderId(initialFolder);
  }, [initialFolder, folderId]);
  React.useEffect(() => {
    repo?.listTags().then(setAllTags).catch(() => {});
  }, [repo]);

  // Re-run duplicate detection whenever rows or target folder change (debounced)
  React.useEffect(() => {
    if (step !== "preview" || !svc) return;
    setPreparing(true);
    const h = setTimeout(async () => {
      try {
        const p = await svc.prepareImport(rows, folderId || null);
        p.idempotencyKey = sessionKey.current;
        setPrep(p);
      } finally {
        setPreparing(false);
      }
    }, 250);
    return () => clearTimeout(h);
  }, [rows, folderId, step, svc]);

  const analyze = (input = text) => {
    if (!input.trim()) return;
    const r = parseImport(input);
    setRows(r.rows);
    setActions(new Map());
    setConfirmOverwrite(false);
    sessionKey.current = crypto.randomUUID();
    setFilter(r.stats.ambiguous ? "ambiguous" : "all");
    setStep("preview");
  };

  const pasteClipboard = async () => {
    try {
      const v = await navigator.clipboard.readText(); // permission requested only on this click
      setText(v);
      setSource("paste");
      if (v.trim()) analyze(v);
    } catch {
      toast.error(t("clipboardDenied"));
    }
  };

  const onFile = async (f: File) => {
    if (f.size > 20 * 1024 * 1024) return toast.error("File too large (max 20 MB)");
    const content = await f.text();
    setText(content);
    setSource("file");
    analyze(content);
  };

  const stats = React.useMemo(() => summarize(rows), [rows]);
  const dups = React.useMemo(() => prep?.dups ?? new Map<string, DupInfo>(), [prep]);
  const visible = React.useMemo(() => rows.filter((r) => filter === "all" || (filter === "dups" ? dups.has(r.key) : r.state === filter)), [rows, filter, dups]);
  const updateCount = [...actions].filter(([k, a]) => a === "update_existing" && dups.get(k)?.kind === "id_conflict").length;
  const toSave = prep ? prep.rows.filter((r) => !dups.has(r.key) || ["keep_both"].includes(actions.get(r.key) ?? "skip")).length : 0;

  const editRow = React.useCallback((key: string, patch: Partial<ParsedRow>) => {
    setRows((rs) => rs.map((r) => (r.key === key ? validateRow({ ...r, ...patch, state: r.state === "ambiguous" && !("state" in patch) ? "ambiguous" : "ok", reason: patch.reason }) : r)));
  }, []);
  const removeRow = React.useCallback((key: string) => setRows((rs) => rs.filter((r) => r.key !== key)), []);

  const save = async () => {
    if (!svc || !prep || savingRef.current) return; // double-click guard (plus server idempotency key)
    if (stats.ambiguous) return toast.error(t("resolveAmbiguous", { n: stats.ambiguous }));
    savingRef.current = true;
    setStep("saving");
    setProgress(0);
    try {
      const res = await svc.commitImport(
        prep,
        { folderId: folderId || null, status, tags, source, actions, confirmOverwrite },
        (d, total) => setProgress(total ? d / total : 1),
      );
      setResult(res);
      setStep("done");
      void updateSettings({ lastUsedFolderId: folderId || null });
      bump();
      toast.success(t("importDone", { n: res.inserted }));
    } catch (e) {
      if (e instanceof AlreadyImportedError) toast.error(t("alreadyImported"));
      else toast.error((e as Error).message);
      setStep("preview");
    } finally {
      savingRef.current = false;
    }
  };

  const reset = () => {
    setText("");
    setRows([]);
    setPrep(null);
    setResult(null);
    setActions(new Map());
    setStep("input");
    sessionKey.current = crypto.randomUUID();
  };

  // ---------- Options bar ----------
  const options = (
    <div className={cn("grid gap-3", compact ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-1 md:grid-cols-3")}>
      <div>
        <Label>{t("destination")}</Label>
        <Select value={folderId} onChange={(e) => { setFolderId(e.target.value); const f = folders.find((x) => x.id === e.target.value); if (f?.defaultStatus) setStatus(f.defaultStatus); }}>
          <option value="">{t("noFolder")}</option>
          <FolderOptions folders={folders} />
        </Select>
      </div>
      <div>
        <Label>{t("setStatusAll")}</Label>
        <Select value={status} onChange={(e) => setStatus(e.target.value as AccountStatus)}>
          {STATUSES.map((s) => <option key={s} value={s}>{t(`status_${s}`)}</option>)}
        </Select>
      </div>
      <div>
        <Label>{t("tagsAll")}</Label>
        <TagInput value={tags} onChange={setTags} placeholder={t("tagsPlaceholder")} suggestions={allTags} />
      </div>
    </div>
  );

  if (step === "input") {
    return (
      <div className="space-y-4">
        <div className="relative">
          <Textarea
            value={text}
            onChange={(e) => { setText(e.target.value); setSource("paste"); }}
            onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") analyze(); }}
            onPaste={(e) => {
              const v = e.clipboardData.getData("text");
              if (v && !text) { e.preventDefault(); setText(v); analyze(v); }
            }}
            placeholder={`${t("pasteHere")}\n\n${SAMPLE}`}
            className={cn("resize-none font-mono text-[13px] leading-relaxed", compact ? "h-44" : "h-64")}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoFocus
            data-testid="import-text"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={pasteClipboard}><ClipboardPaste className="h-4 w-4" />{t("pasteFromClipboard")}</Button>
          <Button variant="secondary" onClick={() => fileRef.current?.click()}><FileUp className="h-4 w-4" />{t("openFile")}</Button>
          <input ref={fileRef} type="file" accept=".csv,.txt,text/plain,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ""; }} />
          <div className="flex-1" />
          <Button variant="primary" onClick={() => analyze()} disabled={!text.trim()} data-testid="analyze"><Sparkles className="h-4 w-4" />{t("analyze")}</Button>
        </div>
        {options}
        {!compact && (
          <details className="rounded-xl bg-surface p-4 text-[13px] ring-1 ring-border">
            <summary className="flex cursor-pointer items-center gap-2 font-medium"><HelpCircle className="h-4 w-4 text-muted" />{t("formatsHelp")}</summary>
            <pre className="mt-3 whitespace-pre-wrap font-mono text-xs leading-6 text-muted">{`seq,id,pass        4782,68762186912,example_password_01
id,pass            73057845855,example_password_02
seq id pass        121 68762186912 example_password_01
id pass            68762186912 example_password_01
ID : … / Pass : …  ID : 11-41680370 ⏎ Pass : example_password_04
CSV (header ok), Tab, ; | — mixed in one paste`}</pre>
          </details>
        )}
      </div>
    );
  }

  if (step === "saving") {
    return (
      <div className="py-12 text-center">
        <Loader2 className="mx-auto mb-4 h-8 w-8 animate-spin text-accent" />
        <p className="mb-4 text-sm">{t("importing", { d: Math.round(progress * toSave), t: toSave })}</p>
        <div className="mx-auto max-w-sm"><Progress value={progress} /></div>
      </div>
    );
  }

  if (step === "done" && result) {
    return (
      <div className="py-10 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-success/15"><CheckCircle2 className="h-7 w-7 text-success" /></div>
        <h3 className="text-lg font-semibold">{t("importDone", { n: result.inserted })}</h3>
        <p className="mt-1 text-[13px] text-muted">{t("importSummary", { i: result.inserted, u: result.updated, m: result.moved, s: result.skipped })}</p>
        <p className="mt-1 text-xs text-muted">{folderLabel(folders, folderId || null)}</p>
        <div className="mt-6 flex justify-center gap-2">
          <Button variant="primary" onClick={reset} autoFocus>{t("addNextBatch")}</Button>
          <Button variant="secondary" onClick={() => { onClose?.(); router.push(folderId ? `/vault?folder=${folderId}` : "/vault"); }}>{t("viewItems")}</Button>
        </div>
      </div>
    );
  }

  // ---------- preview ----------
  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {([
          ["all", `${t("total")} ${stats.total}`, "neutral"],
          ["ambiguous", `${t("ambiguous")} ${stats.ambiguous}`, stats.ambiguous ? "warning" : "neutral"],
          ["invalid", `${t("invalid")} ${stats.invalid}`, stats.invalid ? "danger" : "neutral"],
          ["dups", `${t("dupFound")} ${dups.size}`, dups.size ? "accent" : "neutral"],
        ] as const).map(([k, label, tone]) => (
          <button key={k} onClick={() => setFilter(k)} className={cn("rounded-lg px-2.5 py-1 text-xs font-medium ring-1 transition", filter === k ? "bg-elevated ring-accent" : "ring-border hover:bg-elevated",
            tone === "warning" && "text-warning", tone === "danger" && "text-danger", tone === "accent" && "text-accent")}>
            {label}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-1 text-xs text-success"><CheckCircle2 className="h-3.5 w-3.5" />{t("valid")} {stats.ok}</span>
        {preparing && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted" />}
      </div>

      {dups.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-accent/5 px-3 py-2 text-xs ring-1 ring-accent/20">
          <span className="font-medium">{t("dupFound")}: {t("applyToAll")}</span>
          {(["skip", "keep_existing", "keep_both", "move_existing", "update_existing"] as DupAction[]).map((a) => (
            <button key={a} className="rounded-md bg-surface px-2 py-1 ring-1 ring-border hover:ring-accent" onClick={() => {
              const m = new Map(actions);
              for (const [k, info] of dups) if (allowedActions(info.kind).includes(a)) m.set(k, a);
              setActions(m);
            }}>{t(`act_${a}`)}</button>
          ))}
        </div>
      )}

      <PreviewList rows={visible} dups={dups} actions={actions} setAction={(k, a) => setActions((m) => new Map(m).set(k, a))} onEdit={editRow} onRemove={removeRow} compact={compact} />

      {options}

      {updateCount > 0 && (
        <label className="flex items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-[13px] text-warning ring-1 ring-warning/30">
          <input type="checkbox" checked={confirmOverwrite} onChange={(e) => setConfirmOverwrite(e.target.checked)} />
          <AlertTriangle className="h-4 w-4" />{t("confirmOverwrite", { n: updateCount })}
        </label>
      )}

      <div className="sticky bottom-0 -mx-1 flex items-center gap-2 bg-surface px-1 pt-1">
        <Button variant="ghost" onClick={() => setStep("input")}>{t("back")}</Button>
        <div className="flex-1" />
        {stats.ambiguous > 0 && <span className="hidden text-xs text-warning sm:inline">{t("resolveAmbiguous", { n: stats.ambiguous })}</span>}
        <Button variant="primary" onClick={save} disabled={!prep || preparing || stats.ambiguous > 0 || (toSave === 0 && dups.size === 0)} data-testid="save-import">
          {t("importN", { n: toSave })}
        </Button>
      </div>
    </div>
  );
}

const PreviewRow = React.memo(function PreviewRow({ r, dup, action, setAction, onEdit, onRemove }: {
  r: ParsedRow; dup?: DupInfo; action?: DupAction; setAction: (k: string, a: DupAction) => void; onEdit: (k: string, p: Partial<ParsedRow>) => void; onRemove: (k: string) => void;
}) {
  const { t, folders } = useVault();
  const cell = "h-8 min-w-0 rounded-md bg-transparent px-1.5 font-mono text-[12px] sm:text-[12.5px] outline-none ring-1 ring-transparent hover:ring-border focus:bg-bg focus:ring-accent/60";
  return (
    <div className={cn("border-b border-border/60 px-1 py-1.5 sm:px-2", r.state === "invalid" && "bg-danger/[0.04]", r.state === "ambiguous" && "bg-warning/[0.05]")}>
      <div className="flex items-center gap-1.5">
        <span className="hidden w-8 shrink-0 text-right text-[10px] text-muted tabular sm:inline">{r.line}</span>
        <span className="shrink-0">
          {r.state === "ok" && !dup && <CheckCircle2 className="h-3.5 w-3.5 text-success" />}
          {r.state === "ok" && dup && <CopyIco className="h-3.5 w-3.5 text-accent" />}
          {r.state === "ambiguous" && <AlertTriangle className="h-3.5 w-3.5 text-warning" />}
          {r.state === "invalid" && <XCircle className="h-3.5 w-3.5 text-danger" />}
        </span>
        <input aria-label={t("seqNo")} className={cn(cell, "w-10 shrink-0 px-1 text-muted sm:w-14 sm:px-2")} value={r.seqNo ?? ""} placeholder="#" onChange={(e) => onEdit(r.key, { seqNo: e.target.value || null })} />
        <input aria-label={t("loginId")} className={cn(cell, "flex-1")} value={r.loginId} placeholder="ID" onChange={(e) => onEdit(r.key, { loginId: e.target.value })} />
        <input aria-label={t("password")} className={cn(cell, "flex-1")} value={r.password} placeholder="Password" onChange={(e) => onEdit(r.key, { password: e.target.value })} />
        <button onClick={() => onRemove(r.key)} className="shrink-0 rounded p-1 text-muted hover:bg-elevated hover:text-danger" aria-label="remove row"><X className="h-3.5 w-3.5" /></button>
      </div>
      {r.state === "ambiguous" && (
        <div className="ml-6 mt-1.5 space-y-1 sm:ml-14">
          <p className="text-[11px] text-warning">{t("ambiguousExplain")} <span className="font-mono text-muted">“{r.raw}”</span></p>
          <div className="flex flex-wrap gap-1">
            {[{ seqNo: r.seqNo, loginId: r.loginId, password: r.password, label: "current" }, ...(r.alternatives ?? [])].map((a, i) => (
              <button key={i} onClick={() => onEdit(r.key, { seqNo: a.seqNo, loginId: a.loginId, password: a.password, state: "ok", reason: undefined } as Partial<ParsedRow>)}
                className="rounded-md bg-surface px-2 py-1 text-left text-[11px] ring-1 ring-border hover:ring-accent">
                <span className="text-muted">{a.label === "current" ? t("useThis") : t(`alt_${a.label}` as "alt_seq_id_pass")}: </span>
                <span className="font-mono">{a.seqNo ? `[${a.seqNo}] ` : ""}{a.loginId} · {a.password}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {r.state === "invalid" && r.reason && <p className="ml-6 mt-1 text-[11px] text-danger sm:ml-14">{t(`reason_${r.reason}` as "reason_missing_id")} <span className="font-mono text-muted">“{r.raw.slice(0, 80)}”</span></p>}
      {r.reason === "resolved_by_profile" && r.state === "ok" && <p className="ml-6 mt-0.5 text-[11px] text-muted sm:ml-14">{t("reason_resolved_by_profile")}</p>}
      {dup && r.state === "ok" && (
        <div className="ml-6 mt-1.5 flex flex-wrap items-center gap-2 sm:ml-14">
          <Badge tone={dup.kind === "id_conflict" || dup.kind === "in_batch_id" ? "warning" : "accent"}>{t(`dup_${dup.kind}`)}</Badge>
          {dup.existing.length > 0 && <span className="text-[11px] text-muted">{t("existingIn")}: {[...new Set(dup.existing.map((e) => folderLabel(folders, e.folderId)))].join(", ")}</span>}
          <select value={action ?? "skip"} onChange={(e) => setAction(r.key, e.target.value as DupAction)} className="h-7 rounded-md bg-surface px-2 text-[12px] ring-1 ring-border" aria-label="duplicate action">
            {allowedActions(dup.kind).map((a) => <option key={a} value={a}>{t(`act_${a}`)}</option>)}
          </select>
        </div>
      )}
    </div>
  );
});

function PreviewList({ rows, dups, actions, setAction, onEdit, onRemove, compact }: {
  rows: ParsedRow[]; dups: Map<string, DupInfo>; actions: Map<string, DupAction>; setAction: (k: string, a: DupAction) => void;
  onEdit: (k: string, p: Partial<ParsedRow>) => void; onRemove: (k: string) => void; compact: boolean;
}) {
  const { t } = useVault();
  const parentRef = React.useRef<HTMLDivElement>(null);
  const v = useVirtualizer({ count: rows.length, getScrollElement: () => parentRef.current, estimateSize: () => 46, overscan: 12, getItemKey: (i) => rows[i].key });
  if (!rows.length) return <div className="rounded-xl py-10 text-center text-[13px] text-muted ring-1 ring-border"><Trash className="mx-auto mb-2 h-5 w-5" />{t("emptySearch")}</div>;
  return (
    <div ref={parentRef} className={cn("scrollbar-thin overflow-y-auto rounded-xl bg-bg/50 ring-1 ring-border", compact ? "h-[38dvh]" : "h-[50dvh]")} data-testid="preview-list">
      <div style={{ height: v.getTotalSize(), position: "relative" }}>
        {v.getVirtualItems().map((vi) => {
          const r = rows[vi.index];
          return (
            <div key={vi.key} data-index={vi.index} ref={v.measureElement} style={{ position: "absolute", top: 0, left: 0, right: 0, transform: `translateY(${vi.start}px)` }}>
              <PreviewRow r={r} dup={dups.get(r.key)} action={actions.get(r.key)} setAction={setAction} onEdit={onEdit} onRemove={onRemove} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function QuickImportDialog() {
  const { quickImport, setQuickImport, t, phase } = useVault();
  if (phase !== "unlocked") return null;
  return (
    <Dialog open={quickImport} onClose={() => setQuickImport(false)} title={t("importTitle")} size="lg">
      <ImportFlow compact onClose={() => setQuickImport(false)} />
    </Dialog>
  );
}
