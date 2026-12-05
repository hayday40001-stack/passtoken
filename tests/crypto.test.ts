import { describe, it, expect } from "vitest";
import {
  createKeyStore, unlockKeyStore, encryptSecret, decryptSecret, fingerprint, rewrapKeyStore,
  verifyMasterPassword, WrongPasswordError, encryptWithPassword, decryptWithPassword,
} from "@/lib/crypto";

const IT = 1000; // low iteration count for test speed only (production = 600k)

describe("envelope encryption", () => {
  it("round-trips secrets and never stores plaintext", async () => {
    const { record, keys } = await createKeyStore("correct horse", IT);
    expect(JSON.stringify(record)).not.toContain("correct horse");
    const ct = await encryptSecret(keys, "example_password_01", "acc-1");
    expect(ct).not.toContain("example_password_01");
    expect(await decryptSecret(keys, ct, "acc-1")).toBe("example_password_01");
    const keys2 = await unlockKeyStore(record, "correct horse");
    expect(await decryptSecret(keys2, ct, "acc-1")).toBe("example_password_01");
  });

  it("uses a fresh IV per encryption", async () => {
    const { keys } = await createKeyStore("pw", IT);
    expect(await encryptSecret(keys, "x", "a")).not.toBe(await encryptSecret(keys, "x", "a"));
  });

  it("binds ciphertext to the account id (AAD)", async () => {
    const { keys } = await createKeyStore("pw", IT);
    const ct = await encryptSecret(keys, "secret", "acc-1");
    await expect(decryptSecret(keys, ct, "acc-2")).rejects.toThrow();
  });

  it("rejects a wrong master password", async () => {
    const { record } = await createKeyStore("right", IT);
    await expect(unlockKeyStore(record, "wrong")).rejects.toBeInstanceOf(WrongPasswordError);
    expect(await verifyMasterPassword(record, "wrong")).toBe(false);
    expect(await verifyMasterPassword(record, "right")).toBe(true);
  });

  it("detects tampering", async () => {
    const { keys } = await createKeyStore("pw", IT);
    const ct = await encryptSecret(keys, "secret", "a");
    const bytes = Buffer.from(ct, "base64");
    bytes[bytes.length - 1] ^= 1;
    await expect(decryptSecret(keys, bytes.toString("base64"), "a")).rejects.toThrow();
  });

  it("fingerprints are deterministic per vault and differ between vaults", async () => {
    const a = await createKeyStore("pw", IT);
    const b = await createKeyStore("pw", IT);
    expect(await fingerprint(a.keys, "x")).toBe(await fingerprint(a.keys, "x"));
    expect(await fingerprint(a.keys, "x")).not.toBe(await fingerprint(b.keys, "x"));
  });

  it("changes master password and recovers with the recovery key", async () => {
    const { record, keys, recoveryKey } = await createKeyStore("old", IT);
    const ct = await encryptSecret(keys, "data", "id");
    const changed = await rewrapKeyStore(record, { masterPassword: "old" }, "new");
    await expect(unlockKeyStore(changed.record, "old")).rejects.toThrow();
    expect(await decryptSecret(await unlockKeyStore(changed.record, "new"), ct, "id")).toBe("data");
    const recovered = await rewrapKeyStore(changed.record, { recoveryKey: recoveryKey.toLowerCase() }, "newer");
    expect(await decryptSecret(recovered.keys, ct, "id")).toBe("data");
  });

  it("password-encrypted backup blobs verify integrity", async () => {
    const blob = await encryptWithPassword("bk", '{"a":1}', IT);
    expect(await decryptWithPassword("bk", blob)).toBe('{"a":1}');
    await expect(decryptWithPassword("nope", blob)).rejects.toBeInstanceOf(WrongPasswordError);
    await expect(decryptWithPassword("bk", { ...blob, sha256: "0".repeat(64) })).rejects.toThrow(/integrity/);
  });
});
