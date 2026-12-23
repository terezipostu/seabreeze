import { barTransform } from "@/lib/chart-motion";
import { useMemo } from "react";
import { Link } from "wouter";
import { addDays, differenceInCalendarDays, isSameMonth } from "date-fns";
import { ArrowRight, ClipboardList, Coins, Timer, Tractor, TriangleAlert } from "lucide-react";
import { fmtD, fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { EmptyState, Page, Section } from "@/components/sb/ui";
import { orderAmountInMonth, type MachineStatus } from "../data";
import { useTransport } from "../store";
import { BASE } from "../shell";
import { DirectionPill, MachineStatusPill, Metric, azn, hrs, periodLabel } from "../shared";

const STATUS_ORDER: MachineStatus[] = ["working", "idle", "repair", "rented_out"];
const STATUS_COLOR: Record<MachineStatus, string> = { working: "#1e6fd9", idle: "#b8cde8", repair: "#d98a84", rented_out: "#4fb38f" };

export default function TransportDashboard() {
  const { state, project, counterparty, machine, operator } = useTransport();
  const now = new Date();

  const m = useMemo(() => {
    const activeOrders = state.orders.filter((o) => o.status === "active");
    const working = state.machines.filter((x) => x.status === "working");
    const monthHours = state.hours.filter((h) => isSameMonth(new Date(h.date), now));
    const normal = monthHours.reduce((s, h) => s + h.normalHours, 0);
    const overtime = monthHours.reduce((s, h) => s + h.overtimeHours, 0);
    const cost = state.orders.filter((o) => o.direction === "in" && o.status !== "cancelled").reduce((s, o) => s + orderAmountInMonth(o, now), 0);
    const income = state.orders.filter((o) => o.direction === "out" && o.status !== "cancelled").reduce((s, o) => s + orderAmountInMonth(o, now), 0);
    const horizon = addDays(now, 7);
    const expiring = activeOrders
      .filter((o) => new Date(o.endDate) <= horizon)
      .sort((a, b) => a.endDate.localeCompare(b.endDate));
    const byStatus = STATUS_ORDER.map((s) => ({ status: s, count: state.machines.filter((x) => x.status === s).length }));
    const byProject = state.projects
      .map((p) => {
        const rows = monthHours.filter((h) => h.projectId === p.id);
        return { project: p, normal: rows.reduce((s, h) => s + h.normalHours, 0), overtime: rows.reduce((s, h) => s + h.overtimeHours, 0) };
      })
      .sort((a, b) => b.normal + b.overtime - (a.normal + a.overtime));
    const recent = [...state.hours].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, 6);
    return {
      activeIn: activeOrders.filter((o) => o.direction === "in").length,
      activeOut: activeOrders.filter((o) => o.direction === "out").length,
      working: working.length, normal, overtime, cost, income, expiring, byStatus, byProject, recent,
    };
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  const maxProject = Math.max(1, ...m.byProject.map((x) => x.normal + x.overtime));
  const total = state.machines.length;

  return (
    <Page title={t("tr.dash.title")} sub={t("tr.dash.sub")}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-[#d8e3ef] bg-[#fcfdff] xl:grid-cols-4">
          <div className="border-b border-r border-[#e2e9f2] xl:border-b-0">
            <Metric label={t("tr.dash.activeOrders")} value={m.activeIn + m.activeOut} icon={ClipboardList} note={`${m.activeIn} ${t("tr.dash.rentedIn")} · ${m.activeOut} ${t("tr.dash.rentedOut")}`} testId="metric-active-orders" />
          </div>
          <div className="border-b border-[#e2e9f2] xl:border-b-0 xl:border-r">
            <Metric label={t("tr.dash.working")} value={m.working} icon={Tractor} note={t("tr.dash.ofTotal", { n: total })} testId="metric-working" />
          </div>
          <div className="border-r border-[#e2e9f2]">
            <Metric label={t("tr.dash.hoursMonth")} value={fmtNum(m.normal)} unit={t("tr.c.hours")} icon={Timer} accent note={<><b className="text-[#b08126]">{fmtNum(m.overtime)} {t("tr.c.hours")}</b> {t("tr.dash.overtimeMonth")}</>} testId="metric-hours" />
          </div>
          <div>
            <Metric label={t("tr.dash.costMonth")} value={fmtNum(m.cost)} unit={t("tr.c.azn")} icon={Coins} note={<>{t("tr.dash.incomeMonth")}: <b className="text-[#26775e]">{azn(m.income)}</b></>} testId="metric-cost" />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <Section title={t("tr.dash.expiring")} extra={<span className="text-[11.5px] text-[#73849a]">{t("tr.dash.expiringSub")}</span>} testId="section-expiring">
            {!m.expiring.length ? (
              <EmptyState title={t("tr.dash.noExpiring")} />
            ) : (
              <div className="px-4 pb-2">
                {m.expiring.map((o) => {
                  const left = differenceInCalendarDays(new Date(o.endDate), now);
                  const tone = left < 0 ? "text-[#b65a54]" : left <= 2 ? "text-[#b08126]" : "text-[#30465f]";
                  return (
                    <Link key={o.id} href={`${BASE}/sifarisler?q=${encodeURIComponent(o.no)}`} className="flex items-center justify-between gap-3 border-b border-[#edf1f6] py-2.5 last:border-0" data-testid={`link-expiring-${o.id}`}>
                      <div className="flex min-w-0 items-center gap-3">
                        <span className={cn("rounded-md p-2", left <= 2 ? "bg-[#fff3db] text-[#b08126]" : "bg-[#f0f5fb] text-[#718bab]")}><TriangleAlert size={14} /></span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-[12.5px] font-bold"><span className="truncate">{o.machineName}</span><DirectionPill direction={o.direction} /></div>
                          <div className="mt-0.5 truncate text-[10.5px] text-[#8291a3]">{o.no} · {counterparty(o.counterpartyId)} · {periodLabel(o.periodType)}{o.projectId ? ` · ${project(o.projectId)}` : ""}</div>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className={cn("text-[12px] font-semibold", tone)}>{left < 0 ? t("tr.dash.overdue", { n: -left }) : left === 0 ? t("tr.dash.endsToday") : t("tr.dash.daysLeft", { n: left })}</div>
                        <div className="mt-0.5 text-[10.5px] text-[#91a0b1]">{fmtD(o.endDate)}</div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
            <Link href={`${BASE}/sifarisler`} className="flex items-center justify-between border-t border-[#e5ecf4] px-4 py-2 text-[11.5px] font-semibold text-[#1e6fd9]" data-testid="link-all-orders">
              {t("tr.nav.orders")}
              <ArrowRight size={13} />
            </Link>
          </Section>

          <Section title={t("tr.dash.fleetStatus")} extra={<span className="rounded bg-[#e4effe] px-2 py-0.5 text-[12.5px] font-bold text-[#1e6fd9]">{total}</span>} testId="section-fleet">
            <div className="px-4 pb-3">
              <div className="relative h-2.5 overflow-hidden rounded bg-[#edf2f8]">
                {m.byStatus.map((s, i) => (
                  <span key={s.status} className="sb-chart-bar absolute inset-0" style={{
                    transform: barTransform(s.count, total, m.byStatus.slice(0, i).reduce((sum, item) => sum + item.count, 0)),
                    background: STATUS_COLOR[s.status],
                  }} />
                ))}
              </div>
              <div className="mt-3 space-y-2">
                {m.byStatus.map((s) => (
                  <div key={s.status} className="flex items-center justify-between text-[12.5px]">
                    <span className="flex items-center gap-2"><i className="inline-block h-2 w-2 rounded-sm" style={{ background: STATUS_COLOR[s.status] }} /><MachineStatusPill status={s.status} /></span>
                    <b data-testid={`text-fleet-${s.status}`}>{s.count}</b>
                  </div>
                ))}
              </div>
            </div>
            <Link href={`${BASE}/texnika`} className="flex items-center justify-between border-t border-[#e5ecf4] px-4 py-2 text-[11.5px] font-semibold text-[#1e6fd9]" data-testid="link-all-machines">
              {t("tr.nav.machines")}
              <ArrowRight size={13} />
            </Link>
          </Section>

          <Section className="min-w-0" title={t("tr.dash.recentHours")} extra={<Link href={`${BASE}/saatlar`} className="text-[11.5px] font-semibold text-[#1e6fd9]" data-testid="link-all-hours">{t("tr.nav.hours")} →</Link>}>
            {!m.recent.length ? <EmptyState title={t("tr.h.empty")} /> : (
              <div className="overflow-x-auto">
                <table className="sb-table w-full">
                  <thead>
                    <tr><th className="px-3 py-2.5">{t("tr.h.date")}</th><th className="px-3 py-2.5">{t("tr.h.machine")}</th><th className="px-3 py-2.5">{t("tr.h.operator")}</th><th className="px-3 py-2.5 text-right">{t("tr.h.normal")}</th><th className="px-3 py-2.5 text-right">{t("tr.h.overtime")}</th></tr>
                  </thead>
                  <tbody>
                    {m.recent.map((h) => {
                      const mc = machine(h.machineId);
                      return (
                        <tr key={h.id} data-testid={`row-recent-hours-${h.id}`}>
                          <td className="px-3 py-2">{fmtD(h.date)}</td>
                          <td className="px-3 py-2 font-semibold">{mc ? `${mc.code} · ${mc.name}` : "—"}</td>
                          <td className="px-3 py-2">{operator(h.operatorId)}</td>
                          <td className="px-3 py-2 text-right">{hrs(h.normalHours)}</td>
                          <td className={cn("px-3 py-2 text-right", h.overtimeHours > 0 && "font-bold text-[#b08126]")}>{h.overtimeHours ? hrs(h.overtimeHours) : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section title={t("tr.dash.hoursByProject")} extra={<span className="text-[10px] text-[#8192a5]">{t("tr.c.hours")}</span>}>
            {!m.byProject.length ? <EmptyState title={t("tr.h.empty")} /> : (
              <div className="space-y-2.5 px-4 py-3">
                {m.byProject.map((x, i) => (
                  <div key={x.project.id}>
                    <div className="mb-1 flex justify-between gap-2 text-[11.5px]">
                      <span className="truncate">{x.project.name}</span>
                      <b className="shrink-0">{fmtNum(x.normal + x.overtime)} <span className="font-normal text-[#b08126]">· +{fmtNum(x.overtime)}</span></b>
                    </div>
                    <div className="relative h-[5px] overflow-hidden rounded bg-[#edf2f8]">
                      <div className="sb-chart-bar absolute inset-0 bg-[#1e6fd9]" style={{ transform: barTransform(x.normal, maxProject), opacity: 1 - i * 0.14 }} />
                      <div className="sb-chart-bar absolute inset-0 bg-[#e3b45a]" style={{ transform: barTransform(x.overtime, maxProject, x.normal) }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </div>
      </div>
    </Page>
  );
}
