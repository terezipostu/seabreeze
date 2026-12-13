import { useBreakpoint } from "@/hooks/use-breakpoint";
import { useDashboardFigures } from "@/lib/panel-performance";
import { shiftQuery } from "@/lib/department-queries";
import { useViewState } from "@/lib/view-memory";
import { liveInterval } from "@/lib/live-updates";
import { DashboardTail } from "@/components/sb/dashboard-tail";
import { scaleDetailsBelowFold } from "@/lib/scale-layout";
import { AnimatedMetric } from "@/components/sb/panel-motion";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { ArrowRight, BarChart3, CalendarDays, Truck, LogOut as ExitIcon, MonitorPlay, Scale, FileText, Plus, ClipboardCheck, ListChecks } from "lucide-react";
import {
  getGetDashboardSummaryQueryKey, getGetDashboardSummaryQueryOptions, useGetDashboardSummary,
  type DashboardSummary, type GroupStat,
} from "@workspace/api-client-react";
import { useAuth, useDashboardEnabled } from "@/lib/auth";
import { useLabels } from "@/lib/meta";
import { elapsed, fmtD, fmtKg, fmtNum, fmtTime, fmtTon } from "@/lib/format";
import { useOpenTv } from "@/lib/tv";
import { bakuYmd, PeriodPicker, periodRange, usePeriod } from "@/dasinma/shared";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, LinkBtn, Page, Section, SkeletonBlock } from "@/components/sb/ui";
import { RecordsCards, RecordsTable } from "@/components/sb/records";
import NotFound from "./not-found";

export default function Home() {
  const { can } = useAuth();
  if (can("dashboard.full")) return <ManagementDashboard />;
  if (can("dashboard.shift")) return <ShiftHome />;
  return <NotFound />;
}

type Period = { dateFrom: string; dateTo: string };

/** Both scale dashboards use the very same date shortcuts as Daşınma.
 * Keep the selected preset and its actual range in one place. */
function useDashboardPeriod() {
  const picker = usePeriod("today");
  const raw = picker.key === "custom" ? picker.custom : periodRange(picker.key);
  const range = raw.from <= raw.to ? raw : { from: raw.to, to: raw.from };
  return { picker: { ...picker, range }, period: { dateFrom: range.from, dateTo: range.to } };
}

function DashboardPeriodFilter({ picker, period, operator = false }: ReturnType<typeof useDashboardPeriod> & { operator?: boolean }) {
  const qc = useQueryClient();
  return (
    <div className="sb-card mb-3 space-y-2 p-3" data-testid="dashboard-period-filter">
      <PeriodPicker period={picker} testId="dashboard-period" onPrepare={key => {
        const { from, to } = periodRange(key);
        const dates = { dateFrom: from, dateTo: to };
        if (operator) return qc.prefetchQuery({ ...shiftQuery(dates), retry: false });
        return qc.prefetchQuery({ ...getGetDashboardSummaryQueryOptions(dates), retry: false });
      }} />
      {!operator && <p className="text-[11.5px] text-[#60758e]" data-testid="text-dashboard-period-note">{t("dash.periodNote", { from: fmtD(period.dateFrom), to: fmtD(period.dateTo) })}</p>}
    </div>
  );
}

/** «Hesabatlar» opened on the period the Panel shows, so the two screens are read side by side. */
function reportHref(kind: "period" | "company" | "project", period: Period): string {
  const sp = new URLSearchParams();
  if (kind !== "period") sp.set("kind", kind);
  // «Bu gün» of the reports screen is the Baku day; any other period goes as its two dates.
  const today = bakuYmd();
  if (period.dateFrom === today && period.dateTo === today) sp.set("p", "today");
  else {
    sp.set("p", "custom");
    sp.set("from", period.dateFrom);
    sp.set("to", period.dateTo);
  }
  return `/reports?${sp.toString()}`;
}

function Metrics({ d }: { d: DashboardSummary }) {
  const items = [
    { label: t("dash.entries"), value: fmtNum(d.entriesToday), note: t("dash.records") + ": " + fmtNum(d.recordsToday), icon: Truck },
    { label: t("dash.exits"), value: fmtNum(d.exitsToday), note: t("dash.onSite") + ": " + d.vehiclesOnSite, icon: ExitIcon },
    { label: t("dash.scaleTon"), value: fmtTon(d.scaleNetKgToday), unit: t("common.ton"), note: t("dash.scaleNote"), icon: Scale, accent: true },
    { label: t("dash.docTon"), value: fmtTon(d.documentNetKgToday), unit: t("common.ton"), note: t("dash.docNote"), icon: FileText },
  ];
  return (
    <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-[#d8e3ef] bg-[#fcfdff] xl:grid-cols-4">
      {items.map((m, i) => (
        <div key={m.label} className={cn("sb-dashboard-metric border-[#e2e9f2] p-4", i % 2 === 0 && "border-r", i < 2 && "border-b xl:border-b-0", i === 1 && "xl:border-r")} data-testid={`metric-${i}`}>
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[11.5px] font-medium text-[#60758e]">{m.label}</span>
            <m.icon size={15} className="text-[#7e9cc0]" strokeWidth={1.7} />
          </div>
          <div className="sb-metric-row flex items-baseline gap-2">
            <strong className={cn("text-[34px] leading-none tracking-[-1px] sm:text-[38.5px]", m.accent && "text-[#1e6fd9]")}><AnimatedMetric value={m.value} /></strong>
            {m.unit && <span className="text-[11.5px] text-[#6f8094]">{m.unit}</span>}
          </div>
          <p className="mt-3 text-[10.5px] text-[#8493a5]">{m.note}</p>
        </div>
      ))}
    </div>
  );
}

function Trend({ d }: { d: DashboardSummary }) {
  const days = d.last7Days;
  const [sel, setSel] = useState(days.length - 1);
  const maxE = Math.max(1, ...days.map((x) => x.entries));
  const maxT = Math.max(1, ...days.map((x) => x.netKg));
  const cur = days[sel] ?? days[days.length - 1];
  return (
    <Section title={t("dash.last7")} className="h-full" extra={days.length ? <span className="text-[11.5px] text-[#73849a]">{fmtD(days[0].date)} – {fmtD(days[days.length - 1].date)}</span> : null}>
      {!days.length ? (
        <EmptyState title={t("dash.noData")} />
      ) : (
        <>
          <div className="flex items-center justify-between px-4">
            <div className="flex gap-3 text-[10px] text-[#64768e]">
              <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#1e6fd9]" />{t("dash.entriesLegend")}</span>
              <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#b8d0ed]" />{t("dash.tonLegend")}</span>
            </div>
            {cur && <span className="text-[11.5px] font-semibold" data-testid="text-trend-selected">{cur.entries} {t("dash.entriesLegend").toLowerCase()} · {fmtTon(cur.netKg)} {t("common.ton")}</span>}
          </div>
          <div className="sb-trend-bars mx-4 mt-3 flex h-[124px] items-end justify-between gap-2 border-b border-[#dce6ef] bg-[repeating-linear-gradient(to_top,transparent_0px,transparent_30px,#e8eef6_31px)]">
            {days.map((x, i) => (
              <button key={x.date} style={{ animationDelay: i * 24 + "ms" }} onClick={() => setSel(i)} data-testid={`bar-day-${i}`} aria-label={`${fmtD(x.date)}: ${x.entries}`} className={cn("flex h-full flex-1 items-end justify-center gap-1 rounded-t transition-colors", sel === i && "bg-[#eef4fd]")}>
                <span className={cn("w-[27%] origin-bottom rounded-t-sm transition-transform", sel === i ? "bg-[#1e6fd9]" : "bg-[#4b8bdf]")} style={{ height: `${Math.max(2, (x.entries / maxE) * 92)}%` }} />
                <span className="w-[27%] rounded-t-sm bg-[#bdd3ed]" style={{ height: `${Math.max(2, (x.netKg / maxT) * 92)}%` }} />
              </button>
            ))}
          </div>
          <div className="mx-4 mb-3 mt-2 flex justify-between text-[10px] text-[#8192a6]">
            {days.map((x, i) => (
              <span key={x.date} className={cn("flex-1 text-center", i === sel && "font-bold text-[#1e6fd9]")}>{fmtD(x.date).slice(0, 5)}</span>
            ))}
          </div>
        </>
      )}
    </Section>
  );
}

function OnSiteWidget({ d }: { d: DashboardSummary }) {
  const list = d.onSiteVehicles.slice(0, 4);
  return (
    <Section title={t("dash.onSite")} extra={<span className="rounded bg-[#e4effe] px-2 py-0.5 text-[12.5px] font-bold text-[#1e6fd9]" data-testid="text-onsite-count">{d.vehiclesOnSite}</span>}>
      <div className="flex-1 px-4 pb-1">
        <div className="mb-2 text-[10px] text-[#8392a6]">{t("dash.onSiteSub")}</div>
        {!list.length && <p className="py-6 text-center text-[12.5px] text-[#8392a6]">{t("onsite.empty")}</p>}
        {list.map((r) => (
          <Link key={r.id} href={`/records/${r.id}`} className="flex items-center justify-between border-b border-[#edf1f6] py-[7px] last:border-0" data-testid={`link-onsite-${r.id}`}>
            <div className="flex min-w-0 items-center gap-2">
              <span className="rounded-md bg-[#f0f5fb] p-2 text-[#718bab]"><Truck size={14} /></span>
              <div className="min-w-0">
                <div className="text-[12.5px] font-bold tracking-[.3px]">{r.plateNumber}</div>
                <div className="mt-0.5 truncate text-[10px] text-[#8291a3]">{r.senderCompanyName ?? "—"}</div>
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-[11.5px] font-medium">{elapsed(r.entryAt)}</div>
              <div className="mt-1 text-[10px] text-[#91a0b1]">{t("dir.in")} {fmtTime(r.entryAt)}</div>
            </div>
          </Link>
        ))}
      </div>
      <Link href="/on-site" className="flex items-center justify-between border-t border-[#e5ecf4] px-4 py-2 text-[11.5px] font-semibold text-[#1e6fd9]" data-testid="link-all-onsite">
        {t("dash.allVehicles")}
        <ArrowRight size={13} />
      </Link>
    </Section>
  );
}

function Breakdown({ d, report }: { d: DashboardSummary; report: (kind: "company" | "project") => string }) {
  const [mode, setMode] = useViewState<"company" | "project" | "type">("mode", "company");
  const L = useLabels();
  const raw: GroupStat[] = mode === "company" ? d.byCompany : mode === "project" ? d.byProject : d.byType;
  const data = raw.slice(0, 5);
  const max = Math.max(1, ...data.map((x) => x.netKg));
  return (
    <Section title={t("dash.breakdown")} extra={<span className="text-[10px] text-[#8192a5]">{t("common.ton")}</span>}>
      <div className="mx-4 flex gap-3 border-b border-[#e5ecf4]">
        {(["company", "project", "type"] as const).map((k) => (
          <button key={k} onClick={() => setMode(k)} data-testid={`tab-breakdown-${k}`} className={cn("border-b-2 pb-2 text-[11.5px]", mode === k ? "border-[#1e6fd9] font-semibold text-[#1e6fd9]" : "border-transparent text-[#8090a5]")}>
            {k === "company" ? t("dash.byCompany") : k === "project" ? t("dash.byProject") : t("dash.byType")}
          </button>
        ))}
      </div>
      <div className="space-y-2.5 px-4 py-3">
        {!data.length && <p className="py-4 text-center text-[12.5px] text-[#8392a6]">{t("dash.noData")}</p>}
        {data.map((x, i) => (
          <div key={x.key}>
            <div className="mb-1 flex justify-between gap-2 text-[11.5px]">
              <span className="truncate">{mode === "type" ? L.op(x.key) : x.label}</span>
              <b className="shrink-0">{fmtTon(x.netKg)} <span className="font-normal text-[#8192a5]">· {x.count}</span></b>
            </div>
            <div className="h-[5px] rounded bg-[#edf2f8]">
              <div className="h-full rounded bg-[#1e6fd9]" style={{ width: `${(x.netKg / max) * 100}%`, opacity: 1 - i * 0.14 }} />
            </div>
          </div>
        ))}
      </div>
      {/* The five biggest are here; the report has every row, with the three weights apart. */}
      {mode !== "type" && (
        <Link href={report(mode)} className="mt-auto flex items-center justify-between border-t border-[#e5ecf4] px-4 py-2 text-[11.5px] font-semibold text-[#1e6fd9]" data-testid="link-breakdown-report">
          {t("dash.fullReport")}
          <ArrowRight size={13} />
        </Link>
      )}
    </Section>
  );
}

function Leaders({ d }: { d: DashboardSummary }) {
  const items: [string, string, string][] = [
    [t("dash.topMaterial"), d.topMaterial?.label ?? "—", d.topMaterial ? `${fmtTon(d.topMaterial.netKg)} ${t("common.ton")}` : ""],
    [t("dash.topProjectMaterial"), d.topProjectMaterial ? `${d.topProjectMaterial.projectName} · ${d.topProjectMaterial.productName}` : "—", d.topProjectMaterial ? `${fmtTon(d.topProjectMaterial.netKg)} ${t("common.ton")}` : ""],
    [t("dash.activeCompany"), d.mostActiveCompany?.label ?? "—", d.mostActiveCompany ? t("common.trips", { n: d.mostActiveCompany.count }) : ""],
    [t("dash.activeProject"), d.mostActiveProject?.label ?? "—", d.mostActiveProject ? t("common.trips", { n: d.mostActiveProject.count }) : ""],
  ];
  return (
    <div className="grid grid-cols-1 gap-3 rounded-lg border border-[#dce5ef] bg-[#eaf1fb] py-3 sm:grid-cols-2 xl:grid-cols-4 xl:gap-0 xl:divide-x xl:divide-[#dce6f1]">
      {items.map(([label, value, total], i) => (
        <div className="min-w-0 px-4" key={label} data-testid={`leader-${i}`}>
          <div className="mb-1.5 text-[10.5px] text-[#6b809a]">{label}</div>
          <div className="truncate text-[12.5px] font-semibold">{value}</div>
          <div className="mt-1 text-[11.5px] font-bold text-[#1e6fd9]">{total || "—"}</div>
        </div>
      ))}
    </div>
  );
}

function DashSkeleton() {
  return (
    <div className="space-y-3" data-testid="state-loading">
      <SkeletonBlock className="h-[112px] w-full rounded-lg" />
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <SkeletonBlock className="h-[220px] rounded-lg" />
        <SkeletonBlock className="h-[220px] rounded-lg" />
        <SkeletonBlock className="h-[200px] rounded-lg" />
        <SkeletonBlock className="h-[200px] rounded-lg" />
      </div>
    </div>
  );
}

function ManagementDashboard() {
  const wide = useBreakpoint("md");
  const { picker, period } = useDashboardPeriod();
  const queryKey = getGetDashboardSummaryQueryKey(period);
  const enabled = useDashboardEnabled(queryKey);
  const q = useGetDashboardSummary(period, { query: { queryKey, enabled, refetchInterval: liveInterval(30_000) } });
  const d = q.data;
  useDashboardFigures("scale", !!d && !q.isPlaceholderData);
  const openTv = useOpenTv();
  return (
    <Page
      title={<><span className="hidden sm:inline">{t("dash.title")}</span><span className="sm:hidden">{t("dash.mobileHello")}</span></>}
      sub={t("app.name")}
      actions={
        <>
          <LinkBtn href="/daily" testId="link-dashboard-daily"><CalendarDays size={13} />{t("nav.daily")}</LinkBtn>
          <LinkBtn href={reportHref("period", period)} testId="link-dashboard-report"><BarChart3 size={13} />{t("dash.periodReport")}</LinkBtn>
          <Btn onClick={openTv} testId="button-open-tv"><MonitorPlay size={13} />{t("tv.open")}</Btn>
        </>
      }
    >
      <DashboardPeriodFilter picker={picker} period={period} />
      {!enabled || q.isLoading ? (
        <DashSkeleton />
      ) : q.isError || !d ? (
        <div className="sb-card"><ErrorState onRetry={() => q.refetch()} /></div>
      ) : (
        <div className="space-y-3">
          <Metrics d={d} />
          <Section title={t("hist.historicalWeight")}>
            <div className="px-4 pb-4"><b className="text-[27px]" data-testid="metric-historical-weight">{fmtKg(d.historicalKgToday)} <span className="text-[13.5px]">{t("common.kg")}</span></b><p className="mt-1 text-[12.5px] text-[#60758e]">{t("hist.historicalNote")} · {t("hist.count.records")}: {fmtNum(d.historicalRecordsToday)}</p></div>
          </Section>
          {d.periodTotals.length > 0 && <Section title={t("hist.periodTotals")}><div className="space-y-2 px-4 pb-4"><p className="text-[12.5px] text-[#60758e]">{t("hist.totalsNote")}</p>{d.periodTotals.map((x) => <p className="text-[13.5px]" key={x.id}>{x.periodLabel} · {x.label} · <b>{fmtKg(x.value)} {x.unitText}</b> · {x.fileName}</p>)}</div></Section>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Link href="/on-site" className="flex items-center justify-between rounded-lg border border-[#c6daf3] bg-[#e4effd] px-4 py-3" data-testid="link-onsite-banner">
              <div className="flex items-center gap-3"><Truck size={20} className="text-[#1e6fd9]" /><b className="text-[25px] tracking-[-.6px]">{d.vehiclesOnSite}</b><span className="text-[12.5px]">{t("dash.onSiteCta")}</span></div>
              <ArrowRight size={16} className="text-[#1e6fd9]" />
            </Link>
            <Link href="/corrections" className="flex items-center justify-between rounded-lg border border-[#f0dfb8] bg-[#fff8e8] px-4 py-3" data-testid="link-pending-banner">
              <div className="flex items-center gap-3"><ClipboardCheck size={20} className="text-[#b08126]" /><b className="text-[25px] tracking-[-.6px]">{d.pendingCorrectionRequests}</b><span className="text-[12.5px]">{t("dash.pending")}</span></div>
              <ArrowRight size={16} className="text-[#b08126]" />
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
            <Trend d={d} />
            <OnSiteWidget d={d} />
          </div>
          <DashboardTail
            belowFold={scaleDetailsBelowFold(window.innerWidth, window.innerHeight, d.last7Days.length, d.recentRecords.length)}
            height={wide ? 460 : 1010}
          >
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
              <Section title={t("dash.recent")} extra={<Link href="/records" className="text-[11.5px] font-semibold text-[#1e6fd9]" data-testid="link-all-records">{t("dash.seeAll")} →</Link>}>
                {!d.recentRecords.length ? <EmptyState title={t("dash.noData")} /> : (
                  wide ? <RecordsTable items={d.recentRecords.slice(0, 6)} /> : <RecordsCards items={d.recentRecords.slice(0, 5)} />
                )}
              </Section>
              <Breakdown d={d} report={(kind) => reportHref(kind, period)} />
            </div>
            <Leaders d={d} />
            <div className="flex items-center justify-between text-[10.5px] text-[#8a9bb0]">
              <span>{t("dash.footer")}</span>
              <Link className="text-[#1e6fd9]" href="/records/new">{t("nav.newRecord")} →</Link>
            </div>
          </DashboardTail>
        </div>
      )}
    </Page>
  );
}

function ShiftHome() {
  const wide = useBreakpoint("md");
  const { can, canAny, session, tracksTrips } = useAuth();
  const { picker, period } = useDashboardPeriod();
  // The server keeps the operator's existing own-record scope. The optional
  // dates only change the time window; other callers of the shift API are unchanged.
  const shift = shiftQuery(period);
  const enabled = useDashboardEnabled(shift.queryKey);
  const q = useQuery({
    ...shift, enabled,
    refetchInterval: liveInterval(30_000),
  });
  const s = q.data;
  useDashboardFigures("scale", !!s && !q.isPlaceholderData);
  const canCreate = canAny("records.create.scale", "records.create.other");
  return (
    <Page title={t("shift.title")} sub={session.user.fullName}>
      <DashboardPeriodFilter picker={picker} period={period} operator />
      {canCreate && (
        <Link href="/records/new" data-testid="link-shift-new-record" className="group mb-3 flex items-center justify-between overflow-hidden rounded-lg border border-[#1e6fd9] bg-[#1E6FD9] px-5 py-5 text-[#f7fbff] transition-colors hover:bg-[#185fbd]">
          <div className="flex items-center gap-4">
            <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-white/15"><Plus size={24} /></span>
            <div>
              <div className="text-[22.5px] font-bold tracking-[-.5px]">{t("shift.cta")}</div>
              <div className="mt-0.5 text-[12.5px] text-[#d6e6fb]">{t("shift.ctaSub")}</div>
            </div>
          </div>
          <ArrowRight size={22} className="transition-transform group-hover:translate-x-1" />
        </Link>
      )}
      {!enabled || q.isLoading ? (
        <SkeletonBlock className="h-[90px] w-full rounded-lg" />
      ) : q.isError || !s ? (
        <div className="sb-card"><ErrorState onRetry={() => q.refetch()} /></div>
      ) : (
        <>
          <div className={cn("mb-3 grid grid-cols-2 overflow-hidden rounded-lg border border-[#d8e3ef] bg-[#fcfdff]", tracksTrips ? "md:grid-cols-5" : "md:grid-cols-4")}>
            {[
              [t("shift.records"), fmtNum(s.recordsCount)],
              [t("shift.entries"), fmtNum(s.entries)],
              [t("shift.exits"), fmtNum(s.exits)],
              [t("shift.net"), fmtNum(s.netKg)],
              ...(tracksTrips ? [[t("shift.open"), fmtNum(s.openTrips)]] : []),
            ].map(([label, value], i) => (
              <div key={label} className="sb-dashboard-metric border-b border-r border-[#e2e9f2] p-4 md:border-b-0 md:last:border-r-0" data-testid={`shift-metric-${i}`}>
                <div className="text-[11.5px] font-medium text-[#60758e]">{label}</div>
                <strong className={cn("mt-2 block text-[29.5px] leading-none tracking-[-.8px]", i === 3 && "text-[#1e6fd9]", i === 4 && "text-[#278267]")}><AnimatedMetric value={value} /></strong>
              </div>
            ))}
          </div>
          <Section title={t("shift.recent")} extra={<Link href="/records" className="text-[11.5px] font-semibold text-[#1e6fd9]">{t("dash.seeAll")} →</Link>}>
            {!s.recentRecords.length ? (
              <EmptyState title={t("shift.empty")} icon={<ListChecks size={20} />} action={canCreate ? <LinkBtn href="/records/new" variant="primary"><Plus size={13} />{t("nav.newRecord")}</LinkBtn> : undefined} />
            ) : (
              wide ? <RecordsTable items={s.recentRecords} /> : <RecordsCards items={s.recentRecords} />
            )}
          </Section>
          {can("records.exit") && s.openTrips > 0 && (
            <Link href="/on-site" className="mt-3 flex items-center justify-between rounded-lg border border-[#c6daf3] bg-[#e4effd] px-4 py-3 text-[12.5px]" data-testid="link-shift-onsite">
              <span className="flex items-center gap-2"><Truck size={16} className="text-[#1e6fd9]" />{t("onsite.title")}</span>
              <ArrowRight size={14} className="text-[#1e6fd9]" />
            </Link>
          )}
        </>
      )}
    </Page>
  );
}
