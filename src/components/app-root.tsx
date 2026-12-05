"use client";
import * as React from "react";
import { Toaster } from "sonner";
import { VaultProvider, useVault } from "./vault-provider";
import { AuthScreen, LoadingScreen, SetupScreen, UnlockScreen } from "./gate";
import { AppShell } from "./app-shell";

function Gate({ children }: { children: React.ReactNode }) {
  const { phase } = useVault();
  if (phase === "loading") return <LoadingScreen />;
  if (phase === "signed-out") return <AuthScreen />;
  if (phase === "setup") return <SetupScreen />;
  if (phase === "locked") return <UnlockScreen />;
  return <React.Suspense fallback={<LoadingScreen />}><AppShell>{children}</AppShell></React.Suspense>;
}

function Toasts() {
  const { settings } = useVault();
  const dark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  return <Toaster position="top-center" theme={settings.theme === "system" ? (dark ? "dark" : "light") : settings.theme} richColors closeButton toastOptions={{ className: "font-sans" }} />;
}

export function AppRoot({ children }: { children: React.ReactNode }) {
  return (
    <VaultProvider>
      <Gate>{children}</Gate>
      <Toasts />
    </VaultProvider>
  );
}
