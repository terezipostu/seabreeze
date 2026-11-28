import { Link } from "wouter";
import { ArrowRight, Boxes, Clock3, Container, Truck } from "lucide-react";
import { getGetHaulingDashboardQueryKey, useGetHaulingDashboard } from "@workspace/api-client-react";
import { Page, Section, SkeletonRows, ErrorState, EmptyState } from "@/components/sb/ui";
import { elapsed, fmtNum, fmtTime } from "@/lib/format";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { SourceMarks, when } from "../operations";
import { BASE, Metric, MissingMark, StatusBanner, Table, Td, qty, totalsMetric, totalsText, unitWord, useHaulingStatus } from "../shared";

export default function Dashboard() {
  const { status } = useHaulingStatus();
  const q = useGetHaulingDashboard({}, { query: { queryKey: getGetHaulingDashboardQueryKey({}), refetchInterval: 60_000 } });
  const d = q.data;
  const openShifts = d?.points.filter((p) => p.openShiftNo !== null).length ?? 0;
  const noData = !!d && d.unloads === 0 && d.points.length === 0;
  const total = totalsMetric(d?.totals);

  return (
    <Page title={t("hl.dash.title")} sub={t("hl.dash.sub")}>
      <StatusBanner status={status} />
      <div className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-[9px] border border-[#dce5ef] bg-[#dce5ef] sm:grid-cols-4">
        <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.unloads")} value={d ? fmtNum(d.unloads) : "—"} icon={Container} accent note={t("hl.dash.todayNote")} testId="metric-unloads" /></div>
        <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.quantity")} value={d ? (d.totals.length ? total.value : qty(0)) : "—"} unit={total.unit} icon={Boxes} testId="metric-quantity" /></div>
        <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.vehicles")} value={d ? fmtNum(d.vehicles) : "—"} icon={Truck} note={t("hl.ov.vehiclesNote")} testId="metric-vehicles" /></div>
        <div className="bg-[#fcfdff]"><Metric label={t("hl.dash.openShifts")} value={d ? fmtNum(openShifts) : "—"} unit={d ? `/ ${d.points.length}` : undefined} icon={Clock3} testId="metric-open-shifts" /></div>
      </div>

      {q.isLoading ? (
        <SkeletonRows />
      ) : q.isError ? (
        <ErrorState onRetry={() => void q.refetch()} />
      ) : noData ? (
        <div className="sb-card"><EmptyState title={t("hl.noData")} text={t("hl.noDataToday")} /></div>
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
          <Section title={t("hl.dash.points")} testId="section-points">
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
                    {p.openShiftNo !== null ? `${p.operatorName ?? "—"} · ${fmtTime(p.openShiftSince)} ${t("hl.dash.since")} · ${elapsed(p.openShiftSince)}` : "\u00a0"}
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

          <Section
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
          </Section>
        </div>
      )}
    </Page>
  );
}
