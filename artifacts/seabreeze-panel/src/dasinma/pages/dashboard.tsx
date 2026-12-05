import { Link } from "wouter";
import { ArrowRight, Boxes, Clock3, Container, Hash, Truck } from "lucide-react";
import { getGetHaulingDashboardQueryKey, useGetHaulingDashboard, getGetHaulingFiltersQueryKey, useGetHaulingFilters } from "@workspace/api-client-react";
import { Page, Section, SkeletonRows, ErrorState, EmptyState } from "@/components/sb/ui";
import { elapsed, fmtNum, fmtTime } from "@/lib/format";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { SourceMarks, when, useNameFilters } from "../operations";
import { BASE, HAULING_REFRESH_MS, isHaulingLeadership, Metric, MissingMark, StatusBanner, Table, Td, PeriodPicker, fmtD, periodRange, qty, totalsMetric, totalsText, unitWord, useHaulingStatus, usePeriod } from "../shared";

export default function Dashboard() {
  const { status } = useHaulingStatus();
  const { session } = useAuth();
  const leadership = isHaulingLeadership(session.user.role);
  const period = usePeriod("today");
  const filters = useNameFilters();
  const range = period.key === "custom" ? period.range : periodRange(period.key);
  const from = range.from <= range.to ? range.from : range.to;
  const to = range.from <= range.to ? range.to : range.from;
  const periodLabel = period.key === "today" ? t("hl.dash.periodToday") : period.key === "yesterday" ? t("hl.dash.periodYesterday") : from === to ? fmtD(from) : `${fmtD(from)} — ${fmtD(to)}`;
  const selected = periodLabel.charAt(0).toLocaleUpperCase("az-AZ") + periodLabel.slice(1);
  const params = leadership ? { dateFrom: from, dateTo: to, project: filters.params.project, point: filters.params.point, transportType: filters.params.transportType } : {};
  const names = useGetHaulingFilters({ query: { queryKey: getGetHaulingFiltersQueryKey(), enabled: leadership, staleTime: 0, refetchInterval: 30_000 } });
  const q = useGetHaulingDashboard(params, { query: { queryKey: getGetHaulingDashboardQueryKey(params), staleTime: 0, refetchOnMount: "always", refetchInterval: HAULING_REFRESH_MS } });
  const d = q.isError ? undefined : q.data;
  const openShifts = leadership ? d?.currentOpenShifts ?? 0 : d?.points.filter((p) => p.openShiftNo !== null).length ?? 0;
  const pointCount = leadership ? d?.currentPointCount ?? 0 : d?.points.length ?? 0;
  const noData = !!d && d.unloads === 0 && d.points.length === 0;
  const total = totalsMetric(d?.totals);

  return (
    <Page title={t("hl.dash.title")} sub={leadership ? t("hl.dash.periodSub", { period: selected }) : t("hl.dash.sub")}>
      <StatusBanner status={status} />
      <div className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-[9px] border border-[#dce5ef] bg-[#dce5ef] sm:grid-cols-4">
        {leadership ? <>
          <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.unloadsLabel")} value={d ? fmtNum(d.unloads) : "—"} icon={Container} accent note={<span className="font-semibold text-[#1e6fd9]">{selected}</span>} testId="metric-unloads" /></div>
          <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.quantity")} value={d ? (d.totals.length ? total.value : qty(0)) : "—"} unit={total.unit} icon={Boxes} note={<span className="font-semibold text-[#1e6fd9]">{selected}</span>} testId="metric-quantity" /></div>
          <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.uniqueVehicles")} value={d ? fmtNum(d.vehicles) : "—"} icon={Hash} note={<span className="font-semibold text-[#1e6fd9]">{selected}</span>} testId="metric-unique-vehicles" /></div>
          <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.openShiftsLabel")} value={d ? fmtNum(openShifts) : "—"} unit={d ? `/ ${pointCount}` : undefined} note={<span className="font-semibold text-[#1e6fd9]">{t("hl.dash.current")}</span>} icon={Clock3} testId="metric-open-shifts" /></div>
        </> : <>
        <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.unloads")} value={d ? fmtNum(d.unloads) : "—"} icon={Container} accent note={t("hl.dash.periodToday")} testId="metric-unloads" /></div>
        <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.quantity")} value={d ? (d.totals.length ? total.value : qty(0)) : "—"} unit={total.unit} icon={Boxes} testId="metric-quantity" /></div>
        <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.vehicles")} value={d ? fmtNum(d.vehicles) : "—"} icon={Truck} note={t("hl.ov.vehiclesNote")} testId="metric-vehicles" /></div>
        <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.openShifts")} value={d ? fmtNum(openShifts) : "—"} unit={d ? `/ ${d.points.length}` : undefined} icon={Clock3} testId="metric-open-shifts" /></div>
        </>}
      </div>
      {leadership && (
        <section className="sb-card mb-4 space-y-3 p-3" data-testid="dashboard-filters">
          <PeriodPicker period={{ ...period, range: { from, to } }} testId="dashboard-period" />
          <div className="grid grid-cols-2 gap-2">
            <label className="min-w-0 space-y-1">
              <span className="sb-label">{t("hl.dash.from")}</span>
              <select className="sb-input w-full" value={filters.state.project} onChange={(e) => filters.set("project", e.target.value)} data-testid="select-dashboard-project">
                <option value="">{t("common.all")}</option>
                {[...new Set([...(names.data?.projects ?? []), ...(filters.state.project ? [filters.state.project] : [])])].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label className="min-w-0 space-y-1">
              <span className="sb-label">{t("hl.dash.to")}</span>
              <select className="sb-input w-full" value={filters.state.point} onChange={(e) => filters.set("point", e.target.value)} data-testid="select-dashboard-point">
                <option value="">{t("common.all")}</option>
                {[...new Set([...(names.data?.points ?? []), ...(filters.state.point ? [filters.state.point] : [])])].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="sb-label">{t("hl.dash.material")}</span>
            <select className="sb-input w-full" value={filters.state.transportType} onChange={(e) => filters.set("transportType", e.target.value)} data-testid="select-dashboard-transportType">
              <option value="">{t("common.all")}</option>
              {["Torpaq", "Qum", "Skala"].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </section>
      )}
      {q.isLoading ? (
        <SkeletonRows />
      ) : q.isError ? (
        <ErrorState onRetry={() => void q.refetch()} />
      ) : noData ? (
        <Section title={leadership ? t("hl.dash.pointsPeriod", { period: selected }) : t("hl.dash.points")} testId="section-points"><EmptyState title={t("hl.noData")} text={leadership ? t("hl.noDataText") : t("hl.noDataToday")} /></Section>
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
          <Section title={leadership ? t("hl.dash.pointsPeriod", { period: selected }) : t("hl.dash.points")} testId="section-points">
            {leadership && d!.unloads === 0 && d!.points.every((point) => point.vehicles === 0 && point.totals.length === 0) && (
              <div className="border-t border-[#e7edf4] px-4 py-3 text-[12px] text-[#60758e]" data-testid="dashboard-no-matching-operations">{t("hl.noDataText")}</div>
            )}
            <div className="grid gap-px border-t border-[#e7edf4] bg-[#e7edf4]" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))" }}>
              {d!.points.map((p, i) => (
                <div key={p.extId ?? `none-${i}`} className="min-w-0 bg-[#fcfdff] p-4" data-testid={`point-${p.extId ?? "none"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <b className="truncate text-[14.5px]">{p.name ?? "—"}</b>
                    <span className={cn("shrink-0 rounded px-1.5 py-1 text-[11.5px] font-semibold leading-none", p.openShiftNo !== null ? "bg-[#e5f4ee] text-[#26775e]" : "bg-[#edf0f5] text-[#6a7d93]")}>
                      {p.openShiftNo !== null ? `${t("hl.dash.openShiftNo")} ${p.openShiftNo}` : t("hl.dash.noOpenShift")}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[12px] text-[#7a8da4]">
                    {p.openShiftNo !== null ? `${leadership ? t("hl.sh.leadOperators") : p.operatorName ?? "—"} · ${fmtTime(p.openShiftSince)} ${t("hl.dash.since")} · ${elapsed(p.openShiftSince)}` : "\u00a0"}
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2">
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
                  </div>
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
              <Table head={[t("hl.col.receiptNo"), t("hl.col.date"), t("hl.col.plate"), t("hl.col.driver"), t("hl.col.project"), t("hl.col.type"), t("hl.col.quantity"), t("hl.col.trips"), t("hl.col.point"), t("hl.col.source")]} right={[6, 7]} testId="table-recent">
                {d!.recentReceipts.map((r) => (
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
            )}
          </Section>}
        </div>
      )}
    </Page>
  );
}
