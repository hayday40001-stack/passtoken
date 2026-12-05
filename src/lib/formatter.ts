/**
 * Smart Copy & Export formatting. Pure functions — passwords are passed in only
 * for the rows being formatted, after explicit user action.
 */
import type { CopyPresetId } from "./types";

export interface FormatItem {
  seqNo: string | null;
  loginId: string;
  password?: string; // undefined when the user chose not to include passwords
  title?: string;
  price?: number | null;
}

export interface FormatOptions {
  preset: CopyPresetId;
  includePassword: boolean;
  startSeq: number;
  padWidth: number; // 0 = no padding, 3 -> 001
  useOriginalSeq: boolean; // use stored seq numbers instead of renumbering
  header: string; // text placed above the list
  footer: string;
  itemSeparator: "newline" | "blank" | "custom";
  customSeparator: string;
  template: string; // for preset F
  saleHeader: string; // for preset E
}

export const DEFAULT_FORMAT: FormatOptions = {
  preset: "A",
  includePassword: true,
  startSeq: 1,
  padWidth: 0,
  useOriginalSeq: false,
  header: "",
  footer: "",
  itemSeparator: "newline",
  customSeparator: "\n",
  template: "{seq}. {id} | {pass}",
  saleHeader: "พร้อมขาย",
};

export const PRESET_LABELS: Record<CopyPresetId, { th: string; en: string; sample: string }> = {
  A: { th: "ID เว้นวรรค Password", en: "ID space Password", sample: "68762186912 pass01" },
  B: { th: "ID,Password", en: "ID,Password", sample: "68762186912,pass01" },
  C: { th: "เลขลำดับ ID Password", en: "Seq ID Password", sample: "1 68762186912 pass01" },
  D: { th: "แยกบรรทัด ID / Pass", en: "ID / Pass on lines", sample: "ID : 68762186912\nPass : pass01" },
  E: { th: "ข้อความประกาศขาย", en: "Sale post", sample: "พร้อมขาย 2 ไอดี\n1) 68762186912" },
  F: { th: "กำหนดเอง", en: "Custom template", sample: "{seq}. {id} | {pass}" },
};

function seqFor(item: FormatItem, index: number, o: FormatOptions): string {
  let s: string;
  if (o.useOriginalSeq && item.seqNo) s = item.seqNo;
  else s = String(o.startSeq + index);
  return o.padWidth > 0 && /^\d+$/.test(s) ? s.padStart(o.padWidth, "0") : s;
}

function applyTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{(seq|id|pass|title|price|n)\}/g, (_, k: string) => vars[k] ?? "");
}

export function formatItems(items: FormatItem[], opts: Partial<FormatOptions> = {}): string {
  const o = { ...DEFAULT_FORMAT, ...opts };
  const pass = (i: FormatItem) => (o.includePassword ? (i.password ?? "") : "");
  const lines = items.map((item, idx) => {
    const seq = seqFor(item, idx, o);
    const p = pass(item);
    switch (o.preset) {
      case "A":
        return p ? `${item.loginId} ${p}` : item.loginId;
      case "B":
        return p ? `${item.loginId},${p}` : item.loginId;
      case "C":
        return p ? `${seq} ${item.loginId} ${p}` : `${seq} ${item.loginId}`;
      case "D":
        return p ? `ID : ${item.loginId}\nPass : ${p}` : `ID : ${item.loginId}`;
      case "E": {
        const price = item.price != null ? ` - ${item.price.toLocaleString("th-TH")} บาท` : "";
        return `${seq}) ${item.loginId}${p ? ` ${p}` : ""}${price}`;
      }
      case "F":
        return applyTemplate(o.template, {
          seq, id: item.loginId, pass: p, title: item.title ?? "", price: item.price != null ? String(item.price) : "", n: String(idx + 1),
        }).replace(/\s+\|\s*$/, "");
    }
  });
  const sep =
    o.itemSeparator === "blank" || (o.preset === "D" && o.itemSeparator === "newline")
      ? "\n\n"
      : o.itemSeparator === "custom"
        ? o.customSeparator.replace(/\\n/g, "\n").replace(/\\t/g, "\t")
        : "\n";
  const parts: string[] = [];
  const header = o.preset === "E" ? [o.saleHeader ? `${o.saleHeader} ${items.length} ไอดี` : "", o.header].filter(Boolean).join("\n") : o.header;
  if (header) parts.push(header);
  parts.push(lines.join(sep));
  if (o.footer) parts.push(o.footer);
  return parts.join("\n\n");
}

// ---------- File exports ----------
export interface ExportRow {
  seqNo: string | null;
  loginId: string;
  password?: string;
  title: string;
  folder: string;
  status: string;
  tags: string[];
  notes: string;
  price: number | null;
  createdAt: string;
  soldAt: string | null;
}

function csvCell(v: string): string {
  // Prefix formula-leading characters to prevent CSV/Excel formula injection.
  const safe = /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function exportColumns(includePassword: boolean): Array<keyof ExportRow> {
  const cols: Array<keyof ExportRow> = ["seqNo", "loginId"];
  if (includePassword) cols.push("password");
  cols.push("title", "folder", "status", "tags", "notes", "price", "createdAt", "soldAt");
  return cols;
}

function cellValue(r: ExportRow, c: keyof ExportRow): string {
  const v = r[c];
  if (v == null) return "";
  if (Array.isArray(v)) return v.join("|");
  return String(v);
}

export function toCSV(rows: ExportRow[], includePassword: boolean): string {
  const cols = exportColumns(includePassword);
  const head = cols.join(",");
  const body = rows.map((r) => cols.map((c) => csvCell(cellValue(r, c))).join(","));
  return "﻿" + [head, ...body].join("\r\n");
}

export function toJSON(rows: ExportRow[], includePassword: boolean): string {
  const cols = exportColumns(includePassword);
  return JSON.stringify(rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null]))), null, 2);
}

export function toTXT(rows: ExportRow[], opts: Partial<FormatOptions>): string {
  return formatItems(rows.map((r) => ({ seqNo: r.seqNo, loginId: r.loginId, password: r.password, title: r.title, price: r.price })), opts);
}

export async function toXLSX(rows: ExportRow[], includePassword: boolean): Promise<Blob> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Accounts");
  const cols = exportColumns(includePassword);
  ws.columns = cols.map((c) => ({ header: c, key: c, width: c === "notes" ? 40 : 20 }));
  for (const r of rows) {
    const rec: Record<string, string | number> = {};
    for (const c of cols) rec[c] = c === "price" && r.price != null ? r.price : cellValue(r, c);
    ws.addRow(rec);
  }
  // IDs as text so leading zeros survive
  ws.getColumn("loginId").numFmt = "@";
  ws.getColumn("seqNo").numFmt = "@";
  ws.getRow(1).font = { bold: true };
  const out = await wb.xlsx.writeBuffer();
  return new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
