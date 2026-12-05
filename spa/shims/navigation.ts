import { useMemo } from "react";
import { hashToPath, navigate, useHash } from "./router";

export function usePathname() {
  return hashToPath(useHash()).pathname;
}
export function useSearchParams() {
  const h = useHash();
  return useMemo(() => new URLSearchParams(hashToPath(h).search), [h]);
}
export function useRouter() {
  return { push: (p: string) => navigate(p), replace: (p: string) => navigate(p, true), back: () => history.back(), refresh: () => {}, prefetch: () => {} };
}
export function redirect(p: string): never {
  navigate(p, true);
  throw new Error("redirect");
}
