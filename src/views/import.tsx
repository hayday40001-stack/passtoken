"use client";
import { useVault } from "@/components/vault-provider";
import { ImportFlow } from "@/components/import-flow";

export function ImportView() {
  const { t } = useVault();
  return (
    <div className="mx-auto w-full max-w-4xl px-3 py-4 md:px-6 md:py-6">
      <h1 className="mb-1 text-xl font-semibold tracking-tight md:text-2xl">{t("importTitle")}</h1>
      <p className="mb-5 text-[13px] text-muted">{t("emptyVaultHint")}</p>
      <div className="rounded-2xl bg-surface p-4 ring-1 ring-border md:p-5"><ImportFlow /></div>
    </div>
  );
}
