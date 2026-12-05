import { describe, it, expect } from "vitest";
import { detectDuplicates, allowedActions, defaultAction } from "@/lib/duplicates";
import { formatItems, toCSV } from "@/lib/formatter";

describe("detectDuplicates", () => {
  const existing = [
    { id: "e1", loginId: "111", folderId: "F1", passwordHmac: "h1" },
    { id: "e2", loginId: "222", folderId: "F2", passwordHmac: "h2" },
    { id: "e3", loginId: "333", folderId: "F2", passwordHmac: "h3" },
  ];
  const rows = [
    { key: "a", loginId: "111", hmac: "h1" }, // exact, same folder
    { key: "b", loginId: "222", hmac: "h2" }, // exact, other folder
    { key: "c", loginId: "333", hmac: "zz" }, // id conflict
    { key: "d", loginId: "444", hmac: "h4" }, // new
    { key: "e", loginId: "444", hmac: "h4" }, // in-batch exact
    { key: "f", loginId: "444", hmac: "h5" }, // in-batch id
  ];
  const d = detectDuplicates(rows, existing, "F1");
  it("classifies every kind", () => {
    expect(d.get("a")?.kind).toBe("exact_same_folder");
    expect(d.get("b")?.kind).toBe("exact_other_folder");
    expect(d.get("b")?.existing[0].folderId).toBe("F2");
    expect(d.get("c")?.kind).toBe("id_conflict");
    expect(d.has("d")).toBe(false);
    expect(d.get("e")).toMatchObject({ kind: "in_batch_exact", firstRowKey: "d" });
    expect(d.get("f")?.kind).toBe("in_batch_id");
  });
  it("never defaults to overwriting", () => {
    expect(defaultAction()).toBe("skip");
    expect(allowedActions("id_conflict")).toContain("update_existing");
    expect(allowedActions("exact_same_folder")).not.toContain("update_existing");
  });
});

describe("formatItems", () => {
  const items = [
    { seqNo: "7", loginId: "001", password: "p1" },
    { seqNo: "8", loginId: "002", password: "p2" },
  ];
  it("A/B/C/D presets", () => {
    expect(formatItems(items, { preset: "A" })).toBe("001 p1\n002 p2");
    expect(formatItems(items, { preset: "B" })).toBe("001,p1\n002,p2");
    expect(formatItems(items, { preset: "C", startSeq: 121 })).toBe("121 001 p1\n122 002 p2");
    expect(formatItems(items, { preset: "D" })).toBe("ID : 001\nPass : p1\n\nID : 002\nPass : p2");
  });
  it("padding, header, original seq, custom template", () => {
    expect(formatItems(items, { preset: "C", padWidth: 3, header: "พร้อมขาย" })).toBe("พร้อมขาย\n\n001 001 p1\n002 002 p2");
    expect(formatItems(items, { preset: "C", useOriginalSeq: true })).toBe("7 001 p1\n8 002 p2");
    expect(formatItems(items, { preset: "F", template: "#{n} {id}/{pass}" })).toBe("#1 001/p1\n#2 002/p2");
  });
  it("omits passwords when not included", () => {
    expect(formatItems(items, { preset: "B", includePassword: false })).toBe("001\n002");
  });
  it("sale post preset", () => {
    expect(formatItems(items, { preset: "E", includePassword: false, saleHeader: "พร้อมขาย" })).toBe("พร้อมขาย 2 ไอดี\n\n1) 001\n2) 002");
  });
  it("CSV escapes and blocks formula injection, keeps leading zeros as text", () => {
    const csv = toCSV([{ seqNo: null, loginId: "007", title: "=HYPERLINK(1)", folder: "a,b", status: "ready", tags: [], notes: "", price: null, createdAt: "", soldAt: null }], false);
    expect(csv).toContain("007");
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csv).toContain('"a,b"');
    expect(csv).not.toContain("password");
  });
});
