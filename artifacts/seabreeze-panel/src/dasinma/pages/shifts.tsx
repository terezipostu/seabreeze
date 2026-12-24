import { visibleClock } from "@/lib/visible-clock";
import { dateParams, type SelectedRange } from "../period-selection";
import { isLive, liveFreshness } from "@/lib/live-updates";
import { keepPreviousData, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useReadIntent } from "@/lib/use-read-intent";
import { useViewState } from "@/lib/view-memory";
import { useEffect, useMemo, useState } from "react";

import { useAuth } from "@/lib/auth";
import { getListHaulingShiftsQueryKey, getListHaulingShiftsQueryOptions, useListHaulingShifts, type HaulingShiftStatus } from "@workspace/api-client-react";
import { Page, Pager, Pill } from "@/components/sb/ui";
import { apiBase, elapsed, fmtDT, fmtNum } from "@/lib/format";
import { t, type TKey } from "@/i18n";
import { NameFilters, useNameFilters } from "../operations";
import { PointShiftDetail, pointReceiptsQuery, type PointShiftDetailSelection } from "../point-shift-detail";
import { pointShiftPeriod } from "../point-shift-period";
import { PointShiftAnalytics, type PointAnalyticsRow } from "../point-shift-analytics";
import { DataState, HAULING_REFRESH_MS, MissingMark, PeriodPicker, MultiSelect, StatusBanner, Table, Td, buildQuery, fmtD, isHaulingLeadership, totalsText, useListPage, useHaulingPeriod, type UnitLine } from "../shared";

const PAGE_SIZE = 50;

export default function Shifts() {
  const { session } = useAuth();
  return isHaulingLeadership(session.user.role) ? <LeadershipShifts /> : <OriginalShifts />;
}

function OriginalShifts() {
  const period = useHaulingPeriod("week");
  const filters = useNameFilters();
  const point = filters.params.point;
  const [st, setSt] = useViewState<HaulingShiftStatus[]>("st", []);
  const base = { ...dateParams(period.range), point, status: st.length ? st : undefined };
  const [page, setPage] = useListPage(base);

  const openParams = { status: ["open" as const], pageSize: 50 };
  const open = useListHaulingShifts(openParams, { query: { queryKey: getListHaulingShiftsQueryKey(openParams), refetchInterval: 60_000 } });
  const params = { ...base, page, pageSize: PAGE_SIZE };
  const list = useListHaulingShifts(params, { query: { queryKey: getListHaulingShiftsQueryKey(params), placeholderData: (prev) => prev } });
  const data = list.data;
  const qc = useQueryClient();
  function prepare(page: number, range = period.range) {
    if (!isLive() || list.isPlaceholderData) return;
    const input = { ...params, page, ...dateParams(range) };
    return qc.prefetchQuery({ ...getListHaulingShiftsQueryOptions(input), retry: false });
  }

  const row = (s: NonNullable<typeof data>["items"][number]) => (
    <tr key={s.id} data-testid={`row-shift-${s.id}`}>
      <Td>
        <b>{s.shiftNo ?? s.title ?? "—"}</b>{s.missingInSource && <MissingMark />}
        {s.historical && <span className="ml-1.5 whitespace-nowrap rounded bg-[#e5f4ee] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#26775e]" data-testid="mark-historical">{t("hl.sh.historical")}</span>}
      </Td>
      <Td>{s.pointName ?? "—"}</Td>
      <Td>{s.operatorName ?? "—"}</Td>
      {/* A shift known from a workbook has its day only: no hour is made up for it. */}
      <Td>{s.startedAt ? fmtDT(s.startedAt) : s.shiftDate ? fmtD(s.shiftDate) : "—"}</Td>
      <Td>{s.endedAt ? fmtDT(s.endedAt) : s.status === "open" && s.startedAt ? <span className="text-[#26775e]">{elapsed(s.startedAt)}</span> : "—"}</Td>
      <Td right>{fmtNum(s.unloadCount)}</Td>
      <Td right><b>{totalsText(s.totals)}</b></Td>
      <Td><Pill tone={s.status === "open" ? "active" : "archive_import"}>{s.status === "open" ? t("hl.sh.open") : t("hl.sh.closed")}</Pill></Td>
    </tr>
  );
  const head = [t("hl.col.shiftNo"), t("hl.col.point"), t("hl.col.operator"), t("hl.col.start"), t("hl.col.end"), t("hl.col.unloadCount"), t("hl.col.quantity"), t("common.status")];

  return (
    <Page title={t("hl.sh.title")} sub={t("hl.sh.sub")}>
      <StatusBanner />
      {open.data && open.data.items.length > 0 && (
        <section className="sb-card mb-4" data-testid="section-open-shifts">
          <div className="flex items-center gap-2 px-4 py-3">
            <h2 className="sb-section">{t("hl.sh.openNow")}</h2>
            <span className="ml-auto rounded bg-[#e5f4ee] px-1.5 py-0.5 text-[11.5px] font-semibold text-[#26775e]">{open.data.total}</span>
          </div>
          <Table head={head} phone={{ primary: [0, 1, 3, 7] }} right={[5, 6]} testId="table-open-shifts">{open.data.items.map(row)}</Table>
        </section>
      )}
      <div className="mb-3 flex flex-col gap-2">
        <PeriodPicker period={period} onPrepare={key => prepare(1, period.preview(key))} />
        <NameFilters filters={filters} testId="shifts" only={["point"]}>
          <MultiSelect value={st} onChange={setSt} testId="select-shifts-status" ariaLabel={t("hl.f.status")}>
            <option value="">{t("hl.f.status")}: {t("common.all")}</option>
            <option value="open">{t("hl.sh.open")}</option>
            <option value="closed">{t("hl.sh.closed")}</option>
          </MultiSelect>
        </NameFilters>
      </div>
      <section className="sb-card">
        <DataState isLoading={list.isLoading} isError={list.isError} refetch={() => void list.refetch()} empty={!!data && data.items.length === 0}>
          <Table head={head} phone={{ primary: [0, 1, 3, 7] }} right={[5, 6]} testId="table-shifts">{data?.items.map(row)}</Table>
          {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} shown={data.items.length} onPage={setPage} onPrepare={prepare} />}
        </DataState>
      </section>
    </Page>
  );
}


type ShiftTotals = { trips: number; totals: UnitLine[] };
type PointActivity = PointAnalyticsRow & {
  pointNo: number;
  open: { startedAt: string; unloadCount: number | null; totals: UnitLine[] } | null;
  day: ShiftTotals;
  night: ShiftTotals;
  total: ShiftTotals;
  untimed: ShiftTotals;
  outside: ShiftTotals;
};
type ActivityResponse = { dateRanges?: string; dateFrom: string; dateTo: string; points: PointActivity[] };
type ShiftPart = "day" | "night" | "total" | "untimed" | "outside";

function sumActivity(points: PointActivity[], part: ShiftPart): ShiftTotals {
  const units = new Map<string | null, UnitLine>();
  let trips = 0;
  for (const point of points) {
    trips += point[part].trips;
    for (const line of point[part].totals) {
      const existing = units.get(line.unit);
      if (existing) existing.quantity += line.quantity;
      else units.set(line.unit, { ...line });
    }
  }
  return { trips, totals: [...units.values()] };
}

const PARTS: { key: Exclude<ShiftPart, "untimed" | "outside">; title: TKey }[] = [
  { key: "day", title: "hl.sh.leadDay" },
  { key: "night", title: "hl.sh.leadNight" },
  { key: "total", title: "hl.sh.leadTotal" },
];

function activityQuery(range: SelectedRange) {
  const params = { ...dateParams(range) };
  return queryOptions({
    queryKey: ["/api/hauling/point-shift-activity", params],
    queryFn: async ({ signal }): Promise<ActivityResponse> => {
      const response = await fetch(apiBase + "/hauling/point-shift-activity" + buildQuery(params), {
        credentials: "include", signal, cache: "no-store",
      });
      if (!response.ok) throw new Error("Point activity: HTTP " + response.status);
      return await response.json() as ActivityResponse;
    },
    refetchInterval: HAULING_REFRESH_MS,
    staleTime: liveFreshness(),
  });
}

function LeadershipShifts() {
  const period = useHaulingPeriod("today");
  // Update elapsed time even when the server returns unchanged cached rows.
  // Never replace the actual opening timestamp with a scheduled shift time.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => visibleClock(() => setNow(new Date()), 5_000), []);
  const [pointKeys, setPointKeys] = useViewState<string[]>("pointKeys", []);
  const [pointStatus, setPointStatus] = useViewState<HaulingShiftStatus[]>("pointStatus", []);
  const [detail, setDetail] = useState<PointShiftDetailSelection | null>(null);
  // Both shifts belong to the selected Baku calendar day.
  const { range } = period;
  const qc = useQueryClient();
  const activity = useQuery({ ...activityQuery(range), placeholderData: keepPreviousData });
  const { choices, report } = pointShiftPeriod(activity.data, range);
  const points = report?.points ?? [];
  const intent = useReadIntent<PointShiftDetailSelection>(selection => {
    if (!isLive()) return;
    return qc.prefetchQuery({ ...pointReceiptsQuery(selection), retry: false });
  });
  const selectionFor = (point: PointActivity, part: PointShiftDetailSelection["part"]): PointShiftDetailSelection => {
    const open = part === "open" ? point.open : null;
    return {
      pointKey: point.key,
      name: point.name ?? "—",
      part,
      ...dateParams(range),
      startedAt: open?.startedAt,
      sourceTrips: open?.unloadCount,
      sourceTotals: open?.totals,
    };
  };
  const pointLink = (p: PointActivity, part: PointShiftDetailSelection["part"]) => (
    <button type="button" {...intent(selectionFor(p, part))} className="text-left font-semibold text-[#1763c5] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b4d2fa]" onClick={e => { e.stopPropagation(); setDetail(selectionFor(p, part)); }} data-testid={`open-point-detail-${part}-${p.pointNo}`}>
      {p.name ?? "—"}
    </button>
  );
  const openPoints = choices.filter(p => p.open !== null);
  const selected = useMemo(() => points.filter(p =>
    (!pointKeys.length || pointKeys.includes(p.key)) && (!pointStatus.length || pointStatus.includes(p.open === null ? "closed" : "open")),
  ), [points, pointKeys, pointStatus]);
  const untimed = sumActivity(selected, "untimed");
  const outside = sumActivity(selected, "outside");
  const openHead = [
    t("hl.sh.leadPointNo"), t("hl.col.point"), t("hl.col.operator"), t("hl.sh.leadStart"),
    t("hl.sh.leadElapsed"), t("hl.sh.registrationTrips"), t("hl.col.quantity"), t("common.status"),
  ];
  const partHead = [
    t("hl.sh.leadPointNo"), t("hl.col.point"), t("hl.sh.registrationTrips"), t("hl.col.quantity"),
  ];

  return (
    <div className="sb-point-shifts-page sb-enter">
      <div className="shrink-0">
        <h1 className="text-[25px] font-bold leading-8 tracking-[-.7px] sm:text-[27px]" data-testid="text-page-title">{t("hl.nav.pointShifts")}</h1>
        <p className="mt-0.5 text-[12.5px] text-[#73849a]">{t("hl.sh.leadSub")}</p>
      </div>
      <div className="shrink-0 empty:hidden"><StatusBanner /></div>
      <div className="sb-point-shifts-layout">
        <div className="sb-point-shifts-tables">
      <section className="sb-card sb-point-shifts-table" data-testid="section-open-shifts">
        <div className="sb-point-shifts-table-title flex items-center gap-2 px-4 py-3">
          <h2 className="sb-section">{t("hl.sh.leadOpen")}</h2>
          <span className="ml-auto rounded bg-[#e5f4ee] px-1.5 py-0.5 text-[11.5px] font-semibold text-[#26775e]">{activity.data ? openPoints.length : "—"}</span>
        </div>
          <Table head={openHead} phone={{ primary: [0, 1, 4, 5, 6, 7] }} right={[5, 6]} testId="table-open-shifts">
            {openPoints.length === 0 && <tr><td colSpan={openHead.length} className="px-3 py-2 text-center text-[#60758e]"><PointTableState loading={activity.isLoading} error={activity.isError} retry={() => void activity.refetch()} /></td></tr>}
            {openPoints.map(p => (
              <tr key={p.key} className="sb-click" onClick={() => setDetail(selectionFor(p, "open"))} data-testid={`row-active-point-${p.pointNo}`}>
                <Td><b>{p.pointNo}</b></Td>
                <Td>{pointLink(p, "open")}</Td>
                <Td>{t("hl.sh.leadOperators")}</Td>
                <Td testId={`point-opened-at-${p.pointNo}`}>{fmtDT(p.open!.startedAt)}</Td>
                <Td testId={`point-open-duration-${p.pointNo}`}><span className="text-[#26775e]">{elapsed(p.open!.startedAt, now)}</span></Td>
                <Td right>{fmtNum(p.open!.unloadCount)}</Td>
                <Td right><b>{p.open!.totals.length ? totalsText(p.open!.totals) : "0"}</b></Td>
                <Td><Pill tone="active">{t("hl.sh.open")}</Pill></Td>
              </tr>
            ))}
          </Table>
      </section>

      <div className="sb-point-shifts-filters flex shrink-0 flex-col gap-1.5">
        <PeriodPicker period={period} onPrepare={key => {
          if (!isLive()) return;
          return qc.prefetchQuery({ ...activityQuery(period.preview(key)), retry: false });
        }} />
        <div className="hl-fields flex flex-wrap items-center gap-2">
          <MultiSelect value={pointKeys} onChange={setPointKeys} testId="select-shifts-point" ariaLabel={t("hl.col.point")}>
            <option value="">{t("hl.col.point")}: {t("common.all")}</option>
            {pointKeys.filter(key => !choices.some(p => p.key === key)).map(key => <option key={key} value={key}>—</option>)}
            {choices.map(p => <option key={p.key} value={p.key}>{p.name ?? "—"}</option>)}
          </MultiSelect>
          <MultiSelect value={pointStatus} onChange={setPointStatus} testId="select-shifts-status" ariaLabel={t("hl.sh.leadStatus")}>
            <option value="">{t("hl.sh.leadStatus")}: {t("common.all")}</option>
            <option value="open">{t("hl.sh.open")}</option>
            <option value="closed">{t("hl.sh.closed")}</option>
          </MultiSelect>
        </div>
        <p className="text-[11.5px] leading-tight text-[#60758e]">{t("hl.sh.leadPeriodNote")}</p>
        {outside.trips > 0 && <p className="text-[11px] leading-tight text-[#60758e]" data-testid="shift-outside-note">{t("hl.sh.leadOutside", { trips: fmtNum(outside.trips), quantity: totalsText(outside.totals) })}</p>}
        {untimed.trips > 0 && <p className="text-[11px] leading-tight text-[#60758e]" data-testid="shift-untimed-note">{t("hl.sh.leadUntimed", { trips: fmtNum(untimed.trips), quantity: totalsText(untimed.totals) })}</p>}
      </div>
          {PARTS.map(part => {
            // Show only points that actually recorded hauling in this report.
            // The combined report includes a point if either shift has trips.
            const partPoints = selected.filter(p => p[part.key].trips > 0);
            const sum = sumActivity(partPoints, part.key);
            return (
              <section key={part.key} className="sb-card sb-point-shifts-table" data-testid={`section-point-shifts-${part.key}`}>
                <div className="sb-point-shifts-table-title px-4 py-3"><h2 className="sb-section">{t(part.title)}</h2></div>
                <Table head={partHead} right={[2, 3]} testId={`table-point-shifts-${part.key}`}>
                  {partPoints.length === 0 && (
                    <tr><td colSpan={partHead.length} className="px-3 py-2 text-center text-[12.5px] text-[#60758e]"><PointTableState loading={activity.isLoading || activity.isPlaceholderData} error={activity.isError} retry={() => void activity.refetch()} /></td></tr>
                  )}
                  {partPoints.map(p => (
                    <tr key={p.key} className="sb-click" onClick={() => setDetail(selectionFor(p, part.key))} data-testid={`row-point-shift-${part.key}-${p.pointNo}`}>
                      <Td><b>{p.pointNo}</b></Td>
                      <Td>{pointLink(p, part.key)}</Td>
                      <Td right>{fmtNum(p[part.key].trips)}</Td>
                      <Td right><b>{p[part.key].totals.length ? totalsText(p[part.key].totals) : "0"}</b></Td>
                    </tr>
                  ))}
                  {report && <tr className="sb-point-shifts-total border-t border-[#dce5ef] bg-[#f3f7fc] font-semibold">
                    <Td>{""}</Td><Td>{t("hl.sh.leadSum")}</Td>
                    <Td right>{fmtNum(sum.trips)}</Td><Td right>{sum.totals.length ? totalsText(sum.totals) : "0"}</Td>
                  </tr>}
                </Table>
              </section>
            );
          })}
        </div>
        <PointShiftAnalytics points={activity.isError ? undefined : report?.points} selected={selected} now={now} />
      </div>
      {detail && <PointShiftDetail
        selection={{ ...detail, name: points.find(p => p.key === detail.pointKey)?.name ?? detail.name }}
        onClose={() => setDetail(null)} />}
    </div>
  );
}

function PointTableState({ loading, error, retry }: { loading: boolean; error: boolean; retry: () => void }) {
  if (loading) return <span className="inline-block h-3 w-20 animate-pulse rounded bg-[#e3eaf3]" role="status" aria-label={t("hl.sh.analyticsLoading")} />;
  if (error) return <button type="button" className="text-[#1763c5] underline" onClick={retry}>{t("common.retry")}</button>;
  return <>{t("hl.noData")}</>;
}
