"use client";
import * as React from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { Archive, Copy as CopyIco, FolderTree, Inbox, Layers, Plus, ShieldCheck, ShoppingBag, Sparkles, CalendarPlus, CalendarDays, Box } from "lucide-react";
import { useVault } from "@/components/vault-provider";
import { Button, EmptyState, Skeleton } from "@/components/ui";
import { FolderGlyph } from "@/components/folder-ui";
import type { ActivityEntry, VaultStats } from "@/lib/types";
import { cn, relativeTime } from "@/lib/utils";
import { activityText } from "./activity";

function Chart({ data }: { data: Array<{ day: string; count: number }> }) {
  const max = Math.max(1, ...data.map((d) => d.count));
  const total = data.reduce((s, d) => s + d.count, 0);
  return (
    <div>
      <div className="mb-3 text-2xl font-semibold tabular">{total.toLocaleString()}</div>
      <div className="flex h-36 items-end gap-[3px]" role="img" aria-label="chart">
        {data.map((d) => (
          <div key={d.day} className="group relative flex h-full flex-1 items-end">
            <motion.div initial={{ height: 0 }} animate={{ height: `${(d.count / max) * 100}%` }} transition={{ duration: 0.4, ease: "easeOut" }}
              className={cn("w-full min-h-[2px] rounded-t-[3px]", d.count ? "bg-accent/80 group-hover:bg-accent" : "bg-border/60")} />
            <div className="pointer-events-none absolute -top-8 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-elevated px-2 py-1 text-[11px] shadow-pop group-hover:block">
              {d.day.slice(5)} · {d.count}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-[10px] text-muted tabular"><span>{data[0]?.day.slice(5)}</span><span>{data.at(-1)?.day.slice(5)}</span></div>
    </div>
  );
}

export function DashboardView() {
  const { repo, t, version, folders, folderCounts, setQuickImport, settings, svc } = useVault();
  const [stats, setStats] = React.useState<VaultStats | null>(null);
  const [series, setSeries] = React.useState<Array<{ day: string; count: number }>>([]);
  const [days, setDays] = React.useState(30);
  const [activity, setActivity] = React.useState<ActivityEntry[] | null>(null);

  React.useEffect(() => {
    if (!repo) return;
    repo.getStats().then(setStats).catch(() => {});
    repo.listActivity(8).then(setActivity).catch(() => setActivity([]));
  }, [repo, version]);
  React.useEffect(() => {
    repo?.dailyCounts(days).then(setSeries).catch(() => {});
  }, [repo, days, version]);

  const cards = stats
    ? [
        { k: "total", v: stats.total, icon: Layers, tone: "text-fg", href: "/vault" },
        { k: "status_ready", v: stats.ready, icon: ShoppingBag, tone: "text-success", hl: true, href: "/vault" },
        { k: "status_sold", v: stats.sold, icon: Archive, tone: "text-muted", href: "/vault" },
        { k: "status_reserve", v: stats.reserve, icon: ShieldCheck, tone: "text-warning", href: "/vault" },
        { k: "status_uncategorized", v: stats.uncategorized, icon: Box, tone: "text-violet-500", href: "/vault" },
        { k: "foldersCount", v: stats.folders, icon: FolderTree, tone: "text-accent", href: "/folders" },
        { k: "addedToday", v: stats.addedToday, icon: CalendarPlus, tone: "text-accent", href: "/vault" },
        { k: "addedWeek", v: stats.addedWeek, icon: CalendarDays, tone: "text-accent", href: "/vault" },
        { k: "duplicates", v: stats.duplicates, icon: CopyIco, tone: stats.duplicates ? "text-danger" : "text-muted", href: "/vault" },
      ] as const
    : null;
  const recent = [...folders].filter((f) => f.lastAccessedAt).sort((a, b) => (b.lastAccessedAt ?? "").localeCompare(a.lastAccessedAt ?? "")).slice(0, 6);
  const shown = recent.length ? recent : folders.slice(0, 6);

  return (
    <div className="mx-auto w-full max-w-[1400px] px-3 py-4 md:px-6 md:py-6">
      <div className="mb-5 flex items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{t("dashboard")}</h1>
          <p className="mt-0.5 text-[13px] text-muted">{new Date().toLocaleDateString(settings.language === "th" ? "th-TH" : "en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
        </div>
        <Button variant="primary" onClick={() => setQuickImport(true)}><Plus className="h-4 w-4" />{t("quickAdd")}</Button>
      </div>

      {stats && stats.total === 0 && svc ? (
        <div className="mb-6 rounded-2xl bg-surface ring-1 ring-border">
          <EmptyState icon={Sparkles} title={t("emptyVault")} hint={t("emptyVaultHint")} action={<Button variant="primary" size="lg" onClick={() => setQuickImport(true)}><Plus className="h-4 w-4" />{t("quickAdd")}</Button>} />
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9">
        {cards
          ? cards.map((c, i) => (
              <motion.div key={c.k} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.025 }}>
                <Link href={c.href} className={cn("block rounded-xl bg-surface p-3.5 ring-1 ring-border transition hover:ring-accent/40", "hl" in c && c.hl && "bg-gradient-to-b from-success/[0.08] to-surface ring-success/30")}>
                  <div className="flex items-center justify-between text-[12px] text-muted"><span className="truncate">{t(c.k)}</span><c.icon className={cn("h-3.5 w-3.5 shrink-0", c.tone)} /></div>
                  <div className={cn("mt-2 text-2xl font-semibold tabular", "hl" in c && c.hl && "text-success")}>{c.v.toLocaleString()}</div>
                </Link>
              </motion.div>
            ))
          : Array.from({ length: 9 }, (_, i) => <Skeleton key={i} className="h-[78px] rounded-xl" />)}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <section className="rounded-2xl bg-surface p-4 ring-1 ring-border md:p-5">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-[13px] font-medium text-muted">{t("addedOverTime")}</h2>
            <div className="flex rounded-lg p-0.5 ring-1 ring-border">
              {[7, 30, 90].map((d) => (
                <button key={d} onClick={() => setDays(d)} className={cn("rounded-md px-2 py-1 text-[11px]", days === d ? "bg-elevated text-fg" : "text-muted")}>{t(d === 7 ? "days7" : d === 30 ? "days30" : "days90")}</button>
              ))}
            </div>
          </div>
          {series.length ? <Chart data={series} /> : <Skeleton className="h-44" />}
        </section>

        <section className="rounded-2xl bg-surface p-4 ring-1 ring-border md:p-5">
          <h2 className="mb-3 text-[13px] font-medium text-muted">{t("recentFolders")}</h2>
          <div className="grid grid-cols-2 gap-2">
            {shown.map((f) => (
              <Link key={f.id} href={`/vault?folder=${f.id}`} className="flex items-center gap-2 rounded-xl bg-bg px-3 py-2.5 ring-1 ring-border transition hover:ring-accent/40">
                <FolderGlyph folder={f} />
                <span className="min-w-0 flex-1 truncate text-[13px]">{f.name}</span>
                <span className="text-[11px] text-muted tabular">{folderCounts.get(f.id) ?? 0}</span>
              </Link>
            ))}
          </div>
        </section>
      </div>

      <section className="mt-4 rounded-2xl bg-surface p-4 ring-1 ring-border md:p-5">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[13px] font-medium text-muted">{t("recentActivity")}</h2>
          <Link href="/activity" className="text-[12px] text-accent">{t("activity")} →</Link>
        </div>
        {activity === null ? <Skeleton className="h-24" /> : activity.length === 0 ? <p className="py-6 text-center text-[13px] text-muted"><Inbox className="mx-auto mb-2 h-5 w-5" />{t("noActivity")}</p> : (
          <ul className="divide-y divide-border/60">
            {activity.map((a) => (
              <li key={a.id} className="flex items-center gap-3 py-2.5 text-[13px]">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                <span className="min-w-0 flex-1 truncate">{activityText(a, settings.language)}</span>
                <span className="shrink-0 text-[11px] text-muted">{relativeTime(a.createdAt, settings.language)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
