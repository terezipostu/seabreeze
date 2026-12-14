import { bakuYmd } from "@/lib/baku-time";
import { leadershipReportRange } from "./dashboard-period";

export const DAY = 86_400_000;
function shift(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

export type PeriodKey = "today" | "yesterday" | "week" | "month" | "lastMonth" | "year" | "custom";
export const PERIODS: PeriodKey[] = ["today", "yesterday", "week", "month", "lastMonth", "year", "custom"];

export function periodRange(key: PeriodKey, today = bakuYmd()): { from: string; to: string } {
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const pad = (n: number) => String(n).padStart(2, "0");
  switch (key) {
    case "today": return { from: today, to: today };
    case "yesterday": { const d = shift(today, -1); return { from: d, to: d }; }
    case "week": { const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; return { from: shift(today, -dow), to: today }; }
    case "month": return { from: `${today.slice(0, 8)}01`, to: today };
    case "lastMonth": { const pm = m === 1 ? 12 : m - 1; const py = m === 1 ? y - 1 : y; const last = new Date(Date.UTC(py, pm, 0)).getUTCDate(); return { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(last)}` }; }
    case "year": return { from: `${y}-01-01`, to: today };
    default: return { from: `${today.slice(0, 8)}01`, to: today };
  }
}

export type DayRange = { from: string; to: string };
export type SelectedRange = DayRange & { dateRanges?: string };

export function togglePeriod<T extends string>(keys: T[], key: T): T[] {
  if (!keys.includes(key)) return [...keys, key];
  return keys.length > 1 ? keys.filter(k => k !== key) : keys;
}

/** Sort and coalesce intervals before computing the query key, count or
 * display. A disjoint selection carries the exact intervals as well. */
export function selectedPeriod(keys: readonly PeriodKey[], custom: DayRange, today: string, leadership = false) {
  const sorted = keys.map(key => {
    const value = key === "custom" ? custom : periodRange(key, today);
    if (leadership) return leadershipReportRange(key, value, today);
    return value.from <= value.to ? value : { from: value.to, to: value.from };
  }).sort((a, b) => a.from.localeCompare(b.from));
  const periods: DayRange[] = [];
  for (const item of sorted) {
    const last = periods[periods.length - 1];
    if (!last || Date.parse(item.from) - Date.parse(last.to) > DAY) periods.push({ ...item });
    else if (item.to > last.to) last.to = item.to;
  }
  const days = periods.reduce((sum, d) => sum + 1 + (Date.parse(d.to) - Date.parse(d.from)) / DAY, 0);
  const range: SelectedRange = { from: periods[0]!.from, to: periods[periods.length - 1]!.to };
  if (periods.length > 1) range.dateRanges = periods.map(d => `${d.from}:${d.to}`).join(",");
  return { range, days };
}

export function dateParams(range: SelectedRange) {
  return { dateFrom: range.from, dateTo: range.to, dateRanges: range.dateRanges };
}
