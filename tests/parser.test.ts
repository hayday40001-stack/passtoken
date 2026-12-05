import { describe, it, expect } from "vitest";
import { parseImport, validateRow } from "@/lib/parser";

const ok = (input: string) => parseImport(input).rows.filter((r) => r.state === "ok").map((r) => [r.seqNo, r.loginId, r.password]);

describe("parseImport — the 7 required formats", () => {
  it("1: seq,id,pass", () => expect(ok("4782,68762186912,example_password_01")).toEqual([["4782", "68762186912", "example_password_01"]]));
  it("2: id,pass", () => expect(ok("73057845855,example_password_02")).toEqual([[null, "73057845855", "example_password_02"]]));
  it("3: short seq,id,pass", () => expect(ok("69,25814590613,example_password_03")).toEqual([["69", "25814590613", "example_password_03"]]));
  it("4: id pass (space)", () => expect(ok("68762186912 example_password_01")).toEqual([[null, "68762186912", "example_password_01"]]));
  it("5: labelled two lines with hyphen ID", () =>
    expect(ok("ID : 11-41680370\nPass : example_password_04")).toEqual([[null, "11-41680370", "example_password_04"]]));
  it("6: seq id pass (space)", () => expect(ok("121 68762186912 example_password_01")).toEqual([["121", "68762186912", "example_password_01"]]));
  it("7: labelled two lines", () => expect(ok("ID : 16-40336900\nPass : example_password_05")).toEqual([[null, "16-40336900", "example_password_05"]]));
});

describe("parseImport — robustness", () => {
  it("handles all formats mixed in one paste with noise", () => {
    const input = [
      "4782,68762186912,example_password_01",
      "",
      "73057845855,example_password_02",
      "-----------",
      "69,25814590613,example_password_03",
      "68762186913 example_password_06",
      "ID : 11-41680370",
      "Pass : example_password_04",
      "121\t68762186914\texample_password_07",
      "=====",
      "ID : 16-40336900",
      "Pass : example_password_05",
    ].join("\r\n");
    const r = parseImport(input);
    expect(r.stats).toMatchObject({ ok: 7, invalid: 0, ambiguous: 0 });
    expect(r.rows.map((x) => x.loginId)).toEqual(["68762186912", "73057845855", "25814590613", "68762186913", "11-41680370", "68762186914", "16-40336900"]);
  });

  it("never treats the sequence number as the ID", () => {
    const rows = parseImport("1,00123456789,pw1\n2,00123456790,pw2").rows;
    expect(rows.map((r) => r.loginId)).toEqual(["00123456789", "00123456790"]);
    expect(rows.map((r) => r.seqNo)).toEqual(["1", "2"]);
  });

  it("keeps leading zeros and exact characters", () => {
    const r = parseImport("000123 P@ss:Wörd'01").rows[0];
    expect(r.loginId).toBe("000123");
    expect(r.password).toBe("P@ss:Wörd'01");
  });

  it("supports one-line labelled format and Thai labels", () => {
    expect(ok("ID: abc123 Pass: x1")).toEqual([[null, "abc123", "x1"]]);
    expect(ok("ไอดี : 555\nรหัส : zz9")).toEqual([[null, "555", "zz9"]]);
  });

  it("does not mistake IDs starting with 'id' for labels", () => {
    expect(ok("idol123 pass123")).toEqual([[null, "idol123", "pass123"]]);
  });

  it("supports newline-separated values (id/pass blocks)", () => {
    expect(ok("68762186912\nexample_password_01\n\n73057845855\nexample_password_02")).toEqual([
      [null, "68762186912", "example_password_01"],
      [null, "73057845855", "example_password_02"],
    ]);
  });

  it("supports seq/id/pass newline triples", () => {
    expect(ok("1\n68762186912\npw1\n2\n68762186913\npw2")).toEqual([
      ["1", "68762186912", "pw1"],
      ["2", "68762186913", "pw2"],
    ]);
  });

  it("supports CSV with header and quoted fields", () => {
    expect(ok('id,password\n"0012","a,b"\n0013,"say ""hi"""')).toEqual([
      [null, "0012", "a,b"],
      [null, "0013", 'say "hi"'],
    ]);
  });

  it("supports list prefixes like '12. id pass'", () => {
    expect(ok("12. 68762186912 pw")).toEqual([["12", "68762186912", "pw"]]);
  });

  it("flags truly ambiguous rows for confirmation", () => {
    const r = parseImport("abc def ghi").rows[0];
    expect(r.state).toBe("ambiguous");
    expect(r.alternatives?.length).toBeGreaterThan(1);
  });

  it("resolves ambiguity with the batch ID profile", () => {
    const input = ["68762186911 pw1", "68762186912 pw2", "68762186913 pw3", "12345678901 68762186914 pw4"].join("\n");
    const r = parseImport(input);
    const last = r.rows.at(-1)!;
    // first token is same length as the ID so it can't be assumed a seq; the profile decides
    expect(r.idProfile?.shape).toBe("#11");
    expect(last.state).toBe("ambiguous"); // both columns match the profile -> still ask the user
    const r2 = parseImport(["68762186911 pw1", "68762186912 pw2", "68762186913 pw3", "12345678 68762186914 pw4"].join("\n"));
    expect(r2.rows.at(-1)).toMatchObject({ state: "ok", seqNo: "12345678", loginId: "68762186914", password: "pw4" });
  });

  it("reports invalid rows (unpaired / missing password)", () => {
    const r = parseImport("ID : 999\n\nlonely");
    expect(r.stats.invalid).toBe(2);
  });

  it("validateRow re-checks an edited row", () => {
    const r = parseImport("lonely").rows[0];
    r.password = "fixed";
    expect(validateRow(r).state).toBe("ok");
  });

  it("parses 10,000 rows quickly", () => {
    const lines = Array.from({ length: 10000 }, (_, i) => `${i + 1},${String(68700000000 + i)},pw_${i}`).join("\n");
    const t = performance.now();
    const r = parseImport(lines);
    const ms = performance.now() - t;
    expect(r.stats.ok).toBe(10000);
    expect(ms).toBeLessThan(1500);
  });
});
