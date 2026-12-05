import * as React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/index.css";
import "@fontsource/ibm-plex-sans-thai/thai-400.css";
import "@fontsource/ibm-plex-sans-thai/thai-500.css";
import "@fontsource/ibm-plex-sans-thai/thai-600.css";
import "../src/app/globals.css";
import { AppRoot } from "../src/components/app-root";
import { usePathname } from "./shims/navigation";
import { DashboardView } from "../src/views/dashboard";
import { FoldersView, TrashView, VaultView } from "../src/views/folders";
import { ImportView } from "../src/views/import";
import { ActivityView } from "../src/views/activity";
import { SettingsView } from "../src/views/settings";

function Routes() {
  const p = usePathname();
  switch (p) {
    case "/vault": return <VaultView />;
    case "/import": return <ImportView />;
    case "/folders": return <FoldersView />;
    case "/trash": return <TrashView />;
    case "/activity": return <ActivityView />;
    case "/settings": return <SettingsView />;
    default: return <DashboardView />;
  }
}

try {
  const t = localStorage.getItem("av-theme") || "dark";
  const d = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", d);
} catch {
  document.documentElement.classList.add("dark");
}

createRoot(document.getElementById("root")!).render(<AppRoot><Routes /></AppRoot>);
