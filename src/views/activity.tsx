"use client";
import * as React from "react";
import { History } from "lucide-react";
import { useVault } from "@/components/vault-provider";
import { EmptyState, Skeleton } from "@/components/ui";
import type { ActivityEntry } from "@/lib/types";
import { formatDate } from "@/lib/utils";

const LABELS: Record<ActivityEntry["action"], [string, string]> = {
  create: ["เพิ่มข้อมูล", "Added"], update: ["แก้ไขข้อมูล", "Edited"], move: ["ย้ายโฟลเดอร์", "Moved"], status: ["เปลี่ยนสถานะ", "Status changed"],
  delete: ["ลบข้อมูล", "Deleted"], restore: ["กู้คืนข้อมูล", "Restored"], purge: ["ลบถาวร", "Deleted permanently"], export: ["Export ข้อมูล", "Exported"],
  import: ["นำเข้าข้อมูล", "Imported"], folder_create: ["สร้างโฟลเดอร์", "Folder created"], folder_update: ["แก้ไขโฟลเดอร์", "Folder edited"],
  folder_delete: ["ลบโฟลเดอร์", "Folder deleted"], backup: ["สำรองข้อมูล", "Backup"], restore_backup: ["กู้คืนจากไฟล์สำรอง", "Restored backup"], copy: ["คัดลอกข้อมูล", "Copied"],
};

/** Human summary of a log entry. Logs never contain passwords. */
export function activityText(a: ActivityEntry, lang: "th" | "en"): string {
  const label = LABELS[a.action]?.[lang === "th" ? 0 : 1] ?? a.action;
  const d = a.details;
  const bits: string[] = [];
  if (a.count > 1) bits.push(lang === "th" ? `${a.count} รายการ` : `${a.count} items`);
  if (typeof d.login_id === "string") bits.push(d.login_id);
  if (typeof d.name === "string") bits.push(d.name);
  if (typeof d.to === "string") bits.push(`→ ${d.to}`);
  if (typeof d.status === "string") bits.push(`→ ${d.status}`);
  if (typeof d.format === "string") bits.push(d.format.toUpperCase());
  if (Array.isArray(d.fields)) bits.push(`(${d.fields.join(", ")})`);
  if (typeof d.inserted === "number" && a.action !== "import") bits.push(`+${d.inserted}`);
  return [label, ...bits].join(" · ");
}

export function ActivityView() {
  const { repo, t, version, settings } = useVault();
  const [list, setList] = React.useState<ActivityEntry[] | null>(null);
  const [limit, setLimit] = React.useState(100);
  React.useEffect(() => {
    repo?.listActivity(limit).then(setList).catch(() => setList([]));
  }, [repo, version, limit]);

  const groups = React.useMemo(() => {
    const m = new Map<string, ActivityEntry[]>();
    for (const a of list ?? []) {
      const k = formatDate(a.createdAt, settings.language);
      m.set(k, [...(m.get(k) ?? []), a]);
    }
    return [...m];
  }, [list, settings.language]);

  return (
    <div className="mx-auto w-full max-w-3xl px-3 py-4 md:px-6 md:py-6">
      <h1 className="mb-5 text-xl font-semibold tracking-tight md:text-2xl">{t("activity")}</h1>
      {list === null ? <Skeleton className="h-60" /> : list.length === 0 ? <EmptyState icon={History} title={t("noActivity")} /> : (
        <div className="space-y-5">
          {groups.map(([day, items]) => (
            <section key={day}>
              <h2 className="mb-2 text-[12px] font-medium text-muted">{day}</h2>
              <ul className="divide-y divide-border/60 rounded-xl bg-surface ring-1 ring-border">
                {items.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 px-4 py-3 text-[13px]">
                    <span className="min-w-0 flex-1">{activityText(a, settings.language)}</span>
                    <span className="shrink-0 text-[11px] text-muted tabular">{new Date(a.createdAt).toLocaleTimeString(settings.language === "th" ? "th-TH" : "en-GB", { hour: "2-digit", minute: "2-digit" })}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {list.length >= limit && <button className="w-full py-3 text-[13px] text-accent" onClick={() => setLimit(limit + 200)}>{t("more")}</button>}
        </div>
      )}
    </div>
  );
}
