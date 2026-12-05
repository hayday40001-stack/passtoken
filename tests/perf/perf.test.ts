import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { LocalRepo } from "@/lib/repo/local";
import { createKeyStore } from "@/lib/crypto";
import { VaultService } from "@/lib/vault-service";
import { parseImport } from "@/lib/parser";
import { filterAccounts, paginate } from "@/lib/query";
import type { AccountMeta } from "@/lib/types";

describe("performance", () => {
  it("imports 10,000 rows (parse + HMAC + encrypt + store)", async () => {
    const repo = new LocalRepo("perf-import");
    const { record, keys } = await createKeyStore("pw", 1000);
    await repo.saveKeyStore(record);
    const svc = new VaultService(repo, keys);
    const text = Array.from({ length: 10000 }, (_, i) => `${i + 1},${String(68700000000 + i)},example_password_${i}`).join("\n");
    const t0 = performance.now();
    const parsed = parseImport(text);
    const prep = await svc.prepareImport(parsed.rows, null);
    const res = await svc.commitImport(prep, { folderId: null, status: "ready", tags: [], source: "paste", actions: new Map(), confirmOverwrite: false });
    const ms = performance.now() - t0;
    console.log(`10k import: ${ms.toFixed(0)} ms`);
    expect(res.inserted).toBe(10000);
    expect(ms).toBeLessThan(30000);
  });

  it("queries 100,000 rows: filter + sort + page, search", () => {
    const base = Date.parse("2026-01-01T00:00:00Z");
    const rows: AccountMeta[] = Array.from({ length: 100_000 }, (_, i) => ({
      id: `id-${i}`, folderId: `f${i % 20}`, seqNo: String(i), loginId: String(68700000000 + (i % 99_000)), title: "", status: i % 3 ? "ready" : "sold",
      tags: i % 10 ? [] : ["vip"], notes: "", price: null, favorite: false, soldAt: null, createdAt: new Date(base + i * 1000).toISOString(),
      updatedAt: new Date(base + i * 1000).toISOString(), deletedAt: null, passwordHmac: "h" + (i % 99_000), importBatchId: null,
    }));
    const folders = Array.from({ length: 20 }, (_, i) => ({ id: `f${i}`, name: `Folder ${i}` })) as never;
    let t = performance.now();
    const page = paginate(filterAccounts(rows, { scope: "all", sort: "created_at", dir: "desc", limit: 200 }, folders), null, 200);
    const tAll = performance.now() - t;
    t = performance.now();
    const hits = filterAccounts(rows, { scope: "all", search: "6870009", sort: "login_id", dir: "asc", limit: 200 }, folders);
    const tSearch = performance.now() - t;
    t = performance.now();
    const dup = filterAccounts(rows, { scope: "all", duplicatesOnly: true, status: ["ready"], sort: "created_at", dir: "desc", limit: 200 }, folders);
    const tDup = performance.now() - t;
    console.log(`100k: list ${tAll.toFixed(0)}ms, search ${tSearch.toFixed(0)}ms (${hits.length} hits), dup+status ${tDup.toFixed(0)}ms`);
    expect(page.rows).toHaveLength(200);
    expect(hits.length).toBe(9000);
    expect(tAll).toBeLessThan(1000);
    expect(tSearch).toBeLessThan(1000);
    expect(dup.length).toBeGreaterThan(0);
  });
});
