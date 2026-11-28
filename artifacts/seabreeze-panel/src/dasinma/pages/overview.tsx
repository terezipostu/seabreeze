import { useState } from "react";
import { Link } from "wouter";
import { AlertTriangle, ArrowRight, Boxes, CheckCircle2, Container, CreditCard, Truck } from "lucide-react";
import {
  getGetHaulingOverviewQueryKey, 
  useGetHaulingOverview, type HaulingPeriodTotal, type HaulingStat,
} from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { EmptyState, ErrorState, Page, Section, SkeletonRows } from "@/components/sb/ui";
import { fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { NameFilters, useNameFilters } from "../operations";
import { BASE, Bars, ExportButtons, Metric, PeriodPicker, PrintHeader, StatusBanner, Table, Td, UnitTabs, buildQuery, fmtD, ofUnit, pct, qty, totalsMetric, unitWord, useHaulingStatus, usePeriod } from "../shared";

/** Quantity and share of a row in the chosen unit; a row with no receipt in that unit has none. */
const inUnit = (s: HaulingStat, unit: string | null) => ofUnit(s.totals, unit) ?? { quantity: 0, share: 0 };

function TopList({ title, items, unit, kind, testId }: { title: string; items: HaulingStat[]; unit: string | null; kind: string; testId: string }) {
  return (
    <Section
      title={title}
      testId={testId}
      extra={
        <Link href={`${BASE}/hesabatlar/detalli?kind=${kind}`} className="no-print inline-flex items-center gap-1 text-[12px] font-semibold text-[#1e6fd9] hover:underline" data-testid={`link-detail-${kind}`}>
          {t("hl.ov.detailLink")} <ArrowRight size={12} />
        </Link>
      }
    >
      {items.length === 0 ? (
        <EmptyState title={t("hl.noData")} />
      ) : (
        <Table head={["#", t("common.name"), t("hl.ov.trips"), t("hl.ov.quantity"), t("hl.ov.share")]} right={[2, 3, 4]}>
          {items.map((it, i) => (
            <tr key={it.key}>
              <Td className="w-8 text-[#7a8da4]">{i + 1}</Td>
              <Td><b>{it.label}</b>{it.sub && <span className="ml-1.5 text-[#7a8da4]">{it.sub}</span>}</Td>
              <Td right>{fmtNum(it.trips)}</Td>
              <Td right><b>{qty(inUnit(it, unit).quantity)}</b> <span className="text-[#7a8da4]">{unitWord(unit)}</span></Td>
              <Td right>{pct(inUnit(it, unit).share)}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}

function DayBars({ days, unit }: { days: { date: string; trips: number; quantity: number }[]; unit: string }) {
  const max = Math.max(1, ...days.map((d) => d.quantity));
  const many = days.length > 14;
  return (
    <div className="px-4 pb-4">
      <div className="flex h-[140px] items-end gap-[2px]" data-testid="chart-by-day">
        {days.map((d) => (
          <div key={d.date} className="group relative flex h-full min-w-0 flex-1 flex-col justify-end" title={`${fmtD(d.date)} · ${fmtNum(d.trips)} · ${qty(d.quantity)} ${unit}`}>
            <div className={cn("w-full rounded-t bg-[#1e6fd9] transition-colors group-hover:bg-[#185fbd]", d.quantity === 0 && "bg-[#e6edf6]")} style={{ height: `${Math.max(2, (d.quantity / max) * 100)}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-[#7a8da4]">
        <span>{days[0] ? fmtD(days[0].date) : ""}</span>
        {!many && days.length > 2 && <span>{fmtD(days[Math.floor(days.length / 2)]!.date)}</span>}
        <span>{days.length > 1 ? fmtD(days[days.length - 1]!.date) : ""}</span>
      </div>
    </div>
  );
}

/**
 * Totals of whole periods taken from historical workbooks. They make no trips
 * and are added to nothing: each stands beside what the detail rows of its
 * own period give, in the total's own unit.
 */
function PeriodTotals({ items }: { items: HaulingPeriodTotal[] }) {
  return (
    <Section title={t("hl.ov.periodTotals")} testId="section-period-totals" className="mt-4">
      <p className="px-4 pb-3 text-[12px] text-[#7a8da4]">{t("hl.ov.periodTotalsNote")}</p>
      <Table head={[t("hl.pt.period"), t("hl.pt.label"), t("hl.pt.total"), t("hl.pt.detail"), t("hl.pt.detailTrips"), t("hl.pt.source")]} right={[2, 3, 4]} testId="table-period-totals">
        {items.map((x) => (
          <tr key={x.id} data-testid={`row-period-total-${x.id}`}>
            <Td><b>{x.periodFrom && x.periodTo ? `${fmtD(x.periodFrom)} — ${fmtD(x.periodTo)}` : x.periodLabel}</b></Td>
            <Td>{x.label ?? "—"}</Td>
            <Td right><b>{qty(x.value)}</b> <span className="text-[#7a8da4]">{unitWord(x.unitText)}</span></Td>
            <Td right>{x.detailQuantity === null ? <span className="text-[#7a8da4]">{t("hl.pt.noDetail")}</span> : <>{qty(x.detailQuantity)} <span className="text-[#7a8da4]">{unitWord(x.unitText)}</span></>}</Td>
            <Td right>{fmtNum(x.detailTrips)}</Td>
            <Td className="text-[12px] text-[#5a6d83]">{[x.fileName, x.sheetName, `${t("hl.o.row")} ${x.rowNo}`].filter(Boolean).join(" · ")}</Td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}

export default function Overview() {
  const { can } = useAuth();
  const { status } = useHaulingStatus();
  const period = usePeriod("month");
  const filters = useNameFilters();


  const params = { dateFrom: period.range.from, dateTo: period.range.to, ...filters.params };
  const q = useGetHaulingOverview(params, { query: { queryKey: getGetHaulingOverviewQueryKey(params), placeholderData: (prev) => prev } });
  const d = q.data;
  // Quantities of different units are never added up: the charts and lists show one unit at a time.
  const units = d?.totals.map((x) => x.unit) ?? [];
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const unit = picked !== undefined && units.includes(picked) ? picked : (units[0] ?? null);
  const word = unitWord(unit);
  const main = d ? ofUnit(d.totals, unit) : undefined;
  const total = totalsMetric(d?.totals);
  const exportPath = `/hauling/reports/detail/export${buildQuery({ kind: "history", dateFrom: period.range.from, dateTo: period.range.to, ...filters.params })}`;
  const alerts = d ? [
    d.cardlessTrips > 0 && { key: "cardless", text: t("hl.ov.alertCardless", { n: fmtNum(d.cardlessTrips) }), tone: "amber" },
    d.unprintedReceipts > 0 && { key: "unprinted", text: t("hl.ov.alertUnprinted", { n: fmtNum(d.unprintedReceipts) }), tone: "amber" },
    d.longOpenShifts > 0 && { key: "longshift", text: t("hl.ov.alertLongShift", { n: fmtNum(d.longOpenShifts) }), tone: "red" },
    d.missingReceipts > 0 && { key: "missing", text: t("hl.ov.alertMissing", { n: fmtNum(d.missingReceipts) }), tone: "amber" },
  ].filter((a): a is { key: string; text: string; tone: string } => !!a) : [];
  const reviews = d && d.pendingReviews > 0 && (
    <div className="no-print mb-4 flex flex-wrap items-center gap-3 rounded-md border border-[#f0dfb8] bg-[#fff8e8] px-4 py-3 text-[13px] text-[#7a5a14]" role="status" data-testid="notice-pending-reviews">
      <AlertTriangle size={15} className="shrink-0" />
      <span className="min-w-0 flex-1">{t("hl.ov.alertReviews", { n: fmtNum(d.pendingReviews) })}</span>
      {can("hauling.manage") && (
        <Link href={`${BASE}/yoxlama`} className="inline-flex items-center gap-1 font-semibold text-[#1e6fd9] hover:underline" data-testid="link-pending-reviews">
          {t("hl.ov.openReviews")} <ArrowRight size={12} />
        </Link>
      )}
    </div>
  );

  return (
    <Page title={t("hl.ov.title")} sub={t("hl.ov.sub")} actions={<ExportButtons excelPath={exportPath} disabled={!d || d.trips === 0} testId="overview" />}>
      <StatusBanner status={status} />
      <PrintHeader title={t("hl.ov.title")} from={period.range.from} to={period.range.to} />
      <div className="no-print mb-4 flex flex-col gap-2">
        <PeriodPicker period={period} />
        <NameFilters filters={filters} testId="overview">
          <UnitTabs units={units} value={unit} onChange={setPicked} />
        </NameFilters>
      </div>

      {q.isLoading ? (
        <SkeletonRows />
      ) : q.isError ? (
        <ErrorState onRetry={() => void q.refetch()} />
      ) : !d || d.trips === 0 ? (
        <>
          {reviews}
          <div className="sb-card"><EmptyState title={t("hl.noData")} text={t("hl.noDataText")} /></div>
          {d && d.periodTotals.length > 0 && <PeriodTotals items={d.periodTotals} />}
        </>
      ) : (
        <>
          {reviews}
          <div className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-[9px] border border-[#dce5ef] bg-[#dce5ef] lg:grid-cols-4">
            <div className="bg-[#fcfdff]"><Metric label={t("hl.ov.trips")} value={fmtNum(d.trips)} icon={Container} accent note={t("hl.ov.tripsNote", { days: period.days, avg: fmtNum(d.trips / period.days) })} testId="metric-ov-trips" /></div>
            <div className="bg-[#fcfdff]"><Metric label={t("hl.ov.vehicles")} value={fmtNum(d.vehicles)} icon={Truck} note={t("hl.ov.vehiclesNote")} testId="metric-ov-vehicles" /></div>
            <div className="bg-[#fcfdff]"><Metric label={t("hl.ov.quantity")} value={total.value} unit={total.unit} icon={Boxes} note={main && main.trips ? t("hl.ov.quantityNote", { avg: qty(main.quantity / main.trips), unit: word }) : undefined} testId="metric-ov-quantity" /></div>
            <div className="bg-[#fcfdff]"><Metric label={t("hl.ov.cardless")} value={pct(d.cardlessShare)} icon={CreditCard} tone={d.cardlessShare > 5 ? "amber" : undefined} note={t("hl.ov.cardlessNote", { n: fmtNum(d.cardlessTrips) })} testId="metric-ov-cardless" /></div>
          </div>

          <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Section title={t("hl.ov.byDay")} testId="section-by-day" className="min-w-0 lg:col-span-2">
              <DayBars days={d.byDay.map((x) => ({ date: x.date, trips: x.trips, quantity: ofUnit(x.totals, unit)?.quantity ?? 0 }))} unit={word} />
            </Section>
            <Section title={t("hl.ov.alerts")} testId="section-alerts" className="min-w-0">
              <ul className="space-y-2 px-4 pb-4">
                {alerts.length === 0 ? (
                  <li className="flex items-center gap-2 text-[12.5px] text-[#26775e]"><CheckCircle2 size={14} />{t("hl.ov.alertNone")}</li>
                ) : (
                  alerts.map((a) => (
                    <li key={a.key} className={cn("flex items-center gap-2 rounded-md px-3 py-2 text-[12.5px]", a.tone === "red" ? "bg-[#fdf3f2] text-[#8f3b36]" : "bg-[#fff8e8] text-[#7a5a14]")} data-testid={`alert-${a.key}`}>
                      <AlertTriangle size={14} className="shrink-0" />{a.text}
                    </li>
                  ))
                )}
              </ul>
            </Section>
          </div>
          <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))" }}>
            <Section title={t("hl.ov.byType")} testId="section-by-type">
              <Bars items={d.byTransportType.map((s) => ({ label: s.label, value: inUnit(s, unit).quantity, trips: s.trips, share: inUnit(s, unit).share }))} unit={word} />
            </Section>
            <Section title={t("hl.ov.byPoint")} testId="section-by-point">
              <Bars items={d.byPoint.map((s) => ({ label: s.label, value: inUnit(s, unit).quantity, trips: s.trips, share: inUnit(s, unit).share }))} unit={word} />
            </Section>
          </div>

          <div className="mt-4 grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))" }}>
            <TopList title={t("hl.ov.topVehicles")} items={d.topVehicles} unit={unit} kind="vehicle" testId="section-top-vehicles" />
            <TopList title={t("hl.ov.topDrivers")} items={d.topDrivers} unit={unit} kind="driver" testId="section-top-drivers" />
            <TopList title={t("hl.ov.topProjects")} items={d.topProjects} unit={unit} kind="project" testId="section-top-projects" />
          </div>
          {d.periodTotals.length > 0 && <PeriodTotals items={d.periodTotals} />}
        </>
      )}
    </Page>
  );
}
