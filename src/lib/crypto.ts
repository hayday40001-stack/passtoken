/**
 * Client-side envelope encryption using only the Web Crypto API (no custom crypto).
 *
 *  master password --PBKDF2-SHA256 (600k)--> KEK (AES-256-GCM, non-extractable)
 *  random 64-byte vault key material, wrapped by KEK and stored as ciphertext
 *     bytes  0..31 -> data key  (AES-256-GCM)  encrypts each password, AAD = account UUID
 *     bytes 32..63 -> mac key   (HMAC-SHA-256)  keyed fingerprint for duplicate detection
 *  An optional recovery key (random 160-bit, shown once) wraps the same material.
 *
 * The master password, KEK and unwrapped keys never leave the browser and are only
 * held in memory (CryptoKey objects are non-extractable).
 */
import type { KeyStoreRecord } from "./types";

export const PBKDF2_ITERATIONS = 600_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

function subtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle) throw new Error("Web Crypto API unavailable (HTTPS required)");
  return c.subtle;
}

export function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  globalThis.crypto.getRandomValues(b);
  return b;
}

export function toB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
const buf = (u: Uint8Array) => u as unknown as BufferSource;

export interface VaultKeys {
  dataKey: CryptoKey;
  macKey: CryptoKey;
}

async function deriveKek(secret: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey("raw", enc.encode(secret.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: buf(salt), iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function aesEncrypt(key: CryptoKey, plain: Uint8Array, aad?: Uint8Array): Promise<string> {
  const iv = randomBytes(12);
  const params: AesGcmParams = { name: "AES-GCM", iv: buf(iv) };
  if (aad) params.additionalData = buf(aad);
  const ct = new Uint8Array(await subtle().encrypt(params, key, buf(plain)));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv, 0);
  out.set(ct, 12);
  return toB64(out);
}

async function aesDecrypt(key: CryptoKey, payload: string, aad?: Uint8Array): Promise<Uint8Array> {
  const raw = fromB64(payload);
  if (raw.length < 12 + 16) throw new Error("Ciphertext too short");
  const params: AesGcmParams = { name: "AES-GCM", iv: buf(raw.subarray(0, 12)) };
  if (aad) params.additionalData = buf(aad);
  return new Uint8Array(await subtle().decrypt(params, key, buf(raw.subarray(12))));
}

async function importMaterial(material: Uint8Array): Promise<VaultKeys> {
  const dataKey = await subtle().importKey("raw", buf(material.slice(0, 32)), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  const macKey = await subtle().importKey("raw", buf(material.slice(32, 64)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  material.fill(0);
  return { dataKey, macKey };
}

/** Generates a human-friendly recovery key: 32 chars Crockford base32 in groups of 4. */
export function generateRecoveryKey(): string {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const bytes = randomBytes(20);
  let bits = 0, value = 0, out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out.match(/.{4}/g)!.join("-");
}
export const normalizeRecoveryKey = (k: string) => k.toUpperCase().replace(/[^0-9A-Z]/g, "");

export async function createKeyStore(
  masterPassword: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<{ record: KeyStoreRecord; keys: VaultKeys; recoveryKey: string }> {
  const material = randomBytes(64);
  const salt = randomBytes(16);
  const kek = await deriveKek(masterPassword, salt, iterations);
  const wrappedKey = await aesEncrypt(kek, material, enc.encode("vault-key-v1"));
  const recoveryKey = generateRecoveryKey();
  const rSalt = randomBytes(16);
  const rKek = await deriveKek(normalizeRecoveryKey(recoveryKey), rSalt, iterations);
  const recoveryWrappedKey = await aesEncrypt(rKek, material, enc.encode("vault-key-v1"));
  const keys = await importMaterial(material);
  return {
    record: {
      kdf: "PBKDF2-SHA256",
      iterations,
      salt: toB64(salt),
      wrappedKey,
      recoverySalt: toB64(rSalt),
      recoveryWrappedKey,
      version: 1,
    },
    keys,
    recoveryKey,
  };
}

export class WrongPasswordError extends Error {
  constructor() {
    super("Incorrect master password");
  }
}

async function unwrapMaterial(secret: string, salt: string, wrapped: string, iterations: number): Promise<Uint8Array> {
  const kek = await deriveKek(secret, fromB64(salt), iterations);
  try {
    return await aesDecrypt(kek, wrapped, enc.encode("vault-key-v1"));
  } catch {
    throw new WrongPasswordError();
  }
}

export async function unlockKeyStore(record: KeyStoreRecord, masterPassword: string): Promise<VaultKeys> {
  return importMaterial(await unwrapMaterial(masterPassword, record.salt, record.wrappedKey, record.iterations));
}

/** Verifies the master password without replacing in-memory keys (used for re-auth before export). */
export async function verifyMasterPassword(record: KeyStoreRecord, masterPassword: string): Promise<boolean> {
  try {
    const m = await unwrapMaterial(masterPassword, record.salt, record.wrappedKey, record.iterations);
    m.fill(0);
    return true;
  } catch {
    return false;
  }
}

/** Re-wraps the vault key under a new master password. Needs either the old password or the recovery key. */
export async function rewrapKeyStore(
  record: KeyStoreRecord,
  secret: { masterPassword: string } | { recoveryKey: string },
  newMasterPassword: string,
): Promise<{ record: KeyStoreRecord; keys: VaultKeys }> {
  let material: Uint8Array;
  if ("masterPassword" in secret) {
    material = await unwrapMaterial(secret.masterPassword, record.salt, record.wrappedKey, record.iterations);
  } else {
    if (!record.recoverySalt || !record.recoveryWrappedKey) throw new Error("No recovery key configured");
    material = await unwrapMaterial(normalizeRecoveryKey(secret.recoveryKey), record.recoverySalt, record.recoveryWrappedKey, record.iterations);
  }
  const salt = randomBytes(16);
  const kek = await deriveKek(newMasterPassword, salt, record.iterations);
  const wrappedKey = await aesEncrypt(kek, material, enc.encode("vault-key-v1"));
  const keys = await importMaterial(material);
  return { record: { ...record, salt: toB64(salt), wrappedKey, version: record.version + 1 }, keys };
}

/** Encrypts one account password. The account UUID is bound as AAD so ciphertexts can't be swapped between rows. */
export async function encryptSecret(keys: VaultKeys, plaintext: string, accountId: string): Promise<string> {
  return aesEncrypt(keys.dataKey, enc.encode(plaintext), enc.encode(accountId));
}
export async function decryptSecret(keys: VaultKeys, payload: string, accountId: string): Promise<string> {
  return dec.decode(await aesDecrypt(keys.dataKey, payload, enc.encode(accountId)));
}
export async function fingerprint(keys: VaultKeys, plaintext: string): Promise<string> {
  return toHex(await subtle().sign("HMAC", keys.macKey, enc.encode(plaintext)));
}

// ---------- Password-based encryption for backup files ----------
export interface EncryptedBlob {
  format: "account-vault-backup";
  version: 1;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  payload: string; // base64(iv|ciphertext)
  sha256: string; // integrity hash of the plaintext JSON (also covered by GCM tag)
  createdAt: string;
}

export async function sha256Hex(text: string): Promise<string> {
  return toHex(await subtle().digest("SHA-256", enc.encode(text)));
}

export async function encryptWithPassword(password: string, plaintext: string, iterations = PBKDF2_ITERATIONS): Promise<EncryptedBlob> {
  const salt = randomBytes(16);
  const key = await deriveKek(password, salt, iterations);
  return {
    format: "account-vault-backup",
    version: 1,
    kdf: "PBKDF2-SHA256",
    iterations,
    salt: toB64(salt),
    payload: await aesEncrypt(key, enc.encode(plaintext), enc.encode("backup-v1")),
    sha256: await sha256Hex(plaintext),
    createdAt: new Date().toISOString(),
  };
}

export async function decryptWithPassword(password: string, blob: EncryptedBlob): Promise<string> {
  if (blob.format !== "account-vault-backup" || blob.version !== 1) throw new Error("Unsupported backup format");
  const key = await deriveKek(password, fromB64(blob.salt), blob.iterations);
  let text: string;
  try {
    text = dec.decode(await aesDecrypt(key, blob.payload, enc.encode("backup-v1")));
  } catch {
    throw new WrongPasswordError();
  }
  if ((await sha256Hex(text)) !== blob.sha256) throw new Error("Backup integrity check failed");
  return text;
}

// ---------- Whole-vault snapshot sealing (used by cloud sync) ----------
export async function sealBytes(keys: VaultKeys, plain: Uint8Array, aad: string): Promise<string> {
  return aesEncrypt(keys.dataKey, plain, enc.encode(aad));
}
export async function openBytes(keys: VaultKeys, payload: string, aad: string): Promise<Uint8Array> {
  return aesDecrypt(keys.dataKey, payload, enc.encode(aad));
}
