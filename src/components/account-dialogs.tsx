"use client";
import * as React from "react";
import { Dices, Eye, EyeOff, History } from "lucide-react";
import { toast } from "sonner";
import { useVault } from "./vault-provider";
import { Button, Dialog, Input, Label, Select, TagInput, Textarea } from "./ui";
import { FolderOptions } from "./folder-ui";
import { STATUSES, type AccountMeta, type AccountStatus, type ActivityEntry } from "@/lib/types";
import { cn, formatDate, generatePassword } from "@/lib/utils";

/** Create or edit one account, with edit history. */
export function AccountDialog({ open, onClose, account, defaultFolderId }: { open: boolean; onClose: () => void; account?: AccountMeta | null; defaultFolderId?: string | null }) {
  const { svc, repo, folders, t, bump, settings } = useVault();
  const [tab, setTab] = React.useState<"details" | "history">("details");
  const [loginId, setLoginId] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [showPw, setShowPw] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [seqNo, setSeqNo] = React.useState("");
  const [folderId, setFolderId] = React.useState("");
  const [status, setStatus] = React.useState<AccountStatus>("new_stock");
  const [tags, setTags] = React.useState<string[]>([]);
  const [notes, setNotes] = React.useState("");
  const [price, setPrice] = React.useState("");
  const [history, setHistory] = React.useState<ActivityEntry[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [pwLoaded, setPwLoaded] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setTab("details");
    setShowPw(false);
    setHistory(null);
    setPwLoaded(false);
    setLoginId(account?.loginId ?? "");
    setPassword("");
    setTitle(account?.title ?? "");
    setSeqNo(account?.seqNo ?? "");
    const fid = account ? account.folderId ?? "" : defaultFolderId ?? settings.lastUsedFolderId ?? "";
    setFolderId(fid);
    setStatus(account?.status ?? folders.find((f) => f.id === fid)?.defaultStatus ?? "new_stock");
    setTags(account?.tags ?? []);
    setNotes(account?.notes ?? "");
    setPrice(account?.price != null ? String(account.price) : "");
  }, [open, account, defaultFolderId, settings.lastUsedFolderId, folders]);

  React.useEffect(() => {
    if (open && tab === "history" && account && repo) repo.listActivity(100, account.id).then(setHistory).catch(() => setHistory([]));
  }, [open, tab, account, repo]);

  const revealForEdit = async () => {
    if (!account || !svc || pwLoaded) return setShowPw((s) => !s);
    try {
      setPassword(await svc.reveal(account.id));
      setPwLoaded(true);
      setShowPw(true);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const save = async () => {
    if (!svc || !loginId.trim()) return;
    if (!account && !password) return toast.error(t("reason_missing_password"));
    setBusy(true);
    try {
      const p = price.trim() === "" ? null : Number(price);
      if (p !== null && (Number.isNaN(p) || p < 0)) throw new Error("Invalid price");
      if (account) {
        await svc.updateAccount(account, {
          loginId: loginId.trim(), title, seqNo: seqNo || null, folderId: folderId || null, status, notes, price: p,
          ...(JSON.stringify(tags) !== JSON.stringify(account.tags) ? { tags } : {}),
          ...(pwLoaded || password ? { password } : {}),
        });
      } else {
        await svc.createAccount({ loginId: loginId.trim(), password, folderId: folderId || null, status, title, seqNo: seqNo || null, notes, tags, price: p });
      }
      setPassword("");
      bump();
      toast.success(t("saved"));
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => { setPassword(""); onClose(); }}
      title={account ? account.loginId : t("addAccount")}
      size="md"
      footer={tab === "details" ? <><Button variant="ghost" onClick={onClose}>{t("cancel")}</Button><Button variant="primary" onClick={save} loading={busy}>{t("save")}</Button></> : undefined}
    >
      {account && (
        <div className="mb-4 grid grid-cols-2 rounded-lg bg-bg p-1 ring-1 ring-border">
          {(["details", "history"] as const).map((k) => (
            <button key={k} onClick={() => setTab(k)} className={cn("h-8 rounded-md text-[13px] font-medium", tab === k ? "bg-elevated shadow-sm" : "text-muted")}>{k === "details" ? t("details") : t("history")}</button>
          ))}
        </div>
      )}
      {tab === "details" ? (
        <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="col-span-2">
            <Label>{t("loginId")}</Label>
            <Input value={loginId} onChange={(e) => setLoginId(e.target.value)} className="font-mono" autoFocus={!account} spellCheck={false} autoCapitalize="off" />
          </div>
          <div className="col-span-2">
            <Label>{t("password")}</Label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Input type={showPw ? "text" : "password"} value={password} onChange={(e) => { setPassword(e.target.value); if (account) setPwLoaded(true); }}
                  placeholder={account ? "••••••••" : ""} className="pr-9 font-mono" autoComplete="new-password" spellCheck={false} autoCapitalize="off" />
                <button type="button" onClick={account ? revealForEdit : () => setShowPw(!showPw)} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted hover:text-fg" aria-label={showPw ? t("hide") : t("show")}>
                  {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <Button type="button" variant="secondary" size="icon" onClick={() => { setPassword(generatePassword()); setShowPw(true); setPwLoaded(true); }} title={t("generate")} aria-label={t("generate")}><Dices className="h-4 w-4" /></Button>
            </div>
          </div>
          <div className="col-span-2 sm:col-span-1"><Label>{t("title")}</Label><Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></div>
          <div className="col-span-2 sm:col-span-1"><Label>{t("seqNo")}</Label><Input value={seqNo} onChange={(e) => setSeqNo(e.target.value)} maxLength={32} className="font-mono" /></div>
          <div className="col-span-2 sm:col-span-1">
            <Label>{t("folder")}</Label>
            <Select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
              <option value="">{t("noFolder")}</option>
              <FolderOptions folders={folders} />
            </Select>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <Label>{t("status")}</Label>
            <Select value={status} onChange={(e) => setStatus(e.target.value as AccountStatus)}>
              {STATUSES.map((s) => <option key={s} value={s}>{t(`status_${s}`)}</option>)}
            </Select>
          </div>
          <div className="col-span-2"><Label>{t("tags")}</Label><TagInput value={tags} onChange={setTags} placeholder={t("tagsPlaceholder")} /></div>
          <div className="col-span-2 sm:col-span-1"><Label>{t("price")}</Label><Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
          <div className="col-span-2 sm:col-span-1"><Label>{t("soldAt")}</Label><Input value={formatDate(account?.soldAt ?? null, settings.language, true)} disabled /></div>
          <div className="col-span-2"><Label>{t("notes")}</Label><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={5000} /></div>
          {account && <p className="col-span-2 text-[11px] text-muted">{t("createdAt")}: {formatDate(account.createdAt, settings.language, true)} · {t("updatedAt")}: {formatDate(account.updatedAt, settings.language, true)}</p>}
        </form>
      ) : (
        <div className="space-y-2">
          {history === null && <p className="py-6 text-center text-sm text-muted">{t("loading")}</p>}
          {history?.length === 0 && <p className="py-6 text-center text-sm text-muted"><History className="mx-auto mb-2 h-5 w-5" />{t("noHistory")}</p>}
          {history?.map((h) => (
            <div key={h.id} className="rounded-lg bg-bg p-3 text-[13px] ring-1 ring-border">
              <div className="flex justify-between"><span className="font-medium">{h.action}</span><span className="text-xs text-muted">{formatDate(h.createdAt, settings.language, true)}</span></div>
              <div className="mt-1 space-y-0.5 text-xs text-muted">
                {Object.entries(h.details).filter(([k]) => k !== "ids").map(([k, v]) => <div key={k}><span className="text-fg/70">{k}:</span> {Array.isArray(v) ? v.join(", ") : String(v)}</div>)}
              </div>
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}

export function MoveDialog({ open, onClose, onMove }: { open: boolean; onClose: () => void; onMove: (folderId: string | null) => Promise<void> }) {
  const { folders, t } = useVault();
  const [target, setTarget] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <Dialog open={open} onClose={onClose} size="sm" title={t("moveTo")}
      footer={<><Button variant="ghost" onClick={onClose}>{t("cancel")}</Button><Button variant="primary" loading={busy} onClick={async () => { setBusy(true); try { await onMove(target || null); onClose(); } finally { setBusy(false); } }}>{t("move")}</Button></>}>
      <Select value={target} onChange={(e) => setTarget(e.target.value)} autoFocus>
        <option value="">{t("noFolder")}</option>
        <FolderOptions folders={folders} />
      </Select>
    </Dialog>
  );
}

export function TagsDialog({ open, onClose, mode, onApply }: { open: boolean; onClose: () => void; mode: "add" | "remove"; onApply: (tags: string[]) => Promise<void> }) {
  const { t, repo } = useVault();
  const [tags, setTags] = React.useState<string[]>([]);
  const [all, setAll] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (open) {
      setTags([]);
      repo?.listTags().then(setAll).catch(() => {});
    }
  }, [open, repo]);
  return (
    <Dialog open={open} onClose={onClose} size="sm" title={mode === "add" ? t("addTags") : t("removeTags")}
      footer={<><Button variant="ghost" onClick={onClose}>{t("cancel")}</Button><Button variant="primary" disabled={!tags.length} loading={busy} onClick={async () => { setBusy(true); try { await onApply(tags); onClose(); } finally { setBusy(false); } }}>{t("confirm")}</Button></>}>
      <TagInput value={tags} onChange={setTags} placeholder={t("tagsPlaceholder")} suggestions={all} />
      {mode === "remove" && all.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {all.map((x) => <button key={x} onClick={() => !tags.includes(x) && setTags([...tags, x])} className="rounded-md bg-elevated px-2 py-0.5 text-xs ring-1 ring-border hover:ring-accent">{x}</button>)}
        </div>
      )}
    </Dialog>
  );
}

export function RenumberDialog({ open, onClose, onApply }: { open: boolean; onClose: () => void; onApply: (start: number, pad: number) => Promise<void> }) {
  const { t, settings } = useVault();
  const [start, setStart] = React.useState(String(settings.defaultStartSeq));
  const [pad, setPad] = React.useState("0");
  const [busy, setBusy] = React.useState(false);
  return (
    <Dialog open={open} onClose={onClose} size="sm" title={t("renumber")}
      footer={<><Button variant="ghost" onClick={onClose}>{t("cancel")}</Button><Button variant="primary" loading={busy} onClick={async () => { setBusy(true); try { await onApply(Math.max(0, parseInt(start, 10) || 1), parseInt(pad, 10) || 0); onClose(); } finally { setBusy(false); } }}>{t("confirm")}</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <div><Label>{t("startSeq")}</Label><Input inputMode="numeric" value={start} onChange={(e) => setStart(e.target.value.replace(/\D/g, ""))} /></div>
        <div><Label>{t("padZeros")}</Label><Select value={pad} onChange={(e) => setPad(e.target.value)}>{[0, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n ? "0".repeat(n - 1) + "1" : "1"}</option>)}</Select></div>
      </div>
    </Dialog>
  );
}

export function ConfirmDialog({ open, onClose, title, description, confirmLabel, onConfirm, danger }: { open: boolean; onClose: () => void; title: string; description?: string; confirmLabel: string; onConfirm: () => Promise<void> | void; danger?: boolean }) {
  const { t } = useVault();
  const [busy, setBusy] = React.useState(false);
  return (
    <Dialog open={open} onClose={onClose} size="sm" title={title} description={description}
      footer={<><Button variant="ghost" onClick={onClose}>{t("cancel")}</Button><Button variant={danger ? "danger" : "primary"} loading={busy} onClick={async () => { setBusy(true); try { await onConfirm(); onClose(); } finally { setBusy(false); } }} data-testid="confirm-btn">{confirmLabel}</Button></>} />
  );
}

/** Asks for the master password again before secrets leave the app. */
export function ReauthDialog({ open, onClose, onSuccess, description }: { open: boolean; onClose: () => void; onSuccess: () => void; description?: string }) {
  const { t, verifyMaster } = useVault();
  const [pw, setPw] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { if (open) setPw(""); }, [open]);
  const submit = async () => {
    setBusy(true);
    try {
      if (await verifyMaster(pw)) {
        setPw("");
        onClose();
        onSuccess();
      } else toast.error(t("wrongPassword"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} size="sm" title={t("reauthTitle")} description={description ?? t("reauthDesc")}
      footer={<><Button variant="ghost" onClick={onClose}>{t("cancel")}</Button><Button variant="primary" loading={busy} onClick={submit} disabled={!pw}>{t("confirm")}</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus placeholder={t("masterPassword")} autoComplete="current-password" />
      </form>
    </Dialog>
  );
}
