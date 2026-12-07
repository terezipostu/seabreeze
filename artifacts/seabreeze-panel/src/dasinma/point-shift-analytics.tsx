import { t } from "@/i18n";
import { elapsed, fmtDT, fmtNum } from "@/lib/format";
import type { UnitLine } from "./shared";
import { PointFillGrid } from "./point-fill-grid";
import { PointHourlyIntensity } from "./point-hourly-intensity";
import { hourlyIntensity, hourLabel } from "./point-hourly-intensity-layout";

export type PointAnalyticsRow = {
  key: string;
  name: string | null;
  active: boolean;
  open: unknown;
  total: { trips: number; totals: UnitLine[] };
  hourlyTrips: number[];
  lastRegistrationAt: string | null;
};

function AnalyticsTitle({ children }: { children: string }) {
  return <h2 className="shrink-0 text-[12px] font-bold leading-tight text-[#0b1f3a]">{children}</h2>;
}

export function PointShiftAnalytics({ points, selected, now }: { points: readonly PointAnalyticsRow[] | undefined; selected: readonly PointAnalyticsRow[]; now: Date }) {
  // The live status ring uses current catalog points, not old imported or retired points.
  const catalog = points?.filter(p => p.active || p.open !== null) ?? [];
  const open = catalog.filter(p => p.open !== null).length;
  const count = catalog.length;
  const closed = count - open;
  // Do not add quantities measured in other units to cubic metres.
  const ranking = selected.map(p => ({
    key: p.key, name: p.name ?? "—",
    volume: p.total.totals.filter(line => ["m³", "m3", "m^3"].includes(line.unit?.trim().toLowerCase() ?? "")).reduce((n, line) => n + line.quantity, 0),
  })).filter(p => p.volume > 0).sort((a, b) => b.volume - a.volume || a.name.localeCompare(b.name, "az-AZ"));
  const last = selected.reduce<PointAnalyticsRow | null>((best, p) =>
    p.lastRegistrationAt && (!best?.lastRegistrationAt || p.lastRegistrationAt > best.lastRegistrationAt) ? p : best, null);
  const lastAt = last?.lastRegistrationAt ?? null;
  const intensity = hourlyIntensity(selected);
  const { max, peak } = intensity;
  const ring = count > 0 ? open / count * 100 : 0;
  const empty = <span className="text-[11px] text-[#73849a]">{points ? t("hl.noData") : "—"}</span>;
  return (
    <aside className="sb-point-shifts-analytics" data-testid="point-shift-analytics">
      <section className="sb-card sb-point-status-card p-2.5" data-testid="point-shift-status-card">
        <AnalyticsTitle>{t("hl.sh.analyticsStatus")}</AnalyticsTitle>
        <div className="mt-1 flex items-center gap-2">
          <div className="relative flex h-[64px] w-[64px] shrink-0 items-center justify-center rounded-full" style={{ background: `conic-gradient(#35977b ${ring}%, #e1e9f3 0)` }}>
            <div className="absolute inset-[7px] rounded-full bg-[#fcfdff]" />
            <b className="relative text-[16px] leading-none">{points ? `${open}/${count}` : "—"}</b>
          </div>
          <div className="min-w-0 flex-1 space-y-1 text-[11.5px]">
            <div className="flex items-center justify-between gap-1"><span className="text-[#26775e]">{t("hl.sh.analyticsWorking")}</span><b>{points ? fmtNum(open) : "—"}</b></div>
            <div className="flex items-center justify-between gap-1"><span className="text-[#60758e]">{t("hl.sh.closed")}</span><b>{points ? fmtNum(closed) : "—"}</b></div>
          </div>
        </div>
      </section>
      <section className="sb-card sb-point-ranking-card flex min-h-0 flex-col gap-1 p-1.5" data-testid="point-shift-fill-ranking">
        <AnalyticsTitle>{t("hl.sh.analyticsFillRanking")}</AnalyticsTitle>
        {points && ranking.length > 0 ? <PointFillGrid ranking={ranking} /> : <div>{empty}</div>}
      </section>
      <section className="sb-card sb-point-last-card p-2.5" data-testid="point-shift-last-registration">
        <AnalyticsTitle>{t("hl.sh.analyticsLast")}</AnalyticsTitle>
        {points && lastAt && last ? <div className="mt-1 space-y-0.5">
          <div className="break-words text-[11.5px] font-semibold">{last.name ?? "—"}</div>
          <div className="text-[12px] font-bold text-[#26775e]">{fmtDT(lastAt)}</div>
          <div className="text-[11px] text-[#60758e]">{t("hl.sh.analyticsAgo", { time: elapsed(lastAt, now) })}</div>
        </div> : <div className="mt-1">{empty}</div>}
      </section>
      <section className="sb-card sb-point-hourly-card flex min-h-0 flex-col gap-1 p-2.5" data-testid="point-shift-hourly">
        <AnalyticsTitle>{t("hl.sh.analyticsHourly")}</AnalyticsTitle>
        <div className="sb-point-hourly-chart min-h-0">
          {points ? <PointHourlyIntensity intensity={intensity} /> : empty}
        </div>
        <div className="sb-hourly-peak shrink-0 border-t border-[#e7edf4] pt-1">
          <div className="min-w-0">
            <span className="block text-[11.5px] text-[#60758e]">{t("hl.sh.analyticsPeak")}</span>
            <b className="block whitespace-nowrap text-[13px] text-[#0b1f3a]">{points && peak !== undefined ? `${hourLabel(peak)}–${hourLabel(peak + 1)}` : "—"}</b>
          </div>
          {points && peak !== undefined && <b className="text-right text-[14px] leading-tight text-[#1763c5]">{fmtNum(max)} {t("hl.sh.analyticsTripsPerHour")}</b>}
        </div>
      </section>
    </aside>
  );
}
