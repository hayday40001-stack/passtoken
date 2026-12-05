/** Hash router used by the hosted single-file build (only plain #name hashes are allowed there). */
import { useSyncExternalStore } from "react";

export function pathToHash(path: string): string {
  const [p, q] = path.split("?");
  const folder = new URLSearchParams(q ?? "").get("folder");
  if (p === "/vault" && folder) return `#folder-${folder}`;
  const name = p.replace(/^\//, "") || "dashboard";
  return `#${name}`;
}
export function hashToPath(hash: string): { pathname: string; search: string } {
  const h = hash.replace(/^#/, "");
  if (h.startsWith("folder-")) return { pathname: "/vault", search: `folder=${h.slice(7)}` };
  const known = ["dashboard", "vault", "import", "folders", "trash", "activity", "prefs"];
  const name = known.includes(h) ? h : "dashboard";
  return { pathname: name === "prefs" ? "/settings" : `/${name}`, search: "" };
}
// "settings" is reserved by claude.ai, so the settings page uses #prefs
export function toHash(path: string) {
  const h = pathToHash(path);
  return h === "#settings" ? "#prefs" : h;
}

const listeners = new Set<() => void>();
if (typeof window !== "undefined") window.addEventListener("hashchange", () => listeners.forEach((l) => l()));
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
const snap = () => (typeof location === "undefined" ? "" : location.hash);

export function useHash() {
  return useSyncExternalStore(subscribe, snap, () => "");
}
export function navigate(path: string, replace = false) {
  const h = toHash(path);
  if (replace) history.replaceState(null, "", h);
  else if (location.hash !== h) location.hash = h;
  listeners.forEach((l) => l());
  window.scrollTo({ top: 0 });
}
