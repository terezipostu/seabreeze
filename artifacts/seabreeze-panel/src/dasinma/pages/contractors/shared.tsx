import { DateTimeField } from "@/components/sb/date-time-field";
/**
 * «Podratçı hesabatları» — helpers shared by the summary, rows and import
 * screens. The data comes from uploaded contractor workbooks, not from ADS,
 * so these screens do not show the ADS status banner; instead every page
 * carries a one-line source note.
 */
import { useViewState } from "@/lib/view-memory";
import { FileSpreadsheet } from "lucide-react";
import { getGetContractorReportFiltersQueryKey, useGetContractorReportFilters } from "@workspace/api-client-react";
import { t, tk, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { selectedPeriod, togglePeriod, type SelectedRange } from "../../period-selection";
import { BASE, bakuYmd, fmtD, periodRange, periodCaption } from "../../shared";

export const CR_BASE = `${BASE}/podratci`;

// ------------------------------------------------------------------ period (with «all»)

export type ReportPeriodKey = "all" | "month" | "lastMonth" | "year" | "custom";
const REPORT_PERIODS: ReportPeriodKey[] = ["all", "month", "lastMonth", "year", "custom"];

/**
 * Reports arrive monthly and often months late, so the default is the whole
 * imported history («Bütün dövr») rather than today / this week.
 */
export function useReportPeriod(initial?: URLSearchParams) {
  const remember = !initial?.size;
  const [keys, setKeys] = useViewState<ReportPeriodKey[]>("periodKeys", () => {
    const requested = initial?.getAll("periodKey") ?? [];
    const selected = REPORT_PERIODS.filter(k => k !== "all" && requested.includes(k));
    if (selected.length) return selected;
    return initial?.get("dateFrom") && initial.get("dateTo") ? ["custom"] : ["all"];
  }, remember);
  const [custom, setCustom] = useViewState("periodRange", () => {
    const from = initial?.get("customFrom") || initial?.get("dateFrom");
    const to = initial?.get("customTo") || initial?.get("dateTo");
    return from && to && Number.isFinite(Date.parse(from)) && Number.isFinite(Date.parse(to)) ? { from, to } : periodRange("month");
  }, remember);
  const setKey = (key: ReportPeriodKey) => setKeys(current => {
    if (key === "all" || current.includes("all")) return [key];
    if (current.length === 1 && current[0] === key) return ["all"];
    return togglePeriod(current, key);
  });
  const active = keys.filter(k => k !== "all");
  const range: Partial<SelectedRange> = active.length ? selectedPeriod(active, custom, bakuYmd()).range : {};
  const link = { periodKey: active, ...(keys.includes("custom") && { customFrom: custom.from, customTo: custom.to }) };
  return { keys, setKey, range, custom, setCustom, link };
}

export function ReportPeriodPicker({ period, testId = "cr-period" }: { period: ReturnType<typeof useReportPeriod>; testId?: string }) {
  return (
    <div className="sb-period-picker flex flex-wrap items-center gap-2">
      <div className="hl-contract-period sb-period-presets flex flex-wrap gap-1 rounded-md border border-[#d7e1ed] bg-[#fcfdff] p-1" role="group">
        {REPORT_PERIODS.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={period.keys.includes(k)}
            onClick={() => period.setKey(k)}
            data-testid={`button-${testId}-${k}`}
            className={cn("h-7 rounded px-2.5 text-[12px] font-semibold transition-colors", period.keys.includes(k) ? "bg-[#1e6fd9] text-white" : "text-[#4a607a] hover:bg-[#eaf2fc]")}
          >
            {period.keys.includes(k) && <span aria-hidden="true">✓ </span>}{k === "all" ? t("hl.cr.p.all") : t(`hl.p.${k}` as TKey)}
          </button>
        ))}
      </div>
      {period.keys.includes("custom") && (
        <div className="sb-period-dates sb-filter-row flex min-w-0 flex-wrap items-center gap-1.5">
          <label className="sb-period-bound">
            <span>{t("hl.p.from")}</span>
            <DateTimeField clearable={false} type="date" className="sb-input" value={period.custom.from} max={period.custom.to} onChange={(e) => period.setCustom({ ...period.custom, from: e.target.value || period.custom.from })} aria-label={t("hl.p.from")} data-testid="input-cr-period-from" />
          </label>
          <span className="text-[12.5px] text-[#7a8da4]">—</span>
          <label className="sb-period-bound">
            <span>{t("hl.p.to")}</span>
            <DateTimeField clearable={false} type="date" className="sb-input" value={period.custom.to} min={period.custom.from} onChange={(e) => period.setCustom({ ...period.custom, to: e.target.value || period.custom.to })} aria-label={t("hl.p.to")} data-testid="input-cr-period-to" />
          </label>
        </div>
      )}
      <span className="sb-period-caption text-[12px] text-[#7a8da4]" data-testid="text-cr-period-range">
        {period.range.from && period.range.to ? periodCaption({ from: period.range.from, to: period.range.to, dateRanges: period.range.dateRanges }) : t("hl.cr.p.allRange")}
      </span>
    </div>
  );
}

// ------------------------------------------------------------------ misc

export function SourceNote() {
  return (
    <p className="no-print mb-3 inline-flex items-center gap-1.5 text-[12px] text-[#7a8da4]" data-testid="text-cr-source">
      <FileSpreadsheet size={12} className="shrink-0 text-[#3f8a5f]" />
      {t("hl.cr.source")}
    </p>
  );
}

export function useContractorFilters() {
  return useGetContractorReportFilters({ query: { queryKey: getGetContractorReportFiltersQueryKey(), staleTime: 60_000 } });
}

/** «2026-01» → «Yan 2026» (the short month name follows the interface language). */
export function monthLabel(ym: string): string {
  const m = ym.match(/^(\d{4})-(\d{2})/);
  if (!m) return ym;
  const month = Number(m[2]);
  return `${month >= 1 && month <= 12 ? tk("monthShort", String(month)) : m[2]} ${m[1]}`;
}

/** Period text for the print header / notes: «01.01.2026 — 31.01.2026» or «bütün dövr». */
export function periodText(from: string | null | undefined, to: string | null | undefined): string {
  if (from && to) return from === to ? fmtD(from) : `${fmtD(from)} — ${fmtD(to)}`;
  return t("hl.cr.p.allRange");
}
