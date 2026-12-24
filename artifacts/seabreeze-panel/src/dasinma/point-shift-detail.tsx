import { useBreakpoint } from "@/hooks/use-breakpoint";
import { PhoneFilters } from "./phone";
import { templateIndex } from "@/lib/registration-template-search";
import { useEffect, useMemo, useState } from "react";
import type { WritingKind } from "@/lib/writing";
import { searchWriting } from "@/components/sb/writing-assist";
import { SearchField } from "@/components/sb/search-field";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { liveFreshness } from "@/lib/live-updates";
import type { HaulingReceiptList } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Btn, Pager } from "@/components/sb/ui";
import { apiBase, fmtDT, fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { SOURCES, SourceMarks, sourceLabel, when } from "./operations";
import { periodCaption, buildQuery, MultiSelect, DataState, HAULING_REFRESH_MS, MissingMark, qty, Table, Td, totalsText, unitWord, type UnitLine } from "./shared";

export type PointShiftDetailSelection = {
  pointKey: string;
  name: string;
  part: "open" | "day" | "night" | "total";
  dateFrom: string;
  dateTo: string;
  dateRanges?: string;
  startedAt?: string;
  sourceTrips?: number | null;
  sourceTotals?: UnitLine[];
};

type DetailResponse = HaulingReceiptList & { vehicles: number };
const PAGE_SIZE = 50;
type ColumnKey =
  | "filterReceiptNo" | "filterDate" | "filterTime" | "filterPlate"
  | "filterDriver" | "filterCard" | "filterFrom" | "filterPoint"
  | "filterProject" | "filterTransportType" | "filterQuantity" | "filterTrips"
  | "filterContractor" | "filterShift" | "filterOperator" | "filterPrintCount"
  | "filterNote";
const writingByColumn: Partial<Record<ColumnKey, WritingKind>> = {
  filterProject: "project", filterFrom: "project", filterPoint: "place", filterTransportType: "material",
  filterDriver: "person", filterOperator: "person", filterContractor: "company", filterNote: "text",
};
type ColumnFilters = Partial<Record<ColumnKey, string>> & { filterSource?: string[] };
const hasFilters = (filters: ColumnFilters) => Object.values(filters).some(value => Array.isArray(value) ? value.length > 0 : !!value?.trim());

function sameTotals(a: readonly UnitLine[], b: readonly UnitLine[]): boolean {
  const sum = (lines: readonly UnitLine[]) => {
    const m = new Map<string | null, number>();
    for (const line of lines) m.set(line.unit, (m.get(line.unit) ?? 0) + line.quantity);
    return m;
  };
  const x = sum(a), y = sum(b);
  return [...new Set([...x.keys(), ...y.keys()])].every(unit => Math.abs((x.get(unit) ?? 0) - (y.get(unit) ?? 0)) < 0.005);
}

export function pointReceiptsQuery(selection: PointShiftDetailSelection, page = 1, applied: ColumnFilters = {}) {
  const { pointKey, part, dateFrom, dateTo, dateRanges, startedAt } = selection;
  const params = { pointKey, part, dateFrom, dateTo, dateRanges, startedAt, ...applied, page, pageSize: PAGE_SIZE };
  return queryOptions({
    queryKey: ["/api/hauling/point-shift-receipts", params],
    queryFn: async ({ signal }): Promise<DetailResponse> => {
      const response = await fetch(apiBase + "/hauling/point-shift-receipts" + buildQuery(params), { credentials: "include", signal, cache: "no-store" });
      if (!response.ok) throw new Error("Point shift receipts: HTTP " + response.status);
      return await response.json() as DetailResponse;
    },
    refetchInterval: HAULING_REFRESH_MS,
    staleTime: liveFreshness(),
    gcTime: 90_000,
  });
}

/** A receipt-style read-only list; the selected point and period are captured
 * at the click, independently of the parent screen's subsequent live refresh. */
export function PointShiftDetail({ selection, onClose }: { selection: PointShiftDetailSelection; onClose: () => void }) {
  const desktop = useBreakpoint("lg");
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<ColumnFilters>({});
  const [applied, setApplied] = useState<ColumnFilters>(draft);
  useEffect(() => {
    if (draft === applied) return;
    const timer = window.setTimeout(() => { setPage(1); setApplied(draft); }, 300);
    return () => window.clearTimeout(timer);
  }, [draft, applied]);
  const setFilter = (key: ColumnKey, value: string) => setDraft(previous => ({ ...previous, [key]: value }));
  const clearFilters = () => {
    const empty: ColumnFilters = {};
    setDraft(empty);
    setApplied(empty);
    setPage(1);
  };
  const { part, dateFrom, dateTo, dateRanges, startedAt } = selection;
  const query = useQuery(pointReceiptsQuery(selection, page, applied));
  const data = query.isError ? undefined : query.data;
  const names = useMemo(() => {
    const rows = data?.items ?? [];
    const column = (read: (r: DetailResponse["items"][number]) => string | null | undefined) =>
      templateIndex(rows.map(r => read(r) ?? ""), [], "senders");
    return {
      filterDriver: column(r => r.driverName), filterOperator: column(r => r.operatorName),
      filterContractor: column(r => r.contractorName), filterProject: column(r => r.projectName),
      filterFrom: column(r => r.fromPlace ?? r.projectName), filterPoint: column(r => r.pointName),
      filterTransportType: column(r => r.transportTypeName),
    } as Partial<Record<ColumnKey, ReturnType<typeof templateIndex>>>;
  }, [data]);
  const periodText = periodCaption({ from: dateFrom, to: dateTo, dateRanges });
  const description = part === "open"
    ? t("hl.sh.detailOpenPeriod", { from: fmtDT(startedAt) })
    : `${periodText} · ${t(part === "day" ? "hl.sh.detailDay" : part === "night" ? "hl.sh.detailNight" : "hl.sh.detailTotal")}`;
  const mismatch = part === "open" && !hasFilters(applied) && data && ((selection.sourceTrips != null && selection.sourceTrips !== data.trips) || !sameTotals(selection.sourceTotals ?? [], data.totals));
  const input = (key: ColumnKey, label: string, type: "text" | "number" | "date" | "time" = "text") => type === "text" ? (
    <SearchField compact className="w-full"
      {...searchWriting(writingByColumn[key], names[key])}
      value={draft[key] ?? ""} onChange={text => setFilter(key, text)}
      aria-label={label} title={label} placeholder={t("common.search")} maxLength={160} testId={`point-shift-${key}`} />
  ) : (
    <input
      type={type}
      value={draft[key] ?? ""}
      onChange={e => setFilter(key, e.target.value)}
      aria-label={label}
      title={label}
      placeholder={type === "number" ? "=" : undefined}
      min={type === "number" && key !== "filterQuantity" ? 0 : undefined}
      step={type === "number" ? (key === "filterQuantity" ? "any" : 1) : undefined}
      className="sb-input sb-search-lookup !h-[30px] block box-border w-full min-w-0 max-w-full px-2 text-left text-[11.5px] font-normal"
      data-testid={`point-shift-${key}`}
    />
  );
  const column = (label: string, key: ColumnKey, type: "text" | "number" = "text") => ({
    label,
    field: <div className={`space-y-1.5 ${type === "number" ? "min-w-[80px]" : "min-w-[112px]"}`}>
      <div>{label}</div>
      {input(key, label, type)}
    </div>,
  });
  const columns = [
    column(t("hl.col.receiptNo"), "filterReceiptNo"),
    { label: t("hl.sh.detailDateTime"), field: <div className="hl-time w-[284px] min-w-[284px] space-y-1.5">
      <div>{t("hl.sh.detailDateTime")}</div>
      {/* Native date/time controls need separate, bounded tracks inside one
          table header. Two full-width inline inputs would overflow into the
          vehicle and driver filters. Keep both controls in this column. */}
      <div className="grid w-full grid-cols-[160px_118px] gap-1.5" data-testid="point-shift-date-time-filters">
        <div className="min-w-0">{input("filterDate", t("hl.col.date"), "date")}</div>
        <div className="min-w-0">{input("filterTime", t("hl.sh.detailTime"), "time")}</div>
      </div>
    </div> },
    column(t("hl.col.plate"), "filterPlate"),
    column(t("hl.col.driver"), "filterDriver"),
    column(t("hl.col.card"), "filterCard"),
    column(t("hl.col.from"), "filterFrom"),
    column(t("hl.dash.to"), "filterPoint"),
    column(t("hl.col.project"), "filterProject"),
    column(t("hl.col.type"), "filterTransportType"),
    column(t("hl.col.quantity"), "filterQuantity", "number"),
    column(t("hl.sh.registrationTrips"), "filterTrips", "number"),
    column(t("hl.col.contractor"), "filterContractor"),
    column(t("hl.col.shiftNo"), "filterShift"),
    column(t("hl.col.operator"), "filterOperator"),
    column(t("hl.col.printCount"), "filterPrintCount", "number"),
    { label: t("hl.col.source"), field: <div className="min-w-[132px] space-y-1.5">
      <div>{t("hl.col.source")}</div>
      <MultiSelect fullWidth className="!h-[30px] px-2 text-left font-normal" ariaLabel={t("hl.col.source")} value={draft.filterSource ?? []}
        onChange={filterSource => setDraft(prev => ({ ...prev, filterSource }))} testId="point-shift-filterSource">
        <option value="">{t("common.all")}</option>
        {SOURCES.map(source => <option key={source} value={source}>{sourceLabel(source)}</option>)}
      </MultiSelect>
    </div> },
    column(t("hl.col.note"), "filterNote"),
  ];
  const head = columns.map(c => desktop ? c.field : c.label);
  const filterActions = (
    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#60758e]">
      <span>{t("hl.sh.detailColumnFilters")}</span>
      <Btn onClick={clearFilters} disabled={!hasFilters(draft) && !hasFilters(applied)} testId="clear-point-shift-filters">{t("hl.sh.detailClearFilters")}</Btn>
    </div>
  );
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="hl-detail w-[96vw] max-w-[1440px] grid-cols-[minmax(0,1fr)] gap-3 border-[#dce5ef] bg-[#fcfdff] p-5 text-[#0b1f3a] sm:rounded-xl" data-testid="dialog-point-shift-detail">
        <DialogHeader className="pr-8">
          <DialogTitle className="text-[18px] font-bold">{selection.name} — {t("hl.sh.detailTitle")}</DialogTitle>
          <DialogDescription className="text-[12.5px] text-[#6f8298]">{description}</DialogDescription>
        </DialogHeader>
        {data && (
          <>
            <div className="hl-figures grid grid-cols-1 gap-2 sm:grid-cols-3">
              {[{ label: t("hl.sh.registrationTrips"), value: fmtNum(data.trips) }, { label: t("hl.col.quantity"), value: data.totals.length ? totalsText(data.totals) : "0" }, { label: t("hl.dash.uniqueVehicles"), value: fmtNum(data.vehicles) }].map(m => (
                <div key={m.label} className="min-w-0 rounded-md border border-[#dce5ef] bg-[#f3f7fc] px-3 py-2">
                  <div className="text-[11.5px] font-medium text-[#60758e]">{m.label}</div>
                  <b className="break-words text-[21px] text-[#1763c5]">{m.value}</b>
                </div>
              ))}
            </div>
            {mismatch && <p className="rounded-md border border-[#eeddb7] bg-[#fff8e8] px-3 py-2 text-[12px] text-[#79581a]" data-testid="point-shift-source-mismatch">{t("hl.sh.detailSourceMismatch")}</p>}
          </>
        )}
        {desktop ? filterActions : <PhoneFilters count={Object.values(draft).filter(v => v?.length).length}>
          {filterActions}
          <div className="hl-detail-filters">
            {columns.map(c => <div key={c.label}>{c.field}</div>)}
          </div>
        </PhoneFilters>}
        <div className="min-w-0 overflow-hidden rounded-md border border-[#dce5ef]">
            <Table head={head} phone={{ primary: [0, 1, 2, 9] }} right={[9, 10, 14]} testId="table-point-shift-receipts">
              {(!data || data.total === 0) && (
                <tr><td colSpan={head.length}>
                  <DataState isLoading={query.isLoading} isError={query.isError} refetch={() => void query.refetch()} empty={!!data && data.total === 0}>{null}</DataState>
                </td></tr>
              )}
              {data?.items.map(r => (
                <tr key={r.id} data-testid={`row-point-shift-receipt-${r.id}`}>
                  <Td><b>{r.receiptNo ?? "—"}</b>{r.missingInSource && <MissingMark />}</Td>
                  <Td className="whitespace-nowrap">{when(r)}</Td>
                  <Td className="whitespace-nowrap"><b>{r.plateNumber ?? "—"}</b></Td>
                  <Td>{r.driverName ?? "—"}</Td>
                  <Td>{r.cardNo ?? (r.isCardless ? t("hl.col.noCard") : "—")}</Td>
                  <Td>{r.fromPlace ?? r.projectName ?? "—"}</Td>
                  <Td>{r.pointName ?? selection.name}</Td>
                  <Td>{r.projectName ?? "—"}</Td>
                  <Td>{r.transportTypeName ?? "—"}</Td>
                  <Td right className="whitespace-nowrap"><b>{qty(r.quantity)}</b> {unitWord(r.unitName)}</Td>
                  <Td right>{fmtNum(r.trips)}</Td>
                  <Td>{r.contractorName ?? "—"}</Td>
                  <Td>{r.shiftNo ?? r.shiftLabel ?? "—"}</Td>
                  <Td>{r.operatorName ?? "—"}</Td>
                  <Td right>{r.printCount ?? "—"}</Td>
                  <Td><SourceMarks sources={r.sources} /></Td>
                  <Td>{r.note ?? "—"}</Td>
                </tr>
              ))}
              {data && data.total > 0 && <tr className="hl-detail-total border-t border-[#dce5ef] bg-[#f3f7fc] font-semibold">
                <td colSpan={9} className="px-3 py-2">{t("hl.sh.leadSum")}</td>
                <Td right>{data.totals.length ? totalsText(data.totals) : "0"}</Td><Td right>{fmtNum(data.trips)}</Td>
                <td colSpan={6} />
              </tr>}
            </Table>
            {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} shown={data.items.length} onPage={setPage} />}
        </div>
        <div className="flex justify-end"><Btn onClick={onClose} testId="button-close-point-shift-detail">{t("common.close")}</Btn></div>
      </DialogContent>
    </Dialog>
  );
}
