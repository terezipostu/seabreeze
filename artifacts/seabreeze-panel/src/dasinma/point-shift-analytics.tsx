import { t } from "@/i18n";
import { elapsed, fmtDT, fmtNum } from "@/lib/format";
import { qty, type UnitLine } from "./shared";

export type PointAnalyticsRow = {
  key: string;
  name: string | null;
  active: boolean;
  open: unknown;
  total: { trips: number; totals: UnitLine[] };
  hourlyTrips: number[];
  lastRegistrationAt: string | null;
};

const HOURS = Array.from({ length: 16 }, (_, i) => i + 8);
const hourLabel = (hour: number) => `${String(hour % 24).padStart(2, "0")}:00`;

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
  const volume = ranking.reduce((n, p) => n + p.volume, 0);
  const last = selected.reduce<PointAnalyticsRow | null>((best, p) =>
    p.lastRegistrationAt && (!best?.lastRegistrationAt || p.lastRegistrationAt > best.lastRegistrationAt) ? p : best, null);
  const lastAt = last?.lastRegistrationAt ?? null;
  const counts = HOURS.map(hour => selected.reduce((n, p) => n + (p.hourlyTrips?.[hour] ?? 0), 0));
  const max = Math.max(0, ...counts);
  const peak = max > 0 ? HOURS[counts.indexOf(max)] : undefined;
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
      <section className="sb-card sb-point-ranking-card flex min-h-0 flex-col gap-2 p-2.5" data-testid="point-shift-fill-ranking">
        <AnalyticsTitle>{t("hl.sh.analyticsFillRanking")}</AnalyticsTitle>
        <div className="sb-point-ranking-list min-h-0 space-y-2 overflow-auto">
          {points && ranking.length > 0 ? ranking.map(p => (
            <div key={p.key} className="space-y-1">
              <div className="flex items-baseline justify-between gap-1 text-[11.5px]">
                <span className="min-w-0 break-words font-medium text-[#526982]">{p.name}</span><b className="shrink-0 whitespace-nowrap">{qty(p.volume)} m³</b>
              </div>
              <div className="h-[7px] overflow-hidden rounded-full bg-[#e7edf4]"><div className="h-full rounded-full bg-[#1e6fd9]" style={{ width: `${volume > 0 ? 100 * p.volume / volume : 0}%` }} /></div>
            </div>
          )) : empty}
        </div>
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
          {points ? <svg viewBox="0 0 240 104" className="h-full w-full" role="img" aria-label={t("hl.sh.analyticsHourly")}>
            <line x1="5" x2="235" y1="76" y2="76" stroke="#dce5ef" />
            {HOURS.map((hour, i) => {
              const trips = counts[i] ?? 0;
              const height = max > 0 ? 59 * trips / max : 0;
              return <g key={hour}>
                <title>{hourLabel(hour)}–{hourLabel(hour + 1)}: {fmtNum(trips)} {t("hl.dash.pointTripUnit")}</title>
                <rect x={7 + 14.3 * i} y={76 - height} width="10" height={height || 1} rx="1.5" fill={trips > 0 ? "#1e6fd9" : "#dce5ef"} />
                {trips > 0 && trips < 100 && <text x={12 + 14.3 * i} y={72 - height} textAnchor="middle" fontSize="9" fill="#1763c5">{trips}</text>}
                {i % 3 === 0 && <text x={12 + 14.3 * i} y="90" textAnchor="middle" fontSize="8" fill="#60758e">{hourLabel(hour).slice(0, 2)}</text>}
              </g>;
            })}
            <text x="235" y="102" textAnchor="end" fontSize="8" fill="#60758e">00:00</text>
          </svg> : empty}
        </div>
        <div className="shrink-0 border-t border-[#e7edf4] pt-1 text-[11px] text-[#60758e]">
          {t("hl.sh.analyticsPeak")}: <b className="text-[#0b1f3a]">{points && peak !== undefined ? `${hourLabel(peak)}–${hourLabel(peak + 1)}` : "—"}</b>
          {points && peak !== undefined && <div className="font-semibold text-[#1763c5]">{fmtNum(max)} {t("hl.sh.analyticsTripsPerHour")}</div>}
        </div>
      </section>
    </aside>
  );
}
