/**
 * Smart Bulk Import parser — deterministic, offline, no AI services.
 *
 * Supported shapes (mixable in one paste):
 *   seq,id,pass        4782,68762186912,pw
 *   id,pass            73057845855,pw
 *   seq id pass        121 68762186912 pw          (space / tab / ; / | also work)
 *   id pass            68762186912 pw
 *   ID : x / Pass : y  labelled, on two lines or one line
 *   one value per line id\npass  or  seq\nid\npass  (blocks)
 *   CSV with header + quoted fields
 *
 * Guarantees: characters of ID/password are never altered (only surrounding
 * whitespace and wrapping quotes are removed), IDs stay strings (leading zeros kept).
 */

export type RowState = "ok" | "ambiguous" | "invalid";

export interface ParsedRow {
  key: string; // stable row key for the preview table
  line: number; // 1-based line number in the source
  raw: string;
  seqNo: string | null;
  loginId: string;
  password: string;
  title?: string;
  notes?: string;
  state: RowState;
  reason?: string; // machine-readable reason code
  format: string; // detected format label
  alternatives?: Array<{ seqNo: string | null; loginId: string; password: string; label: string }>;
}

export interface ParseResult {
  rows: ParsedRow[];
  stats: { ok: number; ambiguous: number; invalid: number; total: number };
  idProfile: IdProfile | null;
}

interface IdProfile {
  shape: string; // e.g. "D11" or "D2-D8"
  count: number;
}

const ID_LABEL = /^(?:id|user(?:name)?|login|account|acc|ไอดี|ไอดีเกม|ยูส(?:เซอร์)?)\s*[:：=\-]?\s*/i;
const LABEL_ID_LINE = /^(?:id|user(?:name)?|login|account|acc|ไอดี|ไอดีเกม|ยูส(?:เซอร์)?)\s*[:：=]\s*(.+)$/i;
const LABEL_PASS_LINE = /^(?:pass(?:word)?|pwd|pw|รหัส(?:ผ่าน)?|พาส)\s*[:：=]\s*(.+)$/i;
// Both labels must carry a colon/equals so IDs like "idol123" are never mistaken for labels.
const ONE_LINE_LABELLED =
  /^(?:id|user(?:name)?|login|ไอดี)\s*[:：=]\s*(\S+?)\s*(?:[,|/;]\s*|\s+)(?:pass(?:word)?|pwd|pw|รหัส(?:ผ่าน)?|พาส)\s*[:：=]\s*(.+)$/i;
const SEPARATOR_LINE = /^[\s\-=_*#~.|+•·─━]{3,}$/;
const LIST_PREFIX = /^(\d{1,6})\s*[.)\]]\s+/; // "12. " / "12) "
const HEADER_WORDS = /^(no|#|seq|ลำดับ|id|user(name)?|login|ไอดี|pass(word)?|pw|รหัส(ผ่าน)?|title|ชื่อ|note|notes|หมายเหตุ)$/i;

let keyCounter = 0;
const newKey = () => `r${Date.now().toString(36)}${(keyCounter++).toString(36)}`;

function stripQuotes(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && ((t[0] === '"' && t.at(-1) === '"') || (t[0] === "'" && t.at(-1) === "'"))) {
    return t.slice(1, -1).replace(/""/g, '"');
  }
  return t;
}

/** RFC-4180-ish CSV field splitter for one line. */
export function splitCsvLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQ = false;
      } else cur += ch;
    } else if (ch === '"' && cur.trim() === "") {
      inQ = true;
      cur = "";
    } else if (ch === delim) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((f) => f.trim());
}

function detectDelimiter(line: string): string {
  if (line.includes("\t")) return "\t";
  if (line.includes(",")) return ",";
  if (line.includes(";")) return ";";
  if (/\s\|\s|\|/.test(line)) return "|";
  return " ";
}

function tokenize(line: string): { tokens: string[]; delim: string } {
  const delim = detectDelimiter(line);
  let tokens: string[];
  if (delim === " ") tokens = line.trim().split(/\s+/);
  else if (delim === ",") tokens = splitCsvLine(line, ",");
  else tokens = line.split(delim).map((t) => t.trim());
  tokens = tokens.map(stripQuotes).filter((t) => t !== "");
  return { tokens, delim };
}

const isDigits = (s: string) => /^\d+$/.test(s);

/** Shape signature: digit runs -> #<len>, letters -> A, others kept. Used to learn the batch's ID pattern. */
export function shapeOf(s: string): string {
  return s.replace(/[A-Za-z]+/g, "A").replace(/\d+/g, (m) => `#${m.length}`);
}

function looksLikeSeq(token: string, next: string): boolean {
  // A sequence number is short pure digits and clearly shorter than the following ID.
  return isDigits(token) && token.length <= 6 && token.length < next.length;
}

interface Pending {
  line: number;
  raw: string;
  tokens: string[];
  delim: string;
}

function mkRow(p: Omit<ParsedRow, "key">): ParsedRow {
  return { key: newKey(), ...p };
}

export function parseImport(input: string): ParseResult {
  const lines = input.replace(/\r\n?/g, "\n").replace(/ /g, " ").replace(/^﻿/, "").split("\n");
  const rows: ParsedRow[] = [];
  let singles: Pending[] = []; // consecutive one-token lines, resolved as blocks
  let pendingId: { line: number; raw: string; id: string; seq: string | null } | null = null;
  let headerSkipped = false;

  const flushPendingId = () => {
    if (pendingId) {
      rows.push(
        mkRow({ line: pendingId.line, raw: pendingId.raw, seqNo: pendingId.seq, loginId: pendingId.id, password: "", state: "invalid", reason: "missing_password", format: "labelled" }),
      );
      pendingId = null;
    }
  };

  const flushSingles = () => {
    if (!singles.length) return;
    const vals = singles.map((s) => s.tokens[0]);
    const n = vals.length;
    // Try seq/id/pass triples first when every 3rd value looks like a seq number.
    const triple = n % 3 === 0 && vals.every((v, i) => (i % 3 === 0 ? looksLikeSeq(v, vals[i + 1]) : true));
    if (triple) {
      for (let i = 0; i < n; i += 3) {
        rows.push(mkRow({ line: singles[i].line, raw: vals.slice(i, i + 3).join(" / "), seqNo: vals[i], loginId: vals[i + 1], password: vals[i + 2], state: "ok", format: "lines:seq/id/pass" }));
      }
    } else if (n % 2 === 0) {
      for (let i = 0; i < n; i += 2) {
        rows.push(mkRow({ line: singles[i].line, raw: vals.slice(i, i + 2).join(" / "), seqNo: null, loginId: vals[i], password: vals[i + 1], state: "ok", format: "lines:id/pass" }));
      }
    } else {
      for (const s of singles) {
        rows.push(mkRow({ line: s.line, raw: s.raw, seqNo: null, loginId: s.tokens[0], password: "", state: "invalid", reason: "unpaired_value", format: "unknown" }));
      }
    }
    singles = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();

    if (trimmed === "" || SEPARATOR_LINE.test(trimmed)) {
      // blank line / separator is a block boundary
      flushSingles();
      continue;
    }

    // Labelled single line: "ID: x Pass: y"
    let m = trimmed.replace(LIST_PREFIX, "").match(ONE_LINE_LABELLED);
    if (m) {
      flushSingles();
      flushPendingId();
      const seq = trimmed.match(LIST_PREFIX)?.[1] ?? null;
      rows.push(mkRow({ line: lineNo, raw, seqNo: seq, loginId: stripQuotes(m[1]), password: stripQuotes(m[2]), state: "ok", format: "labelled" }));
      continue;
    }

    // Labelled two-line format
    const noPrefix = trimmed.replace(LIST_PREFIX, "");
    m = noPrefix.match(LABEL_ID_LINE);
    if (m && !LABEL_PASS_LINE.test(noPrefix)) {
      flushSingles();
      flushPendingId();
      pendingId = { line: lineNo, raw, id: stripQuotes(m[1]), seq: trimmed.match(LIST_PREFIX)?.[1] ?? null };
      continue;
    }
    m = trimmed.match(LABEL_PASS_LINE);
    if (m) {
      flushSingles();
      if (pendingId) {
        rows.push(mkRow({ line: pendingId.line, raw: `${pendingId.raw}\n${raw}`, seqNo: pendingId.seq, loginId: pendingId.id, password: stripQuotes(m[1]), state: "ok", format: "labelled" }));
        pendingId = null;
      } else {
        rows.push(mkRow({ line: lineNo, raw, seqNo: null, loginId: "", password: stripQuotes(m[1]), state: "invalid", reason: "missing_id", format: "labelled" }));
      }
      continue;
    }
    flushPendingId();

    // Delimited line
    let work = trimmed;
    let listSeq: string | null = null;
    const lp = work.match(LIST_PREFIX);
    if (lp) {
      listSeq = lp[1];
      work = work.slice(lp[0].length);
    }
    const { tokens, delim } = tokenize(work);

    // Header row (first data line only, e.g. "id,password" or "ลำดับ,ไอดี,รหัส")
    if (!headerSkipped && rows.length === 0 && singles.length === 0 && tokens.length >= 2 && tokens.every((t) => HEADER_WORDS.test(t))) {
      headerSkipped = true;
      continue;
    }

    if (tokens.length === 1 && !listSeq) {
      singles.push({ line: lineNo, raw, tokens, delim });
      continue;
    }
    flushSingles();

    const fmtDelim = delim === "\t" ? "tab" : delim === " " ? "space" : delim;
    if (listSeq && tokens.length === 2) {
      rows.push(mkRow({ line: lineNo, raw, seqNo: listSeq, loginId: tokens[0], password: tokens[1], state: "ok", format: `seq.id${fmtDelim}pass` }));
    } else if (tokens.length === 1) {
      rows.push(mkRow({ line: lineNo, raw, seqNo: listSeq, loginId: tokens[0], password: "", state: "invalid", reason: "missing_password", format: "unknown" }));
    } else if (tokens.length === 2) {
      rows.push(mkRow({ line: lineNo, raw, seqNo: listSeq, loginId: tokens[0], password: tokens[1], state: "ok", format: `id${fmtDelim}pass` }));
    } else if (tokens.length === 3) {
      const [a, b, c] = tokens;
      if (listSeq) {
        rows.push(mkRow({ line: lineNo, raw, seqNo: listSeq, loginId: a, password: b, notes: c, state: "ambiguous", reason: "extra_column", format: `seq.id${fmtDelim}pass+1`, alternatives: [{ seqNo: listSeq, loginId: a, password: `${b}${delim === " " ? " " : delim}${c}`, label: "pass_has_separator" }] }));
      } else if (looksLikeSeq(a, b)) {
        rows.push(mkRow({ line: lineNo, raw, seqNo: a, loginId: b, password: c, state: "ok", format: `seq${fmtDelim}id${fmtDelim}pass` }));
      } else {
        // Could be seq,id,pass with similar lengths, or id,pass,extra, or a password containing the delimiter.
        rows.push(
          mkRow({
            line: lineNo, raw, seqNo: isDigits(a) ? a : null, loginId: isDigits(a) ? b : a, password: isDigits(a) ? c : b,
            notes: isDigits(a) ? undefined : c,
            state: "ambiguous", reason: "three_columns", format: `3col:${fmtDelim}`,
            alternatives: [
              { seqNo: a, loginId: b, password: c, label: "seq_id_pass" },
              { seqNo: null, loginId: a, password: b, label: "id_pass_extra" },
              { seqNo: null, loginId: a, password: `${b}${delim === " " ? " " : delim}${c}`, label: "pass_has_separator" },
            ],
          }),
        );
      }
    } else {
      // 4+ tokens: most likely a password containing the delimiter (space) after optional seq.
      const hasSeq = looksLikeSeq(tokens[0], tokens[1]);
      const id = hasSeq ? tokens[1] : tokens[0];
      const rest = tokens.slice(hasSeq ? 2 : 1).join(delim === " " ? " " : delim);
      rows.push(mkRow({ line: lineNo, raw, seqNo: hasSeq ? tokens[0] : listSeq, loginId: id, password: rest, state: "ambiguous", reason: "too_many_columns", format: `${tokens.length}col:${fmtDelim}` }));
    }
  }
  flushSingles();
  flushPendingId();

  // ---- Pass 2: learn the dominant ID shape from confident rows and resolve ambiguity with it.
  const shapeCounts = new Map<string, number>();
  for (const r of rows) if (r.state === "ok") shapeCounts.set(shapeOf(r.loginId), (shapeCounts.get(shapeOf(r.loginId)) ?? 0) + 1);
  let idProfile: IdProfile | null = null;
  for (const [shape, count] of shapeCounts) if (!idProfile || count > idProfile.count) idProfile = { shape, count };
  const okCount = rows.filter((r) => r.state === "ok").length;
  const strongProfile = idProfile && idProfile.count >= 3 && idProfile.count / Math.max(okCount, 1) >= 0.6 ? idProfile : null;

  if (strongProfile) {
    for (const r of rows) {
      if (r.state !== "ambiguous" || r.reason !== "three_columns" || !r.alternatives) continue;
      const matches = r.alternatives.filter((a) => shapeOf(a.loginId) === strongProfile.shape && a.label !== "pass_has_separator");
      if (matches.length === 1) {
        const a = matches[0];
        Object.assign(r, { seqNo: a.seqNo, loginId: a.loginId, password: a.password, notes: a.label === "id_pass_extra" ? r.raw.split(/[,\t;| ]+/).at(-1) : undefined, state: "ok", reason: "resolved_by_profile" });
      }
    }
  }

  for (const r of rows) validateRow(r);
  return { rows, stats: summarize(rows), idProfile: strongProfile };
}

/** Re-validates a row after it was parsed or edited in the preview. Mutates and returns it. */
export function validateRow(r: ParsedRow): ParsedRow {
  if (r.state === "ambiguous") return r;
  if (!r.loginId) {
    r.state = "invalid";
    r.reason = r.reason ?? "missing_id";
  } else if (!r.password) {
    r.state = "invalid";
    r.reason = r.reason === "unpaired_value" ? r.reason : "missing_password";
  } else if (r.loginId.length > 512 || r.password.length > 1024) {
    r.state = "invalid";
    r.reason = "too_long";
  } else if (ID_LABEL.test(r.loginId) && /[:：=]/.test(r.loginId)) {
    r.state = "invalid";
    r.reason = "label_in_value";
  } else {
    r.state = "ok";
    if (r.reason !== "resolved_by_profile") r.reason = undefined;
  }
  return r;
}

export function summarize(rows: ParsedRow[]) {
  const s = { ok: 0, ambiguous: 0, invalid: 0, total: rows.length };
  for (const r of rows) s[r.state]++;
  return s;
}
