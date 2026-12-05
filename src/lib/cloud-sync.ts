/**
 * Encrypted cloud sync for the hosted (artifact) build.
 * The whole local vault is gzipped, encrypted with the vault data key (AES-256-GCM)
 * and stored as chunks in the page's per-user private storage. The server only
 * ever holds ciphertext plus the wrapped key store (which needs the master password).
 * Concurrent devices are reconciled by a per-record merge (newest updatedAt wins).
 */
import type { LocalRepo, LocalState } from "./repo/local";
import type { VaultService } from "./vault-service";
import type { KeyStoreRecord } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = any;
const CHUNK = 200_000; // base64 chars per doc
const AAD = "cloud-snapshot-v1";

interface Manifest {
  v: number;
  n: number;
  keystore: KeyStoreRecord;
  updatedAt: string;
  device: string;
}

async function gzip(text: string): Promise<Uint8Array> {
  const data = new TextEncoder().encode(text);
  if (typeof CompressionStream === "undefined") return data;
  const cs = new Blob([data]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(cs).arrayBuffer());
}
async function gunzip(bytes: Uint8Array): Promise<string> {
  const isGz = bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!isGz) return new TextDecoder().decode(bytes);
  const ds = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new TextDecoder().decode(await new Response(ds).arrayBuffer());
}

export type SyncStatus = "off" | "idle" | "syncing" | "error" | "synced";

export class CloudSync {
  private db: Db = null;
  private base = "";
  private localV = 0;
  private device = Math.random().toString(36).slice(2, 10);
  status: SyncStatus = "off";
  lastSyncedAt: string | null = null;
  onStatus?: (s: SyncStatus) => void;

  private set(s: SyncStatus) {
    this.status = s;
    this.onStatus?.(s);
  }

  /** Resolves within ~10 s; returns false when cloud storage isn't available in this view. */
  async init(): Promise<boolean> {
    const c = (globalThis as any).claude;
    if (!c?.use) return false;
    try {
      const [db, user] = await Promise.all([c.use("db"), c.use("user")]);
      if (!db || !user) return false;
      const id = await user.id();
      if (!id) return false;
      this.db = db;
      this.base = `data/users/${id}`;
      try {
        this.localV = Number(localStorage.getItem("av-sync-v") ?? 0); // version counter only
      } catch {}
      this.set("idle");
      return true;
    } catch {
      return false;
    }
  }

  private doc(name: string) {
    return this.db.collection(this.base).doc(name);
  }

  async manifest(): Promise<Manifest | null> {
    if (!this.db) return null;
    const snap = await this.doc("manifest").get();
    const d = snap && (typeof snap.data === "function" ? snap.data() : snap.data ?? snap);
    return d && typeof d.v === "number" ? (d as Manifest) : null;
  }

  private remember(v: number) {
    this.localV = v;
    try {
      localStorage.setItem("av-sync-v", String(v));
    } catch {}
  }

  async pull(svc: VaultService, repo: LocalRepo): Promise<boolean> {
    const m = await this.manifest();
    if (!m || m.v <= this.localV) return false;
    const parts: string[] = [];
    for (let i = 0; i < m.n; i++) {
      const s = await this.doc(`chunk-${m.v % 2}-${i}`).get();
      const d = s && (typeof s.data === "function" ? s.data() : s.data ?? s);
      if (!d || typeof d.d !== "string") throw new Error("Cloud snapshot incomplete");
      parts.push(d.d);
    }
    const bytes = await svc.open(parts.join(""), AAD);
    const state = JSON.parse(await gunzip(bytes)) as LocalState;
    const changed = await repo.mergeState(state);
    if (m.keystore && (await repo.getKeyStore())?.version !== m.keystore.version && m.keystore.version > ((await repo.getKeyStore())?.version ?? 0)) {
      await repo.saveKeyStore(m.keystore);
    }
    this.remember(m.v);
    return changed;
  }

  async push(svc: VaultService, repo: LocalRepo): Promise<void> {
    if (!this.db) return;
    this.set("syncing");
    try {
      // merge anything newer from other devices first
      await this.pull(svc, repo);
      const state = await repo.exportState();
      const sealed = await svc.seal(await gzip(JSON.stringify(state)), AAD);
      const v = Math.max(this.localV, (await this.manifest())?.v ?? 0) + 1;
      const chunks: string[] = [];
      for (let i = 0; i < sealed.length; i += CHUNK) chunks.push(sealed.slice(i, i + CHUNK));
      // write into the alternate slot so a half-finished upload never corrupts the live snapshot
      for (let i = 0; i < chunks.length; i++) await this.doc(`chunk-${v % 2}-${i}`).set({ d: chunks[i] });
      const ks = await repo.getKeyStore();
      if (!ks) throw new Error("No key store");
      await this.doc("manifest").set({ v, n: chunks.length, keystore: ks, updatedAt: new Date().toISOString(), device: this.device } satisfies Manifest);
      this.remember(v);
      this.lastSyncedAt = new Date().toISOString();
      this.set("synced");
    } catch (e) {
      console.error(e);
      this.set("error");
      throw e;
    }
  }
}
