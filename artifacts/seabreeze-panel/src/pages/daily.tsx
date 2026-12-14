import { DateTimeField } from "@/components/sb/date-time-field";
import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { ChevronLeft, ChevronRight, ClipboardCheck, MonitorPlay, Printer, Truck } from "lucide-react";
import {
  getGetDailyDigestQueryKey, useGetDailyDigest,
  type DailyHauling, type DailyHaulingGroup, type DailyScale, type GetDailyDigestParams,
} from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { isLeadershipRole } from "@/lib/leadership";
import { useDepartment } from "@/lib/department";
import { fmtDT, fmtKg, fmtNum } from "@/lib/format";
import { useOpenTv } from "@/lib/tv";
import { isYmd, useUrlState } from "@/lib/url-state";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, ErrorState, Page, Section, SkeletonBlock } from "@/components/sb/ui";
import { Table, Td, fmtD, totalsText, bakuYmd, HAULING_REFRESH_MS } from "@/dasinma/shared";

const DAY = 86_400_000;
const addDays = (ymd: string, days: number): string => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** A figure of a table; nothing counted is written as 0, never left empty. */
const n = (value: number): string => fmtNum(value);

function Figure({ label, value, icon, href, tone, testId }: { label: string; value: ReactNode; icon: ReactNode; href?: string; tone: "blue" | "amber"; testId: string }) {
  const body = (
    <>
      <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-md", tone === "blue" ? "bg-[#d9e8fc] text-[#1e6fd9]" : "bg-[#fdeecb] text-[#b08126]")}>{icon}</span>
      <b className="text-[27px] leading-none tracking-[-.6px] tabular-nums" data-testid={`${testId}-value`}>{value}</b>
      <span className="min-w-0 text-[12.5px] text-[#30465f]">{label}</span>
    </>
  );
  const className = cn("flex items-center gap-3 rounded-lg border px-4 py-3", tone === "blue" ? "border-[#c6daf3] bg-[#e4effd]" : "border-[#f0dfb8] bg-[#fff8e8]");
  return href ? <Link href={href} className={className} data-testid={testId}>{body}</Link> : <div className={className} data-testid={testId}>{body}</div>;
}

/** The weighbridge of the day: the two shifts, the kinds of record, and what is open right now. */
function ScaleBlock({ scale, links }: { scale: DailyScale; links: boolean }) {
  const { session, canOpenCorrections, tracksTrips } = useAuth();
  const showPendingCorrections = !isLeadershipRole(session.user.role);
  const [, go] = useLocation();
  const total = scale.total;
  const listed = scale.onSiteVehicles;
  return (
    <div className="space-y-3" data-testid="daily-scale">
      <h2 className="text-[17px] font-bold tracking-[-.3px]">{t("dept.scale")}</h2>

      <Section title={t("daily.shifts")} className="break-inside-avoid">
        <Table
          head={[t("daily.col.shift"), t("daily.col.records"), t("daily.col.entries"), t("daily.col.exits"), t("daily.col.scaleKg"), t("daily.col.documentKg"), t("daily.col.historicalKg"), t("daily.col.cancelled")]}
          right={[1, 2, 3, 4, 5, 6, 7]}
          testId="table-daily-shifts"
        >
          {scale.shifts.map((s) => (
            <tr key={s.key} data-testid={`row-shift-${s.key}`}>
              <Td className="font-semibold">{s.label}</Td>
              <Td right>{n(s.records)}</Td>
              <Td right>{n(s.entries)}</Td>
              <Td right>{n(s.exits)}</Td>
              <Td right>{fmtKg(s.scaleKg)}</Td>
              <Td right>{fmtKg(s.documentKg)}</Td>
              <Td right>{fmtKg(s.historicalKg)}</Td>
              <Td right className={cn(s.cancelled > 0 && "text-[#b65a54]")}>{n(s.cancelled)}</Td>
            </tr>
          ))}
          <tr className="!border-t-2 !border-[#cfdbe9] bg-[#f4f7fb] font-bold" data-testid="row-shift-total">
            <Td>{t("hl.rp.total")}</Td>
            <Td right>{n(total.records)}</Td>
            <Td right>{n(total.entries)}</Td>
            <Td right>{n(total.exits)}</Td>
            <Td right>{fmtKg(total.scaleKg)}</Td>
            <Td right>{fmtKg(total.documentKg)}</Td>
            <Td right>{fmtKg(total.historicalKg)}</Td>
            <Td right className={cn(total.cancelled > 0 && "text-[#b65a54]")}>{n(total.cancelled)}</Td>
          </tr>
        </Table>
        <p className="border-t border-[#e7edf4] px-4 py-2 text-[11.5px] leading-[1.5] text-[#73849a]">
          {t("daily.weightsNote")}
          {scale.shifts.some((s) => s.key === "untimed") && <> {t("daily.untimedNote")}</>}
        </p>
      </Section>

      <Section title={t("daily.byType")} className="break-inside-avoid">
        <Table head={[t("daily.col.type"), ...scale.shifts.map((s) => s.label), t("hl.rp.total")]} right={[...scale.shifts.map((_, i) => i + 1), scale.shifts.length + 1]} testId="table-daily-types">
          {!scale.byType.length && (
            <tr>
              <td colSpan={scale.shifts.length + 2} className="px-3 py-5 text-center !text-[13px] text-[#788da7]" data-testid="text-daily-types-empty">{t("daily.noRecords")}</td>
            </tr>
          )}
          {scale.byType.map((row) => (
            <tr key={row.key} data-testid={`row-type-${row.key}`}>
              <Td className="font-semibold">{row.label}</Td>
              {scale.shifts.map((s) => <Td key={s.key} right>{n(row[s.key])}</Td>)}
              <Td right className="font-bold">{n(row.total)}</Td>
            </tr>
          ))}
        </Table>
      </Section>

      <Section title={t("daily.open.title")} extra={<span className="text-[11.5px] text-[#73849a]">{t("daily.open.note")}</span>} className="break-inside-avoid" testId="daily-open">
        <div className={cn("grid grid-cols-1 gap-3 px-4 pb-3", showPendingCorrections && "sm:grid-cols-2")}>
          <Figure label={t("daily.open.onSite", { n: scale.vehiclesOnSite })} value={n(scale.vehiclesOnSite)} icon={<Truck size={17} />} href={links && tracksTrips ? "/on-site" : undefined} tone="blue" testId="daily-onsite" />
          {showPendingCorrections && (
            <Figure label={t("daily.open.pending", { n: scale.pendingCorrectionRequests })} value={n(scale.pendingCorrectionRequests)} icon={<ClipboardCheck size={17} />} href={links && canOpenCorrections ? "/corrections" : undefined} tone="amber" testId="daily-pending" />
          )}
        </div>
        {listed.length > 0 && (
          <>
            <div className="px-4 pb-1.5 text-[11.5px] font-semibold text-[#60758e]">{t("daily.open.longest")}</div>
            <Table head={[t("daily.col.plate"), t("daily.col.entryAt"), t("daily.col.sender")]} testId="table-daily-onsite">
              {listed.map((v) => (
                <tr
                  key={v.recordId}
                  tabIndex={links ? 0 : undefined}
                  className={cn(links && "sb-click")}
                  onClick={links ? () => go(`/records/${v.recordId}`) : undefined}
                  onKeyDown={links ? (e) => { if (e.key === "Enter") go(`/records/${v.recordId}`); } : undefined}
                  data-testid={`row-onsite-${v.recordId}`}
                >
                  <Td className="font-bold tracking-[.3px]">{v.plateNumber}</Td>
                  <Td>{fmtDT(v.entryAt)}</Td>
                  <Td className="max-w-[320px] truncate">{v.senderCompanyName || "—"}</Td>
                </tr>
              ))}
            </Table>
            {scale.vehiclesOnSite > listed.length && (
              <p className="border-t border-[#e7edf4] px-4 py-2 text-[11.5px] text-[#73849a]" data-testid="text-daily-onsite-more">{t("daily.open.more", { n: fmtNum(scale.vehiclesOnSite - listed.length) })}</p>
            )}
          </>
        )}
      </Section>
    </div>
  );
}

function GroupTable({ title, heading, groups, testId }: { title: string; heading: string; groups: DailyHaulingGroup[]; testId: string }) {
  return (
    <Section title={title} className="break-inside-avoid">
      <Table head={[heading, t("hl.col.trips"), t("hl.col.quantity")]} right={[1, 2]} testId={testId}>
        {!groups.length && (
          <tr>
            <td colSpan={3} className="px-3 py-5 text-center !text-[13px] text-[#788da7]">{t("daily.noTrips")}</td>
          </tr>
        )}
        {groups.map((g, i) => (
          <tr key={`${g.label}-${i}`}>
            <Td className="max-w-[260px] truncate font-semibold">{g.label}</Td>
            <Td right>{n(g.trips)}</Td>
            <Td right>{totalsText(g.totals)}</Td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}

/** Daşınma of the day: trips and quantity — every unit on its own — by shift, point, project and contractor. */
function HaulingBlock({ hauling, calendarDay = false }: { hauling: DailyHauling; calendarDay?: boolean }) {
  return (
    <div className="space-y-3" data-testid="daily-hauling">
      <h2 className="text-[17px] font-bold tracking-[-.3px]">{t("dept.hauling")}</h2>

      {calendarDay ? (
        <Section title={t("hl.rp.total")} className="break-inside-avoid" testId="daily-hauling-total">
          <Table head={[t("hl.col.trips"), t("hl.col.quantity"), t("hl.dash.vehicles")]} right={[0, 1, 2]}>
            <tr><Td right>{n(hauling.trips)}</Td><Td right>{totalsText(hauling.totals)}</Td><Td right>{n(hauling.vehicles)}</Td></tr>
          </Table>
        </Section>
      ) : <Section title={t("daily.shifts")} className="break-inside-avoid">
        <Table head={[t("daily.col.shift"), t("hl.col.trips"), t("hl.col.quantity")]} right={[1, 2]} testId="table-daily-hauling-shifts">
          {hauling.shifts.map((s) => (
            <tr key={s.key} data-testid={`row-hauling-shift-${s.key}`}>
              <Td className="font-semibold">{s.label}</Td>
              <Td right>{n(s.trips)}</Td>
              <Td right>{totalsText(s.totals)}</Td>
            </tr>
          ))}
          <tr className="!border-t-2 !border-[#cfdbe9] bg-[#f4f7fb] font-bold" data-testid="row-hauling-shift-total">
            <Td>{t("hl.rp.total")}</Td>
            <Td right>{n(hauling.trips)}</Td>
            <Td right>{totalsText(hauling.totals)}</Td>
          </tr>
        </Table>
        <p className="border-t border-[#e7edf4] px-4 py-2 text-[11.5px] leading-[1.5] text-[#73849a]" data-testid="text-daily-vehicles">{t("daily.h.vehicles", { n: fmtNum(hauling.vehicles) })}</p>
      </Section>}

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <GroupTable title={t("hl.ov.byPoint")} heading={t("hl.col.point")} groups={hauling.byPoint} testId="table-daily-points" />
        <GroupTable title={t("dash.byProject")} heading={t("hl.col.project")} groups={hauling.byProject} testId="table-daily-projects" />
        <GroupTable title={t("daily.h.byContractor")} heading={t("hl.col.contractor")} groups={hauling.byContractor} testId="table-daily-contractors" />
      </div>
    </div>
  );
}

/**
 * «Gündəlik icmal» — one operational day on one screen, for both departments.
 * A department's block is there only for a person who may enter it (the server
 * leaves the other one out). The same screen opens from the menu of Tərəzi and
 * of Daşınma; record links work only inside Tərəzi, where those screens are.
 */
export default function Daily() {
  const { department } = useDepartment();
  const haulingOnly = department === "hauling";
  const url = useUrlState();
  const openTv = useOpenTv();

  const chosen = isYmd(url.get("date")) ? url.get("date") : "";
  const params: GetDailyDigestParams = { ...(chosen ? { date: chosen } : {}), ...(haulingOnly ? { scope: "hauling" as const } : {}) };
  const q = useGetDailyDigest(params, { query: { queryKey: getGetDailyDigestQueryKey(params), refetchInterval: haulingOnly ? HAULING_REFRESH_MS : 60_000, refetchOnMount: haulingOnly ? "always" : true, placeholderData: haulingOnly ? undefined : (prev) => prev } });
  const d = q.data;

  const blocks = [
    !haulingOnly && d?.scale && <ScaleBlock key="scale" scale={d.scale} links={department === "scale"} />,
    d?.hauling && <HaulingBlock key="hauling" hauling={d.hauling} calendarDay={haulingOnly} />,
  ];
  // The department the screen was opened from comes first — on paper too.
  if (department === "hauling") blocks.reverse();

  const shown = haulingOnly ? (chosen || d?.date || bakuYmd()) : d?.date ?? chosen;
  const current = d?.currentDate ?? (haulingOnly ? bakuYmd() : undefined);
  // The running day is asked for without a date, so the screen moves on with it at 08:00.
  const show = (date: string) => url.set({ date: date && date !== current ? date : null });

  return (
    <>
    {/* Only on paper: whose document it is and when it was printed. */}
    <div className="mb-3 hidden border-b border-[#0b1f3a] pb-2 print:block">
      <div className="text-[14.5px] font-bold">{t("app.company")} · {t("app.name")}</div>
      <div className="text-[10px] text-[#4a607a]">{t("hl.printAt", { time: fmtDT(new Date().toISOString()) })}</div>
    </div>
    <Page
      title={t("daily.title")}
      sub={shown ? <span data-testid="text-daily-day">{haulingOnly ? fmtD(shown) : t("daily.day", { date: fmtD(shown), next: fmtD(addDays(shown, 1)) })}</span> : undefined}
      actions={
        <div className="no-print flex flex-wrap items-center gap-2">
          <Btn onClick={() => window.print()} disabled={!d} testId="button-daily-print" title={t("hl.exp.printHint")}><Printer size={13} />{t("hl.exp.print")}</Btn>
          <Btn onClick={openTv} testId="button-open-tv"><MonitorPlay size={13} />{t("tv.open")}</Btn>
        </div>
      }
    >
      {!haulingOnly && <p className="mb-2 text-[11.5px] text-[#60758e]" data-testid="text-daily-day-note">{t("daily.dayNote")}</p>}
      <div className="no-print mb-3 flex flex-wrap items-center gap-2" data-testid="daily-controls">
        <Btn className="px-2" onClick={() => show(addDays(shown, -1))} disabled={!shown} title={t("daily.prev")} testId="button-daily-prev"><ChevronLeft size={14} /></Btn>
        <DateTimeField
          clearable={false}
          type="date"
          value={shown}
          max={current}
          onChange={(e) => { if (isYmd(e.target.value)) show(e.target.value); }}
          className="sb-input !h-8 !w-[150px]"
          aria-label={t("daily.date")}
          data-testid="input-daily-date"
        />
        <Btn className="px-2" onClick={() => show(addDays(shown, 1))} disabled={!shown || !current || shown >= current} title={t("daily.next")} testId="button-daily-next"><ChevronRight size={14} /></Btn>
        {!!current && shown !== current && <Btn onClick={() => show("")} testId="button-daily-current">{t("daily.current")}</Btn>}
      </div>

      {q.isLoading ? (
        <div className="space-y-3" data-testid="state-loading">
          <SkeletonBlock className="h-[170px] w-full rounded-lg" />
          <SkeletonBlock className="h-[150px] w-full rounded-lg" />
          <SkeletonBlock className="h-[150px] w-full rounded-lg" />
        </div>
      ) : q.isError || !d ? (
        <div className="sb-card"><ErrorState onRetry={() => q.refetch()} /></div>
      ) : (
        <div className={cn("space-y-6 transition-opacity", q.isPlaceholderData && "opacity-60")}>{blocks}</div>
      )}
    </Page>
    </>
  );
}
