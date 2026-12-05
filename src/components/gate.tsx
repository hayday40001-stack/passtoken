"use client";
import * as React from "react";
import { motion } from "framer-motion";
import { Copy, Eye, EyeOff, KeyRound, Lock, Mail, ShieldCheck, Vault } from "lucide-react";
import { toast } from "sonner";
import { isArtifact, useVault } from "./vault-provider";
import { Button, Input, Label } from "./ui";
import { WrongPasswordError } from "@/lib/crypto";
import { getSupabase } from "@/lib/supabase";
import { cn, copyText, passwordStrength } from "@/lib/utils";

function Shell({ children }: { children: React.ReactNode }) {
  const { mode, t } = useVault();
  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden px-5 pt-safe pb-safe">
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[480px] w-[720px] -translate-x-1/2 rounded-full bg-accent/15 blur-[120px]" />
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-b from-accent to-accent/70 shadow-glow">
            <Vault className="h-6 w-6 text-white" />
          </div>
          <div className="text-[13px] font-semibold tracking-[0.2em] text-muted">ACCOUNT VAULT</div>
        </div>
        {children}
        {mode === "local" && !isArtifact && <p className="mt-6 text-center text-[11px] text-warning">{t("devMode")}</p>}
      </motion.div>
    </div>
  );
}

function PasswordField({ value, onChange, placeholder, autoFocus, autoComplete, id }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; autoComplete?: string; id?: string }) {
  const [show, setShow] = React.useState(false);
  return (
    <div className="relative">
      <Input id={id} type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} autoComplete={autoComplete} className="h-11 pr-10" spellCheck={false} />
      <button type="button" onClick={() => setShow(!show)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted hover:text-fg" aria-label="toggle visibility">
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

function Strength({ pw }: { pw: string }) {
  const s = passwordStrength(pw);
  return (
    <div className="mt-2 flex gap-1">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className={cn("h-1 flex-1 rounded-full transition-colors", i < s ? (s <= 1 ? "bg-danger" : s === 2 ? "bg-warning" : "bg-success") : "bg-border")} />
      ))}
    </div>
  );
}

export function SetupScreen() {
  const { setupVault, completeSetup, t } = useVault();
  const [pw, setPw] = React.useState("");
  const [pw2, setPw2] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [recovery, setRecovery] = React.useState<string | null>(null);
  const [ack, setAck] = React.useState(false);
  const err = pw && pw.length < 10 ? t("passwordTooShort") : pw2 && pw !== pw2 ? t("passwordsDontMatch") : null;

  if (recovery) {
    return (
      <Shell>
        <div className="rounded-2xl bg-surface p-6 shadow-pop">
          <div className="mb-1 flex items-center gap-2 font-semibold"><KeyRound className="h-4 w-4 text-accent" />{t("recoveryKey")}</div>
          <p className="mb-4 text-[13px] text-muted">{t("recoveryKeyDesc")}</p>
          <div className="mb-4 select-all break-all rounded-xl bg-bg p-4 text-center font-mono text-[15px] tracking-wider ring-1 ring-border">{recovery}</div>
          <Button variant="secondary" className="mb-3 w-full" onClick={() => copyText(recovery, 60).then(() => toast.success(t("copied")))}>
            <Copy className="h-4 w-4" /> {t("copyToClipboard")}
          </Button>
          <label className="mb-4 flex items-center gap-2 text-[13px]"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> {t("iSavedIt")}</label>
          <Button variant="primary" size="lg" className="w-full" disabled={!ack} onClick={() => { setRecovery(null); completeSetup(); }}>{t("confirm")}</Button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <form
        className="rounded-2xl bg-surface p-6 shadow-pop"
        onSubmit={async (e) => {
          e.preventDefault();
          if (err || !pw || pw !== pw2) return;
          setBusy(true);
          try {
            // Show the recovery key BEFORE entering the app
            const rk = await setupVault(pw);
            setPw("");
            setPw2("");
            setRecovery(rk);
          } catch (e2) {
            toast.error((e2 as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h1 className="text-lg font-semibold">{t("createVault")}</h1>
        <p className="mb-5 mt-1 text-[13px] leading-relaxed text-muted">{t("createVaultDesc")}</p>
        <Label>{t("masterPassword")}</Label>
        <PasswordField value={pw} onChange={setPw} autoFocus autoComplete="new-password" />
        <Strength pw={pw} />
        <Label className="mt-4">{t("confirmPassword")}</Label>
        <PasswordField value={pw2} onChange={setPw2} autoComplete="new-password" />
        {err && <p className="mt-2 text-xs text-danger">{err}</p>}
        <Button type="submit" variant="primary" size="lg" className="mt-5 w-full" loading={busy} disabled={!!err || !pw || pw !== pw2}>
          <ShieldCheck className="h-4 w-4" /> {t("createVault")}
        </Button>
      </form>
    </Shell>
  );
}

const ATTEMPT_KEY = "av-unlock-attempts"; // count + timestamp only (non-secret)

export function UnlockScreen() {
  const { unlock, recover, t, mode, signOut, session } = useVault();
  const [pw, setPw] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [wait, setWait] = React.useState(0);
  const [recoverMode, setRecoverMode] = React.useState(false);
  const [rk, setRk] = React.useState("");
  const [np, setNp] = React.useState("");

  React.useEffect(() => {
    const tick = () => {
      try {
        const a = JSON.parse(sessionStorage.getItem(ATTEMPT_KEY) ?? "null") as { n: number; until: number } | null;
        setWait(a ? Math.max(0, Math.ceil((a.until - Date.now()) / 1000)) : 0);
      } catch {
        setWait(0);
      }
    };
    tick();
    const iv = setInterval(tick, 500);
    return () => clearInterval(iv);
  }, []);

  const fail = () => {
    let a = { n: 0, until: 0 };
    try {
      a = JSON.parse(sessionStorage.getItem(ATTEMPT_KEY) ?? "null") ?? a;
    } catch {}
    a.n++;
    a.until = a.n >= 3 ? Date.now() + Math.min(300, 2 ** (a.n - 2) * 5) * 1000 : 0;
    sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify(a));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (wait > 0 || !pw) return;
    setBusy(true);
    try {
      await unlock(pw);
      sessionStorage.removeItem(ATTEMPT_KEY);
    } catch (err) {
      if (err instanceof WrongPasswordError) {
        fail();
        toast.error(t("wrongPassword"));
      } else toast.error((err as Error).message);
      setPw("");
    } finally {
      setBusy(false);
    }
  };

  if (recoverMode) {
    return (
      <Shell>
        <form
          className="rounded-2xl bg-surface p-6 shadow-pop"
          onSubmit={async (e) => {
            e.preventDefault();
            if (np.length < 10) return toast.error(t("passwordTooShort"));
            setBusy(true);
            try {
              await recover(rk, np);
              toast.success(t("saved"));
            } catch {
              toast.error(t("wrongPassword"));
            } finally {
              setBusy(false);
            }
          }}
        >
          <h1 className="mb-4 text-lg font-semibold">{t("useRecoveryKey")}</h1>
          <Label>{t("recoveryKey")}</Label>
          <Input value={rk} onChange={(e) => setRk(e.target.value)} placeholder="XXXX-XXXX-…" className="h-11 font-mono" autoFocus spellCheck={false} />
          <Label className="mt-4">{t("newMasterPassword")}</Label>
          <PasswordField value={np} onChange={setNp} autoComplete="new-password" />
          <Strength pw={np} />
          <Button type="submit" variant="primary" size="lg" className="mt-5 w-full" loading={busy}>{t("save")}</Button>
          <Button type="button" variant="ghost" className="mt-2 w-full" onClick={() => setRecoverMode(false)}>{t("back")}</Button>
        </form>
      </Shell>
    );
  }

  return (
    <Shell>
      <form onSubmit={submit} className="rounded-2xl bg-surface p-6 shadow-pop">
        <div className="mb-1 flex items-center gap-2 text-lg font-semibold"><Lock className="h-4 w-4 text-accent" />{t("unlock")}</div>
        <p className="mb-5 text-[13px] text-muted">{t("unlockDesc")}</p>
        {session?.user.email && <p className="-mt-3 mb-4 text-xs text-muted">{session.user.email}</p>}
        <PasswordField value={pw} onChange={setPw} autoFocus placeholder={t("masterPassword")} autoComplete="current-password" id="master" />
        {wait > 0 && <p className="mt-2 text-xs text-warning">{t("tooManyAttempts", { s: wait })}</p>}
        <Button type="submit" variant="primary" size="lg" className="mt-4 w-full" loading={busy} disabled={wait > 0 || !pw}>
          {busy ? t("unlocking") : t("unlock")}
        </Button>
        <div className="mt-3 flex justify-between text-xs">
          <button type="button" className="text-muted hover:text-fg" onClick={() => setRecoverMode(true)}>{t("forgotPassword")}</button>
          {mode === "supabase" && <button type="button" className="text-muted hover:text-fg" onClick={() => signOut()}>{t("signOut")}</button>}
        </div>
      </form>
    </Shell>
  );
}

export function AuthScreen() {
  const { t, session } = useVault();
  const sb = getSupabase()!;
  const [tab, setTab] = React.useState<"in" | "up">("in");
  const [email, setEmail] = React.useState("");
  const [pw, setPw] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [code, setCode] = React.useState("");
  const needsMfa = !!session; // signed in but AAL2 required

  if (needsMfa) {
    return (
      <Shell>
        <form
          className="rounded-2xl bg-surface p-6 shadow-pop"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const f = await sb.auth.mfa.listFactors();
              const factor = f.data?.totp.find((x) => x.status === "verified");
              if (!factor) throw new Error("No MFA factor");
              const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
              if (error) throw error;
            } catch (err) {
              toast.error((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="mb-4 flex items-center gap-2 text-lg font-semibold"><ShieldCheck className="h-4 w-4 text-accent" />MFA</div>
          <Label>{t("mfaCode")}</Label>
          <Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" className="h-11 text-center font-mono text-lg tracking-[0.4em]" autoFocus />
          <Button type="submit" variant="primary" size="lg" className="mt-4 w-full" loading={busy} disabled={code.length !== 6}>{t("verify")}</Button>
          <Button type="button" variant="ghost" className="mt-2 w-full" onClick={() => sb.auth.signOut()}>{t("signOut")}</Button>
        </form>
      </Shell>
    );
  }

  return (
    <Shell>
      <form
        className="rounded-2xl bg-surface p-6 shadow-pop"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            if (tab === "in") {
              const { error } = await sb.auth.signInWithPassword({ email, password: pw });
              if (error) throw error;
            } else {
              const { data, error } = await sb.auth.signUp({ email, password: pw });
              if (error) throw error;
              if (!data.session) toast.success(t("checkEmail"));
            }
          } catch (err) {
            toast.error((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="mb-5 grid grid-cols-2 rounded-lg bg-bg p-1 ring-1 ring-border">
          {(["in", "up"] as const).map((k) => (
            <button key={k} type="button" onClick={() => setTab(k)} className={cn("h-8 rounded-md text-[13px] font-medium transition", tab === k ? "bg-elevated text-fg shadow-sm" : "text-muted")}>
              {k === "in" ? t("signIn") : t("signUp")}
            </button>
          ))}
        </div>
        <Label>{t("email")}</Label>
        <div className="relative">
          <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="h-11 pl-9" autoComplete="email" />
        </div>
        <Label className="mt-4">{t("accountPassword")}</Label>
        <PasswordField value={pw} onChange={setPw} autoComplete={tab === "in" ? "current-password" : "new-password"} />
        <Button type="submit" variant="primary" size="lg" className="mt-5 w-full" loading={busy}>{tab === "in" ? t("signIn") : t("signUp")}</Button>
      </form>
    </Shell>
  );
}

export function LoadingScreen() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-accent border-t-transparent" />
    </div>
  );
}
