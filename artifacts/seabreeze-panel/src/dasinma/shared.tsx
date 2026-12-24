import { DAY, PERIODS, periodRange, selectedPeriod, type PeriodKey, type SelectedRange } from "./period-selection";
import { useReadIntent, type PrepareRead } from "@/lib/use-read-intent";
import { bakuYmd } from "@/lib/baku-time";
import { HaulingRows, type PhoneColumns } from "./phone";
import { useViewState } from "@/lib/view-memory";
import { liveInterval } from "@/lib/live-updates";
import { DateTimeField } from "@/components/sb/date-time-field";
import { AnimatedMetric } from "@/components/sb/panel-motion";
import { useMemo, type ReactNode } from "react";
import { AlertTriangle, FileSpreadsheet, Printer } from "lucide-react";
import { getGetHaulingStatusQueryKey, useGetHaulingStatus } from "@workspace/api-client-react";
import { Btn, EmptyState, ErrorState, SkeletonRows } from "@/components/sb/ui";
import { useAuth } from "@/lib/auth";
import { apiBase, fmtDT, fmtNum } from "@/lib/format";
import { t, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { isLeadershipRole } from "@/lib/leadership";
import { FilterSelect } from "@/components/sb/filter-select";
import "./period-phone.css";

export { bakuYmd };
export const BASE = "/dasinma";
export const isHaulingLeadership = isLeadershipRole;
export const HAULING_REFRESH_MS = liveInterval(5_000);

/** A page number belongs to the exact filters it was selected for. An
 * effect would issue the new query first with the previous page number. */
export function useListPage(filters: object) {
  const key = JSON.stringify(filters);
  const [selection, setSelection] = useViewState<{ key: string; page: number } | null>("selection", null);
  const current = selection?.key === key;
  if (selection && !current) setSelection(null);
  const setPage = (page: number) => setSelection(page === 1 ? null : { key, page });
  return [current ? selection.page : 1, setPage] as const;
}

// ------------------------------------------------------------------ Baku dates & periods

export { periodRange, PERIODS, type PeriodKey } from "./period-selection";

function usePeriodState(initial: PeriodKey) {
  const [key, setKey] = useViewState<PeriodKey>("key", initial);
  const [custom, setCustom] = useViewState("custom", () => periodRange("month"));
  return { key, setKey, custom, setCustom };
}

export function useHaulingPeriod(initial: PeriodKey, leadership = false) {
  const state = usePeriodState(initial);
  const { key, custom } = state;
  const today = bakuYmd();
  const selection = useMemo(() => selectedPeriod([key], custom, today, leadership), [key, custom, today, leadership]);
  const preview = (next: PeriodKey) => selectedPeriod([next], custom, today, leadership).range;
  return { ...state, ...selection, caption: periodCaption(selection.range), preview };
}

export function periodCaption(range: SelectedRange): string {
  if (!range.dateRanges) return range.from === range.to ? fmtD(range.from) : `${fmtD(range.from)} – ${fmtD(range.to)}`;
  return range.dateRanges.split(",").map(pair =>
    periodCaption({ from: pair.slice(0, 10), to: pair.slice(11) })
  ).join(", ");
}

export function usePeriod(initial: PeriodKey = "month") {
  const { key, setKey, custom, setCustom } = usePeriodState(initial);
  const range = useMemo(() => (key === "custom" ? custom : periodRange(key)), [key, custom]);
  const days = Math.max(1, Math.round((Date.parse(range.to) - Date.parse(range.from)) / DAY) + 1);
  return { key, setKey, range, custom, setCustom, days };
}

/** What the period buttons need — `usePeriod` gives it from memory, a screen that keeps its period in the address builds its own. */
export type PeriodControl = {
  caption?: string;
  allDates?: { selected: boolean; onSelect: () => void };
  key: PeriodKey;
  setKey: (key: PeriodKey) => void;
  range: SelectedRange;
  custom: { from: string; to: string };
  setCustom: (range: { from: string; to: string }) => void;
};

export function PeriodPicker({ period, testId = "period", onPrepare }: {
  period: PeriodControl; testId?: string; onPrepare?: PrepareRead<PeriodKey>;
}) {
  const intent = useReadIntent(onPrepare);
  const allDates = period.allDates;
  const selected = allDates?.selected ? undefined : period.key;
  const buttonClass = (active: boolean) => cn("h-7 rounded px-2.5 text-[12px] font-semibold transition-colors", active ? "bg-[#1e6fd9] text-white" : "text-[#4a607a] hover:bg-[#eaf2fc]");
  return (
    <div className="sb-period-picker flex flex-wrap items-center gap-2">
      <div className="sb-period-presets flex flex-wrap gap-1 rounded-md border border-[#d7e1ed] bg-[#fcfdff] p-1" role="group">
        {allDates && (
          <button type="button" aria-pressed={allDates.selected} onClick={allDates.onSelect}
            data-testid={`button-${testId}-all`} className={buttonClass(allDates.selected)}>
            {t("hl.cr.p.all")}
          </button>
        )}
        {PERIODS.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={selected === k}
            {...intent(k, k === "custom" || selected === k)}
            onClick={() => period.setKey(k)}
            data-testid={`button-${testId}-${k}`}
            className={buttonClass(selected === k)}
          >
            {t(`hl.p.${k}` as TKey)}
          </button>
        ))}
      </div>
      {selected === "custom" && (
        <div className="sb-period-dates sb-filter-row flex min-w-0 flex-wrap items-center gap-1.5">
          <label className="sb-period-bound">
            <span>{t("hl.p.from")}</span>
            <DateTimeField clearable={false} type="date" className="sb-input" value={period.custom.from} max={period.custom.to} onChange={(e) => period.setCustom({ ...period.custom, from: e.target.value || period.custom.from })} aria-label={t("hl.p.from")} data-testid="input-period-from" />
          </label>
          <span className="text-[12.5px] text-[#7a8da4]">—</span>
          <label className="sb-period-bound">
            <span>{t("hl.p.to")}</span>
            <DateTimeField clearable={false} type="date" className="sb-input" value={period.custom.to} min={period.custom.from} onChange={(e) => period.setCustom({ ...period.custom, to: e.target.value || period.custom.to })} aria-label={t("hl.p.to")} data-testid="input-period-to" />
          </label>
        </div>
      )}
      <span className="sb-period-caption text-[12px] text-[#7a8da4]" data-testid="text-period-range">{period.caption ?? `${fmtD(period.range.from)} — ${fmtD(period.range.to)}`}</span>
    </div>
  );
}

export function fmtD(ymd: string): string {
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : ymd;
}

/** Quantities come as decimals; show up to 2 decimals with a comma, thousands with a thin space. */
export function qty(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const rounded = Math.round(n * 100) / 100;
  const whole = Math.trunc(Math.abs(rounded));
  const frac = Math.round((Math.abs(rounded) - whole) * 100);
  const sign = rounded < 0 ? "−" : "";
  return frac ? `${sign}${fmtNum(whole)},${String(frac).padStart(2, "0").replace(/0$/, "")}` : `${sign}${fmtNum(whole)}`;
}

export function pct(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return `${String(Math.round(n * 10) / 10).replace(".", ",")}%`;
}

// ------------------------------------------------------------------ quantities per unit

/** One line of a total: quantities are added up only within one unit, so a total is a list. */
export type UnitLine = { unit: string | null; quantity: number };

/** The unit as it is written beside a number; receipts that carry no unit get no word at all. */
export const unitWord = (unit: string | null | undefined): string => unit ?? "";
/** The unit as a name (a tab, a column heading). */
export const unitName = (unit: string | null | undefined): string => unit ?? t("hl.noUnit");

/** «500 m³ · 12 ton» — every unit on its own, never one sum. */
export function totalsText(totals: UnitLine[] | undefined): string {
  if (!totals || totals.length === 0) return "—";
  // Alone, a quantity without a unit is just the number; beside other units it has to say so.
  return totals.map((x) => (x.unit ? `${qty(x.quantity)} ${x.unit}` : totals.length > 1 ? `${qty(x.quantity)} ${t("hl.noUnit")}` : qty(x.quantity))).join(" · ");
}

/** The quantity of one unit in a list of totals (0 when the row has no receipt in that unit). */
export function ofUnit<T extends UnitLine>(totals: T[], unit: string | null): T | undefined {
  return totals.find((x) => x.unit === unit);
}

/** A total inside a big figure: one unit — the figure itself; several — one short line per unit. */
export function totalsMetric(totals: UnitLine[] | undefined): { value: ReactNode; unit?: string } {
  if (!totals || totals.length === 0) return { value: "—" };
  if (totals.length === 1) return { value: qty(totals[0]!.quantity), unit: unitWord(totals[0]!.unit) || undefined };
  return {
    value: (
      <span className="block text-[17px] font-bold leading-[1.35] tracking-normal">
        {totals.map((x, i) => (
          <span key={i} className="block truncate">{qty(x.quantity)} <span className="text-[11.5px] font-normal text-[#6f8094]">{unitName(x.unit)}</span></span>
        ))}
      </span>
    ),
  };
}

/** Switch between the units of a period; rendered only when there is more than one. */
export function UnitTabs({ units, value, onChange }: { units: Array<string | null>; value: string | null; onChange: (u: string | null) => void }) {
  if (units.length < 2) return null;
  return (
    <div className="hl-units no-print flex flex-wrap items-center gap-1 rounded-md border border-[#d7e1ed] bg-[#fcfdff] p-1" role="tablist" aria-label={t("hl.col.unit")} data-testid="tabs-unit">
      {units.map((u, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onChange(u)}
          data-testid={`tab-unit-${i}`}
          className={cn("h-7 rounded px-2.5 text-[12px] font-semibold transition-colors", value === u ? "bg-[#1e6fd9] text-white" : "text-[#4a607a] hover:bg-[#eaf2fc]")}
        >
          {unitName(u)}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ state of the reading

/**
 * Short notice at the top of the Daşınma screens while the figures cannot be
 * taken as complete: the reading is not set up, nothing has been read yet, or
 * reading fails. It carries no time, no name of the source and no technical
 * detail, and leads nowhere — nothing about the reading is managed in the
 * panel. While all is well nothing is rendered.
 */
export function StatusBanner() {
  const { data: status } = useGetHaulingStatus({
    query: { queryKey: getGetHaulingStatusQueryKey(), refetchInterval: 60_000, staleTime: 30_000 },
  });
  if (!status || status.state === "ok") return null;
  const view = {
    not_configured: { testId: "banner-not-configured", tone: "border-[#f0dfb8] bg-[#fff8e8] text-[#7a5a14]", title: t("hl.sync.notConfigured"), text: t("hl.sync.notConfiguredText") },
    pending: { testId: "banner-pending", tone: "border-[#c6daf3] bg-[#eaf2fd] text-[#1e4f8f]", title: t("hl.sync.pending"), text: t("hl.sync.pendingText") },
    error: { testId: "banner-sync-failed", tone: "border-[#f0d6d3] bg-[#fdf3f2] text-[#8f3b36]", title: t("hl.sync.failed"), text: t("hl.sync.failedText") },
  }[status.state];

  return (
    <div className={cn("mb-4 flex flex-wrap items-center gap-3 rounded-md border px-4 py-3", view.tone)} data-testid={view.testId} role="status">
      <AlertTriangle size={16} className="shrink-0" />
      <div className="min-w-0 flex-1">
        <b className="block text-[13.5px]">{view.title}</b>
        <span className="block text-[12px]">{view.text}</span>
      </div>
    </div>
  );
}

/** Small mark on a row the source no longer lists (the row is kept and counted). */
export function MissingMark() {
  return <span className="ml-1.5 rounded bg-[#edf0f5] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#6a7d93]" data-testid="mark-missing">{t("hl.missing")}</span>;
}

// ------------------------------------------------------------------ tables & states

export function Table({ head, children, right = [], testId, phone }: { head: ReactNode[]; children: ReactNode; right?: number[]; testId?: string; phone?: PhoneColumns }) {
  return (
    <div className={cn("hl-table min-w-0 overflow-x-auto", head.every(h => typeof h === "string") && "hl-cards")} data-testid={testId}>
      <table className="sb-table w-full">
        <thead>
          <tr>{head.map((h, i) => <th key={i} scope="col" className={cn("px-3 py-2.5", right.includes(i) && "!text-right")}>{h}</th>)}</tr>
        </thead>
        <HaulingRows head={head} phone={phone}>{children}</HaulingRows>
      </table>
    </div>
  );
}

export function Td({ children, right, className, testId }: { children: ReactNode; right?: boolean; className?: string; testId?: string }) {
  return <td className={cn("px-3 py-2", right && "text-right tabular-nums", className)} data-testid={testId}>{children}</td>;
}

/** Loading / error / empty wrapper for a list query. */
export function DataState({ isLoading, isError, refetch, empty, emptyText, children, rows = 6 }: { isLoading: boolean; isError: boolean; refetch: () => void; empty: boolean; emptyText?: string; children: ReactNode; rows?: number }) {
  if (isLoading) return <SkeletonRows rows={rows} />;
  if (isError) return <ErrorState onRetry={refetch} />;
  if (empty) return <EmptyState title={t("hl.noData")} text={emptyText ?? t("hl.noDataText")} />;
  return <>{children}</>;
}

export function Metric({ label, value, unit, note, icon: Icon, accent, tone, testId, unitClassName, noteClassName, iconSize = 15, iconPlacement = "header" }: { label: string; value: ReactNode; unit?: string; note?: ReactNode; icon: React.ComponentType<{ size?: number; className?: string; strokeWidth?: number }>; accent?: boolean; tone?: "amber" | "red"; testId?: string; unitClassName?: string; noteClassName?: string; iconSize?: number; iconPlacement?: "header" | "bottom" }) {
  const metricValue = (
    <div className="sb-metric-row flex items-baseline gap-2">
      <strong className={cn("truncate text-[29.5px] leading-none tracking-[-1px] sm:text-[34px]", accent && "text-[#1e6fd9]", tone === "amber" && "text-[#b08126]", tone === "red" && "text-[#b65a54]")}><AnimatedMetric value={value} /></strong>
      {unit && <span className={cn("shrink-0 text-[11.5px] text-[#6f8094]", unitClassName)}>{unit}</span>}
    </div>
  );

  if (iconPlacement === "bottom") {
    return (
      <div className="hl-metric sb-dashboard-metric flex h-full min-w-0 flex-col p-4" data-testid={testId}>
        <span className="mb-3 text-[11.5px] font-medium text-[#60758e]">{label}</span>
        {metricValue}
        {/* Both the period badge and the illustration share the bottom edge.
            Keep the whole value above this row, so large numbers are not squeezed by the icon. */}
        <div className="mt-auto flex min-w-0 items-end justify-between gap-2 pt-1" data-testid={testId ? `${testId}-footer` : undefined}>
          {note ? (
            <p className={cn("flex min-w-0 flex-1 items-end text-[10.5px] text-[#8493a5] [overflow-wrap:anywhere]", noteClassName)}>{note}</p>
          ) : <span className="flex-1" />}
          <Icon size={iconSize} className="block shrink-0 text-[#7e9cc0]" strokeWidth={1.7} />
        </div>
      </div>
    );
  }

  return (
    <div className="hl-metric sb-dashboard-metric min-w-0 p-4" data-testid={testId}>
      <div className="mb-3 flex items-center justify-between">
        <span className="text-[11.5px] font-medium text-[#60758e]">{label}</span>
        <Icon size={iconSize} className={cn("text-[#7e9cc0]", iconSize !== 15 && "ml-2 shrink-0")} strokeWidth={1.7} />
      </div>
      {metricValue}
      {note && <p className={cn("mt-3 truncate text-[10.5px] text-[#8493a5]", noteClassName)}>{note}</p>}
    </div>
  );
}

/** Horizontal bar list — same hand-drawn style as the weighbridge dashboard (no chart library). */
export function Bars({
  items,
  unit,
  max: maxOverride,
  tripsLabel,
  testId,
}: {
  items: { label: string; sub?: string; value: number; trips?: number; share?: number }[];
  unit: string;
  max?: number;
  /** Word after the trip count; defaults to «boşaltma». */
  tripsLabel?: string;
  testId?: string;
}) {
  const max = maxOverride ?? Math.max(1, ...items.map((i) => i.value));
  const tripsWord = tripsLabel ?? t("hl.ov.trips").toLowerCase().replace(/\s*\(.*\)/, "");
  return (
    <div className="hl-bars space-y-2 px-4 pb-4" data-testid={testId}>
      {items.map((it, i) => (
        <div key={`${it.label}-${i}`} className="min-w-0">
          <div className="flex items-baseline justify-between gap-2 text-[12px]">
            <span className="min-w-0 truncate">
              <b>{it.label}</b>
              {it.sub && <span className="ml-1.5 text-[#7a8da4]">{it.sub}</span>}
            </span>
            <span className="shrink-0 tabular-nums text-[#30465f]">
              {it.trips !== undefined && <span className="mr-2 text-[#7a8da4]">{fmtNum(it.trips)} {tripsWord}</span>}
              <b>{qty(it.value)}</b> <span className="text-[#7a8da4]">{unit}</span>
              {it.share !== undefined && <span className="ml-2 text-[#7a8da4]">{pct(it.share)}</span>}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded bg-[#e6edf6]">
            <div className="sb-chart-bar h-full rounded bg-[#1e6fd9]" style={{ transform: `scaleX(${max > 0 ? Math.max(0.02, it.value / max) : 0})` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ filters

export function Select({ value, onChange, children, testId, className, ariaLabel, popover = false }: {
  value: string; onChange: (v: string) => void; children: ReactNode; testId?: string;
  className?: string; ariaLabel?: string; popover?: boolean;
}) {
  if (popover) return (
    <FilterSelect multiple={false} value={value ? [value] : []} onChange={items => onChange(items[0] ?? "")}
      testId={testId} ariaLabel={ariaLabel} className={cn("h-[31px]", className)} style={{ width: "auto" }}>
      {children}
    </FilterSelect>
  );
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={cn("sb-input h-[31px] min-w-0 max-w-full", className)} style={{ width: "auto" }} data-testid={testId} aria-label={ariaLabel}>
      {children}
    </select>
  );
}

export function MultiSelect<T extends string>({ fullWidth = false, className, ...props }: {
  value: T[]; onChange: (v: T[]) => void; children: ReactNode; testId?: string;
  className?: string; ariaLabel?: string; fullWidth?: boolean;
}) {
  return <FilterSelect {...props} className={cn("h-[31px]", className)} style={{ width: fullWidth ? "100%" : "auto" }} />;
}

// ------------------------------------------------------------------ export

export { buildQuery } from "./filter-query";

/** Excel link (streamed by the API) + browser print; print → «PDF kimi saxla» covers PDF. */
export function ExportButtons({ excelPath, disabled, testId = "export" }: { excelPath: string; disabled?: boolean; testId?: string }) {
  const { can } = useAuth();
  if (!can("hauling.export")) return null;
  return (
    <div className="hl-export no-print flex items-center gap-2">
      <a
        href={disabled ? undefined : `${apiBase}${excelPath}`}
        target="_blank"
        rel="noreferrer"
        aria-disabled={disabled}
        data-testid={`button-${testId}-excel`}
        className={cn("inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-md border border-[#d7e1ed] bg-[#fcfdff] px-3 text-[12.5px] font-semibold text-[#30465f] transition-colors hover:bg-[#eaf2fc]", disabled && "pointer-events-none opacity-50")}
      >
        <FileSpreadsheet size={13} />
        {t("hl.exp.excel")}
      </a>
      <Btn onClick={() => window.print()} disabled={disabled} testId={`button-${testId}-print`} title={t("hl.exp.printHint")}>
        <Printer size={13} />
        {t("hl.exp.print")}
      </Btn>
    </div>
  );
}

/** Header that only appears on paper. */
export function PrintHeader({ title, from, to, dateRanges }: { title: string; from?: string; to?: string; dateRanges?: string }) {
  return (
    <div className="hidden print:block mb-3 border-b border-[#0b1f3a] pb-2">
      <div className="text-[14.5px] font-bold">{t("hl.printTitle")}</div>
      <div className="text-[12.5px]">{title}{from && to ? ` · ${dateRanges ? periodCaption({ from, to, dateRanges }) : t("hl.printPeriod", { from: fmtD(from), to: fmtD(to) })}` : ""}</div>
      <div className="text-[10px] text-[#4a607a]">{t("hl.printAt", { time: fmtDT(new Date().toISOString()) })}</div>
    </div>
  );
}
