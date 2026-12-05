// Builds the hosted single-file version (phone link) from the same source.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import path from "path";

const r = (p: string) => path.resolve(import.meta.dirname, p);
export default defineConfig({
  root: r("spa"),
  plugins: [react(), viteSingleFile()],
  resolve: {
    alias: [
      { find: "next/link", replacement: r("spa/shims/link.tsx") },
      { find: "next/navigation", replacement: r("spa/shims/navigation.ts") },
      { find: "@", replacement: r("src") },
    ],
  },
  css: { postcss: r(".") },
  define: {
    "process.env.NEXT_PUBLIC_ARTIFACT": JSON.stringify("1"),
    "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify(""),
    "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": JSON.stringify(""),
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  build: { outDir: r("dist-spa"), emptyOutDir: true, assetsInlineLimit: 100_000_000, chunkSizeWarningLimit: 5000, target: "es2020" },
});
