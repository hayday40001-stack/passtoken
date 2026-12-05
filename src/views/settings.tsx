"use client";
import * as React from "react";
import { Cloud, DatabaseBackup, Download, FlaskConical, Keyboard, KeyRound, Languages, LogOut, Palette, ShieldCheck, Trash2, Upload, User } from "lucide-react";
import { toast } from "sonner";
import { isArtifact, useVault } from "@/components/vault-provider";
import { Button, Input, Kbd, Label, Select } from "@/components/ui";
import { FolderOptions } from "@/components/folder-ui";
import { ConfirmDialog, ReauthDialog } from "@/components/account-dialogs";
import { PRESET_LABELS } from "@/lib/formatter";
import type { CopyPresetId } from "@/lib/types";
import { createBackup, openBackup, parseBackupFile, restoreBackup, type BackupPayload } from "@/lib/backup";
import { WrongPasswordError } from "@/lib/crypto";
import { getSupabase } from "@/lib/supabase";
import { LocalRepo } from "@/lib/repo/local";
import { parseImport } from "@/lib/parser";
import { formatDate, isMac, relativeTime, saveFile, stamp } from "@/lib/utils";

function Section({ icon: I, title, children, id }: { icon: React.ComponentType<{ className?: string }>; title: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="rounded-2xl bg-surface p-4 ring-1 ring-border md:p-5">
      <h2 className="mb-4 flex items-center gap-2 text-[14px] font-semibold"><I className="h-4 w-4 text-accent" />{title}</h2>
      <div className="space-y-4">{children}</div>
    </section>
  );
}
function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0"><div className="text-[13px]">{label}</div>{hint && <div className="text-[12px] text-muted">{hint}</div>}</div>
      <div className="sm:w-56">{children}</div>
    </div>
  );
}

function MfaSection() {
  const { t, mode } = useVault();
  const sb = getSupabase();
  const [factors, setFactors] = React.useState<Array<{ id: string; status: string }>>([]);
  const [enroll, setEnroll] = React.useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = React.useState("");
  const load = React.useCallback(async () => {
    if (!sb) return;
    const r = await sb.auth.mfa.listFactors();
    setFactors((r.data?.totp ?? []).map((f) => ({ id: f.id, status: f.status })));
  }, [sb]);
  React.useEffect(() => { void load(); }, [load]);
  if (mode !== "supabase" || !sb) return <p className="text-[12px] text-muted">{t("mfaDevOnly")}</p>;
  const verified = factors.find((f) => f.status === "verified");
  return (
    <div className="space-y-3">
      <Row label={t("mfa")} hint={verified ? t("mfaEnabled") : undefined}>
        {verified ? (
          <Button variant="outline" className="w-full" onClick={async () => { await sb.auth.mfa.unenroll({ factorId: verified.id }); await load(); }}>{t("mfaDisable")}</Button>
        ) : (
          <Button variant="secondary" className="w-full" onClick={async () => {
            const { data, error } = await sb.auth.mfa.enroll({ factorType: "totp" });
            if (error) return toast.error(error.message);
            setEnroll({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
          }}>{t("mfaEnable")}</Button>
        )}
      </Row>
      {enroll && (
        <div className="rounded-xl bg-bg p-4 ring-1 ring-border">
          <p className="mb-3 text-[12px] text-muted">{t("mfaScan")}</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={enroll.qr} alt="MFA QR" className="mx-auto h-40 w-40 rounded bg-white p-2" />
          <p className="mt-2 select-all break-all text-center font-mono text-[11px] text-muted">{enroll.secret}</p>
          <div className="mt-3 flex gap-2">
            <Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder="123456" className="text-center font-mono tracking-widest" />
            <Button variant="primary" disabled={code.length !== 6} onClick={async () => {
              const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: enroll.id, code });
              if (error) return toast.error(error.message);
              setEnroll(null);
              setCode("");
              toast.success(t("mfaEnabled"));
              await load();
            }}>{t("verify")}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

function BackupSection() {
  const { t, svc, folders, settings, updateSettings, bump } = useVault();
  const [bpw, setBpw] = React.useState("");
  const [scope, setScope] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState("");
  const [reauth, setReauth] = React.useState(false);
  const [file, setFile] = React.useState<string | null>(null);
  const [rpw, setRpw] = React.useState("");
  const [payload, setPayload] = React.useState<BackupPayload | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const doBackup = async () => {
    if (!svc) return;
    setBusy(true);
    try {
      const { blob, count } = await createBackup(svc, folders, bpw, scope || null, (n, tot) => setProgress(`${n}/${tot}`));
      const ok = await saveFile(new Blob([JSON.stringify(blob)], { type: "application/json" }), `account-vault-backup-${stamp()}.json`);
      if (!ok) return;
      await svc.repo.logActivity({ action: "backup", entityType: "vault", entityId: null, count, details: { scope: scope ? "folder" : "all" } });
      await updateSettings({ lastBackupAt: new Date().toISOString() });
      setBpw("");
      toast.success(`${t("backup")}: ${count}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const verify = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const p = await openBackup(parseBackupFile(file), rpw);
      setPayload(p);
    } catch (e) {
      toast.error(e instanceof WrongPasswordError ? t("wrongPassword") : t("invalidBackup"));
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    if (!svc || !payload) return;
    setBusy(true);
    try {
      const r = await restoreBackup(svc, payload, folders, (d, tot) => setProgress(`${d}/${tot}`));
      toast.success(t("restoreDone", { i: r.inserted, s: r.skipped, f: r.foldersCreated }));
      setPayload(null);
      setFile(null);
      setRpw("");
      bump();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  return (
    <Section icon={DatabaseBackup} title={t("backup")} id="backup">
      <Row label={t("lastBackup")}><span className="text-[13px] text-muted">{settings.lastBackupAt ? `${formatDate(settings.lastBackupAt, settings.language, true)} (${relativeTime(settings.lastBackupAt, settings.language)})` : t("neverBackedUp")}</span></Row>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label>{t("backupFolder")}</Label>
          <Select value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">{t("backupAll")}</option>
            <FolderOptions folders={folders} />
          </Select>
        </div>
        <div>
          <Label>{t("backupPassword")}</Label>
          <Input type="password" value={bpw} onChange={(e) => setBpw(e.target.value)} autoComplete="new-password" />
        </div>
      </div>
      <p className="text-[12px] text-muted">{t("backupPasswordHint")}</p>
      <Button variant="primary" disabled={bpw.length < 8 || busy} loading={busy && !payload} onClick={() => setReauth(true)}><Download className="h-4 w-4" />{t("downloadBackup")} {progress}</Button>

      <div className="h-px bg-border" />
      <div>
        <Label>{t("restoreBackup")}</Label>
        <p className="mb-2 text-[12px] text-muted">{t("restoreNote")}</p>
        <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setFile(await f.text()); setPayload(null); } e.target.value = ""; }} />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" />{file ? "✓ .json" : t("openFile").replace("CSV / TXT", "Backup")}</Button>
          {file && <Input type="password" value={rpw} onChange={(e) => setRpw(e.target.value)} placeholder={t("backupPassword")} className="w-48" />}
          {file && !payload && <Button variant="secondary" onClick={verify} loading={busy} disabled={!rpw}>{t("verify")}</Button>}
        </div>
        {payload && (
          <div className="mt-3 rounded-xl bg-success/10 p-3 text-[13px] text-success ring-1 ring-success/30">
            {t("backupVerified", { n: payload.accounts.length, f: payload.folders.length, d: formatDate(payload.createdAt, settings.language, true) })}
            <div className="mt-2"><Button variant="primary" size="sm" onClick={restore} loading={busy}>{t("restore")} {progress}</Button></div>
          </div>
        )}
      </div>
      <ReauthDialog open={reauth} onClose={() => setReauth(false)} onSuccess={doBackup} />
    </Section>
  );
}

export function SettingsView() {
  const { t, settings, updateSettings, folders, changeMasterPassword, mode, session, signOut, repo, svc, bump, sync, syncNow } = useVault();
  const [cur, setCur] = React.useState("");
  const [next, setNext] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [resetOpen, setResetOpen] = React.useState(false);
  const mod = isMac() ? "⌘" : "Ctrl";

  const seedDemo = async () => {
    if (!svc || !repo) return;
    setBusy(true);
    try {
      const folder = await repo.createFolder({ name: "ข้อมูลจำลอง (DEV)", parentId: null, color: "slate", icon: "box" });
      const lines = Array.from({ length: 500 }, (_, i) => `${i + 1},DEMO-${String(i + 1).padStart(5, "0")},demo_pw_${String(i + 1).padStart(4, "0")}`).join("\n");
      const prep = await svc.prepareImport(parseImport(lines).rows, folder.id);
      await svc.commitImport(prep, { folderId: folder.id, status: "new_stock", tags: ["demo"], source: "paste", actions: new Map(), confirmOverwrite: false });
      bump();
      toast.success("+500 demo");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-3 py-4 md:px-6 md:py-6">
      <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{t("settings")}</h1>

      <Section icon={Languages} title={t("general")}>
        <Row label={t("language")}>
          <Select value={settings.language} onChange={(e) => updateSettings({ language: e.target.value as "th" | "en" })}><option value="th">ไทย</option><option value="en">English</option></Select>
        </Row>
        <Row label={t("theme")}>
          <div className="grid grid-cols-3 gap-1 rounded-lg p-0.5 ring-1 ring-border">
            {(["dark", "light", "system"] as const).map((k) => (
              <button key={k} onClick={() => updateSettings({ theme: k })} className={`h-8 rounded-md text-[12px] ${settings.theme === k ? "bg-elevated text-fg shadow-sm" : "text-muted"}`}>{t(k === "dark" ? "themeDark" : k === "light" ? "themeLight" : "themeSystem")}</button>
            ))}
          </div>
        </Row>
        <Row label={t("defaultCopy")}>
          <Select value={settings.copyPreset} onChange={(e) => updateSettings({ copyPreset: e.target.value as CopyPresetId })}>
            {(Object.keys(PRESET_LABELS) as CopyPresetId[]).map((p) => <option key={p} value={p}>{p}. {PRESET_LABELS[p][settings.language]}</option>)}
          </Select>
        </Row>
        {settings.copyPreset === "F" && <Row label={t("template")} hint={t("templateHelp")}><Input value={settings.customTemplate} onChange={(e) => updateSettings({ customTemplate: e.target.value })} className="font-mono" /></Row>}
        <Row label={t("headerText") + " (E)"}><Input value={settings.saleHeader} onChange={(e) => updateSettings({ saleHeader: e.target.value })} /></Row>
        <Row label={t("defaultFolder")}>
          <Select value={settings.defaultFolderId ?? ""} onChange={(e) => updateSettings({ defaultFolderId: e.target.value || null })}>
            <option value="">{t("lastUsed")}</option>
            <FolderOptions folders={folders} />
          </Select>
        </Row>
        <Row label={t("defaultStartSeq")}><Input inputMode="numeric" value={settings.defaultStartSeq} onChange={(e) => updateSettings({ defaultStartSeq: parseInt(e.target.value.replace(/\D/g, ""), 10) || 1 })} /></Row>
        <Row label={t("pageSize")}>
          <Select value={settings.pageSize} onChange={(e) => updateSettings({ pageSize: Number(e.target.value) })}>{[50, 100, 200, 500].map((n) => <option key={n} value={n}>{n}</option>)}</Select>
        </Row>
      </Section>

      <Section icon={ShieldCheck} title={t("security")}>
        <Row label={t("autoLock")}>
          <Select value={settings.autoLockMinutes} onChange={(e) => updateSettings({ autoLockMinutes: Number(e.target.value) })}>
            {[1, 2, 5, 10, 15, 30, 60].map((n) => <option key={n} value={n}>{t("minutes", { n })}</option>)}
          </Select>
        </Row>
        <Row label={t("clipboardClear")}>
          <Select value={settings.clipboardClearSeconds} onChange={(e) => updateSettings({ clipboardClearSeconds: Number(e.target.value) })}>
            {[0, 15, 30, 60, 120].map((n) => <option key={n} value={n}>{n ? t("seconds", { n }) : t("never")}</option>)}
          </Select>
        </Row>
        <MfaSection />
        <div className="h-px bg-border" />
        <div>
          <div className="mb-2 flex items-center gap-2 text-[13px] font-medium"><KeyRound className="h-4 w-4 text-muted" />{t("changeMaster")}</div>
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} placeholder={t("currentMaster")} autoComplete="current-password" />
            <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} placeholder={t("newMasterPassword")} autoComplete="new-password" />
            <Button variant="secondary" loading={busy} disabled={!cur || next.length < 10} onClick={async () => {
              setBusy(true);
              try {
                await changeMasterPassword(cur, next);
                setCur(""); setNext("");
                toast.success(t("saved"));
              } catch (e) {
                toast.error(e instanceof WrongPasswordError ? t("wrongPassword") : (e as Error).message);
              } finally { setBusy(false); }
            }}>{t("save")}</Button>
          </div>
        </div>
        <details className="rounded-xl bg-bg p-3 text-[12px] leading-relaxed text-muted ring-1 ring-border">
          <summary className="cursor-pointer font-medium text-fg">{t("securityNotes")}</summary>
          <ul className="mt-2 list-disc space-y-1.5 pl-4">
            <li>{t("secRecovery")}</li><li>{t("secClipboard")}</li><li>{t("secIds")}</li>
            {isArtifact && <li>{settings.language === "th" ? "การซิงก์: ข้อมูลทั้งหมดถูกเข้ารหัสในเครื่องก่อนอัปโหลด ที่เก็บบนคลาวด์เห็นเพียงข้อมูลที่เข้ารหัสแล้ว เปิดได้เฉพาะบัญชี Claude ของคุณ" : "Sync: everything is encrypted on this device before upload; cloud storage only holds ciphertext, private to your Claude account."}</li>}
          </ul>
        </details>
      </Section>

      {isArtifact && (
        <Section icon={Cloud} title={settings.language === "th" ? "ซิงก์ข้อมูล (เข้ารหัส)" : "Encrypted sync"}>
          <Row label={sync.enabled ? (sync.status === "error" ? t("error") : sync.status === "syncing" ? "…" : settings.language === "th" ? "เปิดใช้งาน" : "On") : (settings.language === "th" ? "ไม่พร้อมใช้งานในมุมมองนี้ — ข้อมูลอยู่ในเครื่องนี้เท่านั้น" : "Unavailable in this view — data stays on this device")}
            hint={sync.lastSyncedAt ? relativeTime(sync.lastSyncedAt, settings.language) : undefined}>
            <Button variant="secondary" className="w-full" disabled={!sync.enabled} onClick={() => syncNow().then(() => toast.success(t("saved")))}><Cloud className="h-4 w-4" />Sync</Button>
          </Row>
        </Section>
      )}

      <BackupSection />

      <Section icon={Keyboard} title={t("shortcuts")}>
        <div className="grid gap-2 text-[13px] sm:grid-cols-2">
          {[[`${mod} K`, t("search")], ["N", t("quickAdd")], [`${mod} I`, t("import")], [`${mod} Shift L`, t("lockVault")], ["G D / G V / G F", t("goTo")], ["Shift + Click", t("selectAll")], ["Double-click", t("edit")], [`${mod} Enter`, t("analyze")]].map(([k, l]) => (
            <div key={k} className="flex items-center justify-between rounded-lg bg-bg px-3 py-2 ring-1 ring-border"><span className="text-muted">{l}</span><Kbd>{k}</Kbd></div>
          ))}
        </div>
      </Section>

      <Section icon={User} title={t("account")}>
        {mode === "supabase" ? (
          <Row label={t("signedInAs")} hint={session?.user.email ?? ""}><Button variant="outline" className="w-full" onClick={() => signOut()}><LogOut className="h-4 w-4" />{t("signOut")}</Button></Row>
        ) : !isArtifact ? (
          <>
            <Row label={t("devData")} hint={t("devDataDesc")}><Button variant="secondary" className="w-full" loading={busy} onClick={seedDemo}><FlaskConical className="h-4 w-4" />{t("devDataCreate")}</Button></Row>
            <Row label={t("devReset")}><Button variant="danger" className="w-full" onClick={() => setResetOpen(true)}><Trash2 className="h-4 w-4" />{t("devReset")}</Button></Row>
          </>
        ) : (
          <Row label={t("theme")}><span className="flex items-center gap-1.5 text-[12px] text-muted"><Palette className="h-3.5 w-3.5" />ACCOUNT VAULT</span></Row>
        )}
      </Section>
      <ConfirmDialog open={resetOpen} onClose={() => setResetOpen(false)} title={t("devReset")} description={t("areYouSure")} confirmLabel={t("deleteForever")} danger
        onConfirm={async () => { if (repo instanceof LocalRepo) { await repo.resetAll(); location.reload(); } }} />
    </div>
  );
}
