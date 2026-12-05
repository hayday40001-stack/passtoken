"use client";
import * as React from "react";
import type { Session } from "@supabase/supabase-js";
import { toast } from "sonner";
import { getSupabase, hasSupabase } from "@/lib/supabase";
import { LocalRepo } from "@/lib/repo/local";
import { SupabaseRepo } from "@/lib/repo/supabase";
import type { VaultRepo } from "@/lib/repo/types";
import { VaultService } from "@/lib/vault-service";
import { createKeyStore, rewrapKeyStore, unlockKeyStore, verifyMasterPassword } from "@/lib/crypto";
import { DEFAULT_SETTINGS, type Folder, type KeyStoreRecord, type UserSettings } from "@/lib/types";
import { translate, type I18nKey } from "@/lib/i18n";
import { CloudSync, type SyncStatus } from "@/lib/cloud-sync";

export const isArtifact = process.env.NEXT_PUBLIC_ARTIFACT === "1";

type Phase = "loading" | "signed-out" | "setup" | "locked" | "unlocked";

interface VaultCtx {
  mode: "supabase" | "local";
  phase: Phase;
  session: Session | null;
  repo: VaultRepo | null;
  svc: VaultService | null;
  settings: UserSettings;
  updateSettings: (patch: Partial<UserSettings>) => Promise<void>;
  folders: Folder[];
  folderCounts: Map<string | null, number>;
  refreshFolders: () => Promise<void>;
  version: number;
  bump: () => void;
  t: (key: I18nKey, vars?: Record<string, string | number>) => string;
  setupVault: (masterPassword: string) => Promise<string>;
  completeSetup: () => void;
  unlock: (masterPassword: string) => Promise<void>;
  recover: (recoveryKey: string, newPassword: string) => Promise<void>;
  changeMasterPassword: (current: string, next: string) => Promise<void>;
  verifyMaster: (pw: string) => Promise<boolean>;
  lock: (reason?: "manual" | "idle") => void;
  signOut: () => Promise<void>;
  sync: { enabled: boolean; status: SyncStatus; lastSyncedAt: string | null };
  syncNow: () => Promise<void>;
  // global UI
  quickImport: boolean;
  setQuickImport: (v: boolean) => void;
  command: boolean;
  setCommand: (v: boolean) => void;
}

const Ctx = React.createContext<VaultCtx | null>(null);
export function useVault() {
  const c = React.useContext(Ctx);
  if (!c) throw new Error("useVault outside provider");
  return c;
}

function applyTheme(theme: UserSettings["theme"]) {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  try {
    localStorage.setItem("av-theme", theme); // non-secret UI preference only
  } catch {}
}

export function VaultProvider({ children }: { children: React.ReactNode }) {
  const mode = hasSupabase ? "supabase" : "local";
  const [phase, setPhase] = React.useState<Phase>("loading");
  const [session, setSession] = React.useState<Session | null>(null);
  const [repo, setRepo] = React.useState<VaultRepo | null>(null);
  const [svc, setSvc] = React.useState<VaultService | null>(null);
  const [keyStore, setKeyStore] = React.useState<KeyStoreRecord | null>(null);
  const [settings, setSettings] = React.useState<UserSettings>(DEFAULT_SETTINGS);
  const [folders, setFolders] = React.useState<Folder[]>([]);
  const [folderCounts, setFolderCounts] = React.useState<Map<string | null, number>>(new Map());
  const [version, setVersion] = React.useState(0);
  const [quickImport, setQuickImport] = React.useState(false);
  const [command, setCommand] = React.useState(false);
  const bump = React.useCallback(() => setVersion((v) => v + 1), []);
  const syncRef = React.useRef<CloudSync | null>(null);
  const [syncStatus, setSyncStatus] = React.useState<SyncStatus>("off");
  const [lastSyncedAt, setLastSyncedAt] = React.useState<string | null>(null);
  const dirty = React.useRef(false);
  const t = React.useCallback((k: I18nKey, vars?: Record<string, string | number>) => translate(settings.language, k, vars), [settings.language]);

  // theme bootstrap
  React.useEffect(() => {
    applyTheme(settings.theme);
    if (settings.theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const fn = () => applyTheme("system");
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, [settings.theme]);
  React.useEffect(() => {
    document.documentElement.lang = settings.language;
  }, [settings.language]);

  // repo + session bootstrap
  const loadRepo = React.useCallback(async (r: VaultRepo) => {
    setRepo(r);
    const [ks, st] = await Promise.all([r.getKeyStore(), r.getSettings()]);
    setKeyStore(ks);
    setSettings({ ...DEFAULT_SETTINGS, ...st });
    setPhase(ks ? "locked" : "setup");
  }, []);

  React.useEffect(() => {
    let unsub: (() => void) | undefined;
    (async () => {
      try {
        if (mode === "local") {
          const local = new LocalRepo();
          if (isArtifact) {
            // Wait (max ~10 s) for encrypted cloud storage so a new device adopts the existing vault
            const sync = new CloudSync();
            sync.onStatus = setSyncStatus;
            if (await sync.init()) {
              syncRef.current = sync;
              const m = await sync.manifest().catch(() => null);
              const localKs = await local.getKeyStore();
              if (m?.keystore && (!localKs || m.keystore.version > localKs.version)) await local.saveKeyStore(m.keystore, { seedFolders: false });
            }
          }
          await loadRepo(local);
          return;
        }
        const sb = getSupabase()!;
        const { data } = await sb.auth.getSession();
        const handle = async (s: Session | null) => {
          setSession(s);
          if (!s) {
            setRepo(null);
            setSvc(null);
            setPhase("signed-out");
            return;
          }
          // Require AAL2 when the user has MFA enrolled
          const aal = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
          if (aal.data && aal.data.nextLevel === "aal2" && aal.data.currentLevel !== "aal2") {
            setPhase("signed-out");
            return;
          }
          await loadRepo(new SupabaseRepo(sb, s.user.id));
        };
        await handle(data.session);
        const sub = sb.auth.onAuthStateChange((evt, s) => {
          if (evt === "SIGNED_IN" || evt === "SIGNED_OUT" || evt === "MFA_CHALLENGE_VERIFIED") void handle(s);
          else setSession(s);
        });
        unsub = () => sub.data.subscription.unsubscribe();
      } catch (e) {
        console.error(e);
        toast.error(String((e as Error).message));
        setPhase(mode === "local" ? "setup" : "signed-out");
      }
    })();
    return () => unsub?.();
  }, [mode, loadRepo]);

  const refreshFolders = React.useCallback(async () => {
    if (!repo) return;
    const [f, c] = await Promise.all([repo.listFolders(), repo.folderCounts()]);
    setFolders(f);
    setFolderCounts(c);
  }, [repo]);

  React.useEffect(() => {
    if (phase === "unlocked") void refreshFolders();
  }, [phase, version, refreshFolders]);

  const finishUnlock = React.useCallback(async (r: VaultRepo, keys: Awaited<ReturnType<typeof unlockKeyStore>>) => {
    const s = new VaultService(r, keys);
    const sync = syncRef.current;
    if (sync && r instanceof LocalRepo) {
      try {
        await sync.pull(s, r);
        setLastSyncedAt(new Date().toISOString());
        setSyncStatus("synced");
      } catch (e) {
        console.error(e);
        setSyncStatus("error");
      }
    }
    setSvc(s);
    setPhase("unlocked");
    r.purgeExpired().catch(() => {});
  }, []);

  const syncNow = React.useCallback(async () => {
    const sync = syncRef.current;
    if (!sync || !svc || !(repo instanceof LocalRepo)) return;
    try {
      await sync.push(svc, repo);
      dirty.current = false;
      setLastSyncedAt(sync.lastSyncedAt);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, [svc, repo]);

  // push encrypted snapshot after changes (debounced); pull periodically
  const firstVersion = React.useRef(true);
  React.useEffect(() => {
    if (phase !== "unlocked" || !syncRef.current) return;
    if (firstVersion.current) { firstVersion.current = false; return; }
    dirty.current = true;
    const h = setTimeout(() => void syncNow(), 2500);
    return () => clearTimeout(h);
  }, [version, phase, syncNow]);
  React.useEffect(() => {
    const sync = syncRef.current;
    if (phase !== "unlocked" || !sync || !svc || !(repo instanceof LocalRepo)) return;
    const pull = async () => {
      if (document.hidden || dirty.current) return;
      try {
        if (await sync.pull(svc, repo)) setVersion((v) => v + 1);
      } catch {}
    };
    const iv = setInterval(pull, 60_000);
    const vis = () => !document.hidden && void pull();
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(iv); document.removeEventListener("visibilitychange", vis); };
  }, [phase, svc, repo]);

  const pendingKeys = React.useRef<Awaited<ReturnType<typeof unlockKeyStore>> | null>(null);
  const setupVault = React.useCallback(async (pw: string) => {
    if (!repo) throw new Error("not ready");
    const { record, keys, recoveryKey } = await createKeyStore(pw);
    await repo.saveKeyStore(record);
    await repo.logActivity({ action: "create", entityType: "vault", entityId: null, count: 0, details: { event: "vault_created" } });
    pendingKeys.current = keys; // enter the app only after the recovery key was acknowledged
    return recoveryKey;
  }, [repo]);
  const completeSetup = React.useCallback(() => {
    if (!repo || !pendingKeys.current) return;
    const keys = pendingKeys.current;
    pendingKeys.current = null;
    void repo.getKeyStore().then((ks) => setKeyStore(ks));
    void finishUnlock(repo, keys).then(() => {
      // publish the new (wrapped) key store so other devices open the same vault
      if (syncRef.current && repo instanceof LocalRepo) syncRef.current.push(new VaultService(repo, keys), repo).catch(() => {});
    });
  }, [repo, finishUnlock]);

  const unlock = React.useCallback(async (pw: string) => {
    if (!repo || !keyStore) throw new Error("not ready");
    const keys = await unlockKeyStore(keyStore, pw);
    await finishUnlock(repo, keys);
  }, [repo, keyStore, finishUnlock]);

  const recover = React.useCallback(async (rk: string, next: string) => {
    if (!repo || !keyStore) throw new Error("not ready");
    const { record, keys } = await rewrapKeyStore(keyStore, { recoveryKey: rk }, next);
    await repo.saveKeyStore(record);
    setKeyStore(record);
    await finishUnlock(repo, keys);
    bump();
  }, [repo, keyStore, finishUnlock, bump]);

  const changeMasterPassword = React.useCallback(async (cur: string, next: string) => {
    if (!repo || !keyStore) throw new Error("not ready");
    const { record, keys } = await rewrapKeyStore(keyStore, { masterPassword: cur }, next);
    await repo.saveKeyStore(record);
    setKeyStore(record);
    setSvc(new VaultService(repo, keys));
    bump();
  }, [repo, keyStore, bump]);

  const verifyMaster = React.useCallback(async (pw: string) => (keyStore ? verifyMasterPassword(keyStore, pw) : false), [keyStore]);

  const lock = React.useCallback((reason: "manual" | "idle" = "manual") => {
    if (dirty.current && svc && syncRef.current && repo instanceof LocalRepo) {
      syncRef.current.push(svc, repo).then(() => (dirty.current = false)).catch(() => {});
    }
    setSvc(null); // drops key references; decrypted values live only in unmounted component state
    setQuickImport(false);
    setCommand(false);
    setPhase((p) => (p === "unlocked" ? "locked" : p));
    if (reason === "idle") toast.message(translate(settings.language, "autoLocked"));
  }, [settings.language, svc, repo]);

  const signOut = React.useCallback(async () => {
    lock();
    await getSupabase()?.auth.signOut();
  }, [lock]);

  // ---- auto-lock on inactivity
  React.useEffect(() => {
    if (phase !== "unlocked" || settings.autoLockMinutes <= 0) return;
    const limit = settings.autoLockMinutes * 60_000;
    let last = Date.now();
    let hiddenAt: number | null = null;
    const touch = () => (last = Date.now());
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const vis = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > limit) lock("idle");
    };
    document.addEventListener("visibilitychange", vis);
    const iv = setInterval(() => Date.now() - last > limit && lock("idle"), 5000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch));
      document.removeEventListener("visibilitychange", vis);
      clearInterval(iv);
    };
  }, [phase, settings.autoLockMinutes, lock]);

  const updateSettings = React.useCallback(async (patch: Partial<UserSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    try {
      await repo?.saveSettings(next);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, [settings, repo]);

  const value: VaultCtx = {
    mode, phase, session, repo, svc, settings, updateSettings, folders, folderCounts, refreshFolders, version, bump, t,
    sync: { enabled: !!syncRef.current, status: syncStatus, lastSyncedAt }, syncNow,
    setupVault, completeSetup, unlock, recover, changeMasterPassword, verifyMaster, lock, signOut, quickImport, setQuickImport, command, setCommand,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
