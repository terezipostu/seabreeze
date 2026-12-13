import { useViewState } from "@/lib/view-memory";
import { useMemo } from "react";
import { eachDayOfInterval, endOfMonth, format, isSameMonth, isWeekend, startOfMonth, subMonths } from "date-fns";
import { fmtNum } from "@/lib/format";
import { t, tk } from "@/i18n";
import { cn } from "@/lib/utils";
import { Page, Section, Tabs } from "@/components/sb/ui";
import { orderAmountInMonth } from "../data";
import { useTransport } from "../store";
import { Select, Table, azn, hrs, typeLabel } from "../shared";

const monthLabel = (d: Date) => `${tk("month", String(d.getMonth() + 1))} ${d.getFullYear()}`;

type View = "project" | "machine";

export default function ReportsPage() {
  const { state, counterparty } = useTransport();
  const months = useMemo(() => [0, 1, 2].map((i) => startOfMonth(subMonths(new Date(), i))), []);
  const [monthKey, setMonthKey] = useViewState("monthKey", format(months[0], "yyyy-MM"));
  const [view, setView] = useViewState<View>("view", "project");
  const month = months.find((m) => format(m, "yyyy-MM") === monthKey) ?? months[0];

  const r = useMemo(() => {
    const hours = state.hours.filter((h) => isSameMonth(new Date(h.date), month));
    const workDays = eachDayOfInterval({ start: startOfMonth(month), end: endOfMonth(month) }).filter((d) => !isWeekend(d)).length;
    const orders = state.orders.filter((o) => o.status !== "cancelled");

    const byProject = state.projects.map((p) => {
      const rows = hours.filter((h) => h.projectId === p.id);
      const machines = new Set(rows.map((h) => h.machineId));
      const cost = orders.filter((o) => o.direction === "in" && o.projectId === p.id).reduce((s, o) => s + orderAmountInMonth(o, month), 0);
      return { id: p.id, name: p.name, location: p.location, machines: machines.size, normal: rows.reduce((s, h) => s + h.normalHours, 0), overtime: rows.reduce((s, h) => s + h.overtimeHours, 0), cost };
    }).filter((x) => x.normal + x.overtime + x.cost > 0);

    const byMachine = state.machines.map((m) => {
      const rows = hours.filter((h) => h.machineId === m.id);
      const normal = rows.reduce((s, h) => s + h.normalHours, 0);
      const overtime = rows.reduce((s, h) => s + h.overtimeHours, 0);
      const days = new Set(rows.map((h) => h.date)).size;
      const own = orders.filter((o) => o.machineId === m.id);
      const cost = own.filter((o) => o.direction === "in").reduce((s, o) => s + orderAmountInMonth(o, month), 0);
      const income = own.filter((o) => o.direction === "out").reduce((s, o) => s + orderAmountInMonth(o, month), 0);
      return { m, normal, overtime, days, utilization: workDays ? Math.round((days / workDays) * 100) : 0, cost, income };
    }).filter((x) => x.normal + x.overtime + x.cost + x.income > 0).sort((a, b) => b.normal + b.overtime - (a.normal + a.overtime));

    const income = orders.filter((o) => o.direction === "out").reduce((s, o) => s + orderAmountInMonth(o, month), 0);
    const totals = {
      normal: hours.reduce((s, h) => s + h.normalHours, 0),
      overtime: hours.reduce((s, h) => s + h.overtimeHours, 0),
      cost: byProject.reduce((s, x) => s + x.cost, 0) + orders.filter((o) => o.direction === "in" && !o.projectId).reduce((s, o) => s + orderAmountInMonth(o, month), 0),
      income,
    };
    return { workDays, byProject, byMachine, totals };
  }, [state, month]);

  const maxP = Math.max(1, ...r.byProject.map((x) => x.normal + x.overtime));

  return (
    <Page
      title={t("tr.r.title")}
      sub={`${t("tr.r.sub")} · ${t("tr.r.workDays", { n: r.workDays })}`}
      actions={
        <Select value={monthKey} onChange={setMonthKey} className="!h-8 !w-[170px]" testId="select-report-month">
          {months.map((m) => <option key={format(m, "yyyy-MM")} value={format(m, "yyyy-MM")}>{monthLabel(m)}</option>)}
        </Select>
      }
    >
      <div className="mb-3 grid grid-cols-2 overflow-hidden rounded-lg border border-[#d8e3ef] bg-[#fcfdff] xl:grid-cols-4">
        {[
          [t("tr.r.hours"), fmtNum(r.totals.normal), t("tr.c.hours"), ""],
          [t("tr.r.overtime"), fmtNum(r.totals.overtime), t("tr.c.hours"), "text-[#b08126]"],
          [t("tr.r.cost"), fmtNum(r.totals.cost), t("tr.c.azn"), "text-[#1e6fd9]"],
          [t("tr.r.income"), fmtNum(r.totals.income), t("tr.c.azn"), "text-[#26775e]"],
        ].map(([label, value, unit, cls], i) => (
          <div key={label} className={cn("border-[#e2e9f2] p-4", i % 2 === 0 && "border-r", i < 2 && "border-b xl:border-b-0", i === 1 && "xl:border-r")} data-testid={`report-total-${i}`}>
            <div className="text-[11.5px] font-medium text-[#60758e]">{label}</div>
            <div className="mt-2 flex items-baseline gap-1.5"><strong className={cn("text-[29.5px] leading-none tracking-[-.8px]", cls)}>{value}</strong><span className="text-[11.5px] text-[#6f8094]">{unit}</span></div>
            <p className="mt-2 text-[10.5px] text-[#8493a5]">{monthLabel(month)}</p>
          </div>
        ))}
      </div>

      <Tabs value={view} onChange={(v) => setView(v as View)} items={[{ key: "project", label: t("tr.r.byProject") }, { key: "machine", label: t("tr.r.byMachine") }]} />

      {view === "project" ? (
        <Section title={t("tr.r.byProject")} extra={<span className="text-[11.5px] text-[#73849a]">{monthLabel(month)}</span>}>
          {!r.byProject.length ? <p className="px-4 py-8 text-center text-[12.5px] text-[#8392a6]">{t("tr.r.noData")}</p> : (
            <Table head={[t("tr.o.project"), t("tr.r.machines"), t("tr.r.hours"), t("tr.r.overtime"), t("tr.r.cost"), ""]} right={[1, 2, 3, 4]}>
              {r.byProject.map((x) => (
                <tr key={x.id} data-testid={`row-report-project-${x.id}`}>
                  <td className="px-3 py-2 font-semibold">{x.name}<span className="block text-[10.5px] font-normal text-[#8291a3]">{x.location}</span></td>
                  <td className="px-3 py-2 text-right">{x.machines}</td>
                  <td className="px-3 py-2 text-right">{hrs(x.normal)}</td>
                  <td className={cn("px-3 py-2 text-right", x.overtime > 0 && "font-bold text-[#b08126]")}>{hrs(x.overtime)}</td>
                  <td className="px-3 py-2 text-right font-bold text-[#1e6fd9]">{azn(x.cost)}</td>
                  <td className="w-[180px] px-3 py-2">
                    <div className="flex h-[6px] overflow-hidden rounded bg-[#edf2f8]">
                      <div className="h-full bg-[#1e6fd9]" style={{ width: `${(x.normal / maxP) * 100}%` }} />
                      <div className="h-full bg-[#e3b45a]" style={{ width: `${(x.overtime / maxP) * 100}%` }} />
                    </div>
                  </td>
                </tr>
              ))}
              <tr className="bg-[#f4f7fb] font-bold">
                <td className="px-3 py-2">{t("tr.r.total")}</td>
                <td className="px-3 py-2 text-right">{r.byProject.reduce((s, x) => s + x.machines, 0)}</td>
                <td className="px-3 py-2 text-right">{hrs(r.byProject.reduce((s, x) => s + x.normal, 0))}</td>
                <td className="px-3 py-2 text-right text-[#b08126]">{hrs(r.byProject.reduce((s, x) => s + x.overtime, 0))}</td>
                <td className="px-3 py-2 text-right text-[#1e6fd9]">{azn(r.byProject.reduce((s, x) => s + x.cost, 0))}</td>
                <td />
              </tr>
            </Table>
          )}
        </Section>
      ) : (
        <Section title={t("tr.r.byMachine")} extra={<span className="text-[11.5px] text-[#73849a]">{monthLabel(month)}</span>}>
          {!r.byMachine.length ? <p className="px-4 py-8 text-center text-[12.5px] text-[#8392a6]">{t("tr.r.noData")}</p> : (
            <Table head={[t("tr.m.code"), t("tr.m.name"), t("tr.m.ownership"), t("tr.r.hours"), t("tr.r.overtime"), t("tr.r.utilization"), t("tr.r.cost"), t("tr.r.income")]} right={[3, 4, 5, 6, 7]}>
              {r.byMachine.map((x) => (
                <tr key={x.m.id} data-testid={`row-report-machine-${x.m.id}`}>
                  <td className="px-3 py-2 font-bold tracking-[.3px]">{x.m.code}</td>
                  <td className="px-3 py-2 font-semibold">{x.m.name}<span className="block text-[10.5px] font-normal text-[#8291a3]">{typeLabel(x.m.type)}</span></td>
                  <td className="px-3 py-2">{x.m.ownership === "own" ? <span className="text-[#26775e]">{t("tr.m.own")}</span> : <span>{t("tr.m.rented")}<span className="block text-[10.5px] text-[#8291a3]">{counterparty(x.m.supplierId)}</span></span>}</td>
                  <td className="px-3 py-2 text-right">{hrs(x.normal)}</td>
                  <td className={cn("px-3 py-2 text-right", x.overtime > 0 && "font-bold text-[#b08126]")}>{x.overtime ? hrs(x.overtime) : "—"}</td>
                  <td className="px-3 py-2 text-right">
                    <span className="inline-flex items-center gap-2">
                      <span className="h-[5px] w-[60px] overflow-hidden rounded bg-[#edf2f8]"><span className={cn("block h-full", x.utilization >= 70 ? "bg-[#26775e]" : x.utilization >= 40 ? "bg-[#1e6fd9]" : "bg-[#d98a84]")} style={{ width: `${x.utilization}%` }} /></span>
                      <b className="w-[34px] text-right">{x.utilization}%</b>
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right text-[#1e6fd9]">{x.cost ? azn(x.cost) : "—"}</td>
                  <td className="px-3 py-2 text-right text-[#26775e]">{x.income ? azn(x.income) : "—"}</td>
                </tr>
              ))}
            </Table>
          )}
          <p className="px-4 py-2 text-[10.5px] text-[#8a9bb0]">{t("tr.r.utilization")}: {t("tr.r.workDays", { n: r.workDays })} = 100%</p>
        </Section>
      )}
    </Page>
  );
}
