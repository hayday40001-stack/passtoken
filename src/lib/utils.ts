import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

let clearTimer: ReturnType<typeof setTimeout> | null = null;
let lastCopied: string | null = null;

/**
 * Copies text and schedules a best-effort clipboard clear. Browsers only allow
 * writing while the document has focus, so clearing can fail silently on iOS.
 */
export async function copyText(text: string, clearAfterSeconds = 0): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Fallback for older browsers / non-secure contexts
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if (!ok) return false;
  }
  if (clearTimer) clearTimeout(clearTimer);
  lastCopied = text;
  if (clearAfterSeconds > 0) {
    clearTimer = setTimeout(async () => {
      try {
        // Only clear if the clipboard still holds what we put there (when readable)
        const current = await navigator.clipboard.readText().catch(() => lastCopied);
        if (current === lastCopied) await navigator.clipboard.writeText("");
      } catch {
        /* not focused: cannot clear */
      }
      lastCopied = null;
    }, clearAfterSeconds * 1000);
  }
  return true;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function formatDate(iso: string | null, lang: "th" | "en", withTime = false): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(lang === "th" ? "th-TH" : "en-GB", {
    day: "numeric", month: "short", year: "2-digit", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

export function relativeTime(iso: string, lang: "th" | "en"): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(lang === "th" ? "th" : "en", { numeric: "auto" });
  if (diff < 60) return rtf.format(-Math.round(diff), "second");
  if (diff < 3600) return rtf.format(-Math.round(diff / 60), "minute");
  if (diff < 86400) return rtf.format(-Math.round(diff / 3600), "hour");
  if (diff < 86400 * 30) return rtf.format(-Math.round(diff / 86400), "day");
  return formatDate(iso, lang);
}

export function stamp() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export function passwordStrength(pw: string): number {
  let score = 0;
  if (pw.length >= 10) score++;
  if (pw.length >= 14) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  return Math.min(4, score);
}

export function generatePassword(len = 16): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*";
  const out: string[] = [];
  const buf = new Uint32Array(len);
  crypto.getRandomValues(buf);
  for (let i = 0; i < len; i++) out.push(chars[buf[i] % chars.length]);
  return out.join("");
}

export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Saves a generated file. In the hosted (artifact) build downloads go through the
 * platform's `downloads` capability (viewer confirms); elsewhere a normal download.
 */
export async function saveFile(blob: Blob, filename: string): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const c = (globalThis as any).claude;
  if (c?.use) {
    const d = await c.use("downloads");
    if (d) {
      try {
        await d.save({ filename, data: blob });
        return true;
      } catch (e) {
        if ((e as { code?: string }).code === "declined") return false;
        throw new Error((e as { message?: string }).message ?? "Download unavailable");
      }
    }
  }
  downloadBlob(blob, filename);
  return true;
}
