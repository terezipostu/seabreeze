import { useQueryClient } from "@tanstack/react-query";
import { useDashboardFigures } from "@/lib/panel-performance";
import { Link } from "wouter";
import { ArrowRight, Boxes, Clock3, Container, Truck } from "lucide-react";
import { getGetHaulingDashboardQueryKey, getGetHaulingDashboardQueryOptions, useGetHaulingDashboard, getGetHaulingFiltersQueryKey, useGetHaulingFilters } from "@workspace/api-client-react";
import { Page, Section, SkeletonRows, ErrorState, EmptyState } from "@/components/sb/ui";
import { elapsed, fmtNum, fmtTime } from "@/lib/format";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useAuth, useDashboardEnabled } from "@/lib/auth";
import { DumpingTruckIcon, VolumeMeasurementIcon, HaulingFleetIcon, CheckpointIcon } from "@/components/sb/hauling-metric-icons";
import { leadershipReportRange } from "../dashboard-period";
import { dashboardPointFiltersActive, hideTestDashboardPoints, orderDashboardPoints, receiptsBelowFold, visibleDashboardPoints } from "../dashboard-points";
import { startTransition, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { HaulingReceipt } from "@workspace/api-client-react";
import { LEADERSHIP_MATERIALS, NameSelect, SourceMarks, when, useNameFilters } from "../operations";
import { BASE, HAULING_REFRESH_MS, isHaulingLeadership, Metric, MissingMark, StatusBanner, Table, Td, PeriodPicker, bakuYmd, fmtD, periodRange, qty, totalsMetric, totalsText, unitWord, usePeriod } from "../shared";

function PeriodBadge({ children }: { children: ReactNode }) {
  return <span className="inline-flex min-h-7 max-w-full items-center rounded bg-[#1e6fd9] px-2.5 py-1 text-[12px] font-semibold leading-4 text-white whitespace-normal">{children}</span>;
}

function PointHeading({ label, unit }: { label: string; unit: string }) {
  return <div className="sb-label flex min-h-[2.25rem] flex-col items-center justify-start text-center text-[10.5px] leading-[1.2]"><span>{label}</span><span>({unit})</span></div>;
}

export default function Dashboard() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const leadership = isHaulingLeadership(session.user.role);
  const period = usePeriod("today");
  const filters = useNameFilters();
  const baseRange = period.key === "custom" ? period.range : periodRange(period.key);
  const range = leadership ? leadershipReportRange(period.key, baseRange, bakuYmd()) : baseRange;
  const from = range.from <= range.to ? range.from : range.to;
  const to = range.from <= range.to ? range.to : range.from;
  const periodLabel = period.key === "today" ? t("hl.dash.periodToday") : period.key === "yesterday" ? t("hl.dash.periodYesterday") : from === to ? fmtD(from) : `${fmtD(from)} — ${fmtD(to)}`;
  const selected = periodLabel.charAt(0).toLocaleUpperCase("az-AZ") + periodLabel.slice(1);
  const params = leadership ? { dateFrom: from, dateTo: to, project: filters.params.project, point: filters.params.point, transportType: filters.params.transportType } : {};
  const names = useGetHaulingFilters({ query: { queryKey: getGetHaulingFiltersQueryKey(), enabled: leadership, staleTime: 15_000, refetchInterval: 30_000 } });
  const queryKey = getGetHaulingDashboardQueryKey(params);
  const enabled = useDashboardEnabled(queryKey);
  const q = useGetHaulingDashboard(params, { query: { queryKey, enabled, refetchInterval: HAULING_REFRESH_MS } });
  const d = q.isError ? undefined : q.data;
  useDashboardFigures("hauling", !!d && !q.isPlaceholderData);
  const openShifts = leadership ? d?.currentOpenShifts ?? 0 : d?.points.filter((p) => p.openShiftNo !== null).length ?? 0;
  const pointCount = leadership ? d?.currentPointCount ?? 0 : d?.points.length ?? 0;
  const pointFiltersActive = leadership && dashboardPointFiltersActive(period.key, filters.params);
  const matchingPoints = visibleDashboardPoints(d?.points ?? [], pointFiltersActive);
  const visiblePoints = leadership ? orderDashboardPoints(hideTestDashboardPoints(matchingPoints)) : matchingPoints;
  const noData = !!d && (pointFiltersActive ? visiblePoints.length === 0 : d.unloads === 0 && visiblePoints.length === 0);
  const total = totalsMetric(d?.totals);
  const pointsTitle = leadership ? <span className="inline-flex flex-wrap items-center gap-2">{t("hl.dash.pointsPeriod", { period: "" }).trim()} <PeriodBadge>{selected}</PeriodBadge></span> : t("hl.dash.points");

  return (
    <Page title={t(leadership ? "hl.dash.leaderTitle" : "hl.dash.title")} sub={leadership ? t("hl.dash.periodSub", { period: selected }) : t("hl.dash.sub")}>
      <StatusBanner />
      <div className={cn("mb-4 grid gap-px overflow-hidden rounded-[9px] border border-[#dce5ef] bg-[#dce5ef]", leadership ? "grid-cols-1 min-[480px]:grid-cols-2 xl:grid-cols-4" : "grid-cols-2 sm:grid-cols-4")}>
        {leadership ? <>
          <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.leaderUnloadsLabel")} value={d ? fmtNum(d.unloads) : "—"} icon={DumpingTruckIcon} iconSize={50.625} iconPlacement="bottom" accent note={<PeriodBadge>{selected}</PeriodBadge>} noteClassName="whitespace-normal overflow-visible" testId="metric-unloads" /></div>
          <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.quantity")} value={d ? (d.totals.length ? total.value : qty(0)) : "—"} unit={total.unit} unitClassName={total.unit === "m³" ? "text-[17.25px]" : undefined} icon={VolumeMeasurementIcon} iconSize={50.625} iconPlacement="bottom" note={<PeriodBadge>{selected}</PeriodBadge>} noteClassName="whitespace-normal overflow-visible" testId="metric-quantity" /></div>
          <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.uniqueVehicles")} value={d ? fmtNum(d.vehicles) : "—"} icon={HaulingFleetIcon} iconSize={50.625} iconPlacement="bottom" note={<PeriodBadge>{selected}</PeriodBadge>} noteClassName="whitespace-normal overflow-visible" testId="metric-unique-vehicles" /></div>
          <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.workingPoints")} value={d ? fmtNum(openShifts) : "—"} unit={d ? `/ ${pointCount}` : undefined} note={<PeriodBadge>{t("hl.dash.current")}</PeriodBadge>} noteClassName="whitespace-normal overflow-visible" icon={CheckpointIcon} iconSize={50.625} iconPlacement="bottom" testId="metric-open-shifts" /></div>
        </> : <>
        <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.unloads")} value={d ? fmtNum(d.unloads) : "—"} icon={Container} accent note={t("hl.dash.periodToday")} testId="metric-unloads" /></div>
        <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.quantity")} value={d ? (d.totals.length ? total.value : qty(0)) : "—"} unit={total.unit} icon={Boxes} testId="metric-quantity" /></div>
        <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.vehicles")} value={d ? fmtNum(d.vehicles) : "—"} icon={Truck} note={t("hl.ov.vehiclesNote")} testId="metric-vehicles" /></div>
        <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.openShifts")} value={d ? fmtNum(openShifts) : "—"} unit={d ? `/ ${d.points.length}` : undefined} icon={Clock3} testId="metric-open-shifts" /></div>
        </>}
      </div>
      {leadership && (
        <section className="sb-card mb-4 space-y-3 p-3" data-testid="dashboard-filters">
          <PeriodPicker period={{ ...period, range: { from, to } }} testId="dashboard-period" onPrepare={key => {
            const today = bakuYmd();
            const next = leadershipReportRange(key, periodRange(key, today), today);
            const input = { ...params, dateFrom: next.from, dateTo: next.to };
            return qc.prefetchQuery({ ...getGetHaulingDashboardQueryOptions(input), retry: false });
          }} />
          <div className="grid grid-cols-3 gap-2">
            <div className="min-w-0 space-y-1">
              <span className="sb-label">{t("hl.dash.from")}</span>
              <NameSelect field="project" label="hl.dash.from" options={names.data?.projects} value={filters.state.project}
                set={filters.set} layout="dashboard" testId="dashboard" />
            </div>
            <div className="min-w-0 space-y-1">
              <span className="sb-label">{t("hl.dash.to")}</span>
              <NameSelect field="point" label="hl.dash.to" options={names.data?.points} value={filters.state.point}
                set={filters.set} layout="dashboard" testId="dashboard" />
            </div>
            <div className="min-w-0 space-y-1">
              <span className="sb-label">{t("hl.dash.material")}</span>
              <NameSelect field="transportType" label="hl.dash.material" options={LEADERSHIP_MATERIALS} value={filters.state.transportType}
                set={filters.set} layout="dashboard" testId="dashboard" />
            </div>
          </div>
        </section>
      )}
      {!enabled || q.isLoading ? (
        <SkeletonRows />
      ) : q.isError ? (
        <ErrorState onRetry={() => void q.refetch()} />
      ) : noData ? (
        <Section title={pointsTitle} testId="section-points"><EmptyState title={t(pointFiltersActive ? "hl.dash.noMatchingPoints" : "hl.noData")} text={leadership ? t("hl.noDataText") : t("hl.noDataToday")} /></Section>
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
          <Section title={pointsTitle} testId="section-points">
            {leadership && d!.unloads === 0 && d!.points.every((point) => point.vehicles === 0 && point.totals.length === 0) && (
              <div className="border-t border-[#e7edf4] px-4 py-3 text-[12px] text-[#60758e]" data-testid="dashboard-no-matching-operations">{t("hl.noDataText")}</div>
            )}
            <div className="grid gap-px border-t border-[#e7edf4] bg-[#e7edf4]" style={{ gridTemplateColumns: leadership ? "repeat(auto-fill, minmax(min(100%, 240px), 1fr))" : "repeat(auto-fit, minmax(min(100%, 240px), 1fr))", gridAutoRows: leadership ? "145px" : undefined }} data-testid="dashboard-points-grid">
              {visiblePoints.map((p, i) => (
                <div key={p.extId ?? `none-${i}`} className="min-w-0 bg-[#fcfdff] p-4" data-testid={`point-${p.extId ?? "none"}`}>
                  <div className={cn("flex items-start justify-between gap-2", leadership && "h-[34px] min-h-[34px]")}>
                    <b title={leadership ? p.name ?? "—" : undefined} className={cn("text-[14.5px]", leadership ? "min-w-0 break-words line-clamp-2 leading-[17px]" : "truncate")}>{p.name ?? "—"}</b>
                    <span className={cn("shrink-0 rounded px-1.5 py-1 text-[11.5px] font-semibold leading-none", p.openShiftNo !== null ? "bg-[#e5f4ee] text-[#26775e]" : "bg-[#edf0f5] text-[#6a7d93]")}>
                      {leadership ? t(p.openShiftNo !== null ? "hl.dash.pointActive" : "hl.dash.pointInactive") : p.openShiftNo !== null ? `${t("hl.dash.openShiftNo")} ${p.openShiftNo}` : t("hl.dash.noOpenShift")}
                    </span>
                  </div>
                  {!leadership && <div className="mt-1 truncate text-[12px] text-[#7a8da4]">
                    {p.openShiftNo !== null ? `${p.operatorName ?? "—"} · ${fmtTime(p.openShiftSince)} ${t("hl.dash.since")} · ${elapsed(p.openShiftSince)}` : "\u00a0"}
                  </div>}
                  {leadership ? (
                    <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                      <div className="min-w-0">
                        <PointHeading label={t("hl.dash.pointUnloads")} unit={t("hl.dash.pointTripUnit")} />
                        <b className="block text-[20.5px] tracking-[-.5px] text-[#1e6fd9]">{fmtNum(p.unloads)}</b>
                      </div>
                      <div className="min-w-0" data-testid={`point-quantity-${p.extId ?? "none"}`}>
                        <PointHeading label={t("hl.dash.quantity")} unit={p.totals.length === 0 ? "m³" : p.totals.length === 1 ? p.totals[0]?.unit || t("hl.noUnit") : t("hl.col.unit")} />
                        {p.totals.length <= 1 ? <b className="block text-[20.5px] tracking-[-.5px]">{qty(p.totals[0]?.quantity ?? 0)}</b> : <b title={totalsText(p.totals)} className="block max-h-[31px] overflow-y-auto break-words text-[13px] leading-[1.5]">{totalsText(p.totals)}</b>}
                      </div>
                      <div className="min-w-0">
                        <PointHeading label={t("hl.dash.vehicles")} unit={t("hl.dash.pointCountUnit")} />
                        <b className="block text-[20.5px] tracking-[-.5px]">{fmtNum(p.vehicles)}</b>
                      </div>
                    </div>
                  ) : <div className="mt-3 grid grid-cols-3 gap-2">
                    <div className="min-w-0"><div className="sb-label text-[10.5px]">{t("hl.dash.unloads")}</div><b className="text-[20.5px] tracking-[-.5px] text-[#1e6fd9]">{fmtNum(p.unloads)}</b></div>
                    <div className="min-w-0" data-testid={`point-quantity-${p.extId ?? "none"}`}>
                      <div className="sb-label text-[10.5px]">{t("hl.dash.quantity")}</div>
                      {p.totals.length <= 1 ? (
                        <><b className="text-[20.5px] tracking-[-.5px]">{qty(p.totals[0]?.quantity ?? 0)}</b> <span className="text-[10.5px] text-[#7a8da4]">{unitWord(p.totals[0]?.unit)}</span></>
                      ) : (
                        <b className="block text-[13px] leading-[1.5]">{totalsText(p.totals)}</b>
                      )}
                    </div>
                    <div className="min-w-0"><div className="sb-label text-[10.5px]">{t("hl.dash.vehicles")}</div><b className="text-[20.5px] tracking-[-.5px]">{fmtNum(p.vehicles)}</b></div>
                  </div>}
                </div>
              ))}
            </div>
          </Section>

          {!leadership && <Section
            title={t("hl.dash.recent")}
            testId="section-recent"
            extra={
              <Link href={`${BASE}/cekler`} className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#1e6fd9] hover:underline" data-testid="link-all-receipts">
                {t("hl.dash.allReceipts")} <ArrowRight size={12} />
              </Link>
            }
          >
            {d!.recentReceipts.length === 0 ? (
              <EmptyState title={t("hl.noData")} />
            ) : (
              <RecentReceipts rows={d!.recentReceipts} points={visiblePoints.length} />
            )}
          </Section>}
        </div>
      )}
    </Page>
  );
}

/** Let the browser paint the visible grid first. Fill the lower table
 * during idle time even without scrolling so find-in-page still works.
 * Scrolling near the table or printing promotes it immediately. */
function RecentReceipts({ rows, points }: { rows: HaulingReceipt[]; points: number }) {
  const slot = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(() =>
    typeof IntersectionObserver === "undefined" || typeof window.requestIdleCallback !== "function" ||
    window.scrollY > 0 || !receiptsBelowFold(points, window.innerWidth, window.innerHeight));
  useLayoutEffect(() => {
    if (ready) return;
    let active = true;
    let idle: number | undefined;
    const show = () => flushSync(() => setReady(true));
    const observer = new IntersectionObserver(([entry]) => {
      if (!active) return;
      if (entry?.isIntersecting) setReady(true);
      else if (idle === undefined) {
        idle = window.requestIdleCallback(() => startTransition(() => setReady(true)), { timeout: 500 });
      }
    }, { rootMargin: "160px 0px" });
    observer.observe(slot.current!);
    window.addEventListener("beforeprint", show);
    return () => {
      active = false;
      observer.disconnect();
      if (idle !== undefined) window.cancelIdleCallback(idle);
      window.removeEventListener("beforeprint", show);
    };
  }, [ready]);

  // Reserve the header and single-line rows to keep scroll restoration stable.
  if (!ready) return <div ref={slot} aria-busy="true" style={{ height: 38 + rows.length * 37 }} />;
  return (
    <Table head={[t("hl.col.receiptNo"), t("hl.col.date"), t("hl.col.plate"), t("hl.col.driver"), t("hl.col.project"), t("hl.col.type"), t("hl.col.quantity"), t("hl.col.trips"), t("hl.col.point"), t("hl.col.source")]} right={[6, 7]} testId="table-recent">
      {rows.map((r) => (
        <tr key={r.id} data-testid={`row-recent-${r.id}`}>
          <Td><b>{r.receiptNo ?? "—"}</b>{r.missingInSource && <MissingMark />}</Td>
          <Td>{when(r)}</Td>
          <Td><b>{r.plateNumber ?? "—"}</b></Td>
          <Td>{r.driverName ?? "—"}</Td>
          <Td>{r.projectName ?? "—"}</Td>
          <Td>{r.transportTypeName ?? "—"}</Td>
          <Td right>{qty(r.quantity)} <span className="text-[#7a8da4]">{unitWord(r.unitName)}</span></Td>
          <Td right>{fmtNum(r.trips)}</Td>
          <Td>{r.pointName ?? "—"}</Td>
          <Td><SourceMarks sources={r.sources} /></Td>
        </tr>
      ))}
    </Table>
  );
}
