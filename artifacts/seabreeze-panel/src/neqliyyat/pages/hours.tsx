import { barTransform } from "@/lib/chart-motion";
import { useViewState } from "@/lib/view-memory";
import { useMemo } from "react";
import { isSameMonth, isSameWeek } from "date-fns";
import { fmtD, fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { EmptyState, Page, Section, Tabs } from "@/components/sb/ui";
import { useTransport } from "../store";
import { Select, Table, hrs } from "../shared";

type Range = "week" | "month" | "all";

export default function HoursPage() {
  const { state, project, operator, machine } = useTransport();
  const [range, setRange] = useViewState<Range>("range", "week");
  const [machineId, setMachineId] = useViewState("machineId", "");
  const [operatorId, setOperatorId] = useViewState("operatorId", "");
  const [projectId, setProjectId] = useViewState("projectId", "");

  const rows = useMemo(() => {
    const now = new Date();
    return state.hours
      .filter((h) => {
        const d = new Date(h.date);
        if (range === "week" && !isSameWeek(d, now, { weekStartsOn: 1 })) return false;
        if (range === "month" && !isSameMonth(d, now)) return false;
        if (machineId && h.machineId !== Number(machineId)) return false;
        if (operatorId && h.operatorId !== Number(operatorId)) return false;
        if (projectId && h.projectId !== Number(projectId)) return false;
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  }, [state.hours, range, machineId, operatorId, projectId]);

  const sum = rows.reduce((s, h) => ({ n: s.n + h.normalHours, o: s.o + h.overtimeHours }), { n: 0, o: 0 });

  const byOperator = useMemo(() => {
    const map = new Map<number, { n: number; o: number; days: Set<string> }>();
    for (const h of rows) {
      const e = map.get(h.operatorId) ?? { n: 0, o: 0, days: new Set<string>() };
      e.n += h.normalHours; e.o += h.overtimeHours; e.days.add(h.date);
      map.set(h.operatorId, e);
    }
    return [...map.entries()].map(([id, e]) => ({ id, ...e })).sort((a, b) => b.n + b.o - (a.n + a.o));
  }, [rows]);
  const maxOp = Math.max(1, ...byOperator.map((x) => x.n + x.o));

  return (
    <Page title={t("tr.h.title")} sub={t("tr.h.sub")}>
      <Tabs value={range} onChange={(v) => setRange(v as Range)} items={[
        { key: "week", label: t("tr.h.week") },
        { key: "month", label: t("tr.h.month") },
        { key: "all", label: t("tr.h.all") },
      ]} />
      <div className="mb-3 grid grid-cols-3 overflow-hidden rounded-lg border border-[#d8e3ef] bg-[#fcfdff]">
        {[
          [t("tr.h.sumNormal"), fmtNum(sum.n), ""],
          [t("tr.h.sumOvertime"), fmtNum(sum.o), "text-[#b08126]"],
          [t("tr.h.total"), fmtNum(sum.n + sum.o), "text-[#1e6fd9]"],
        ].map(([label, value, cls], i) => (
          <div key={label} className={cn("p-4", i < 2 && "border-r border-[#e2e9f2]")} data-testid={`hours-sum-${i}`}>
            <div className="text-[11.5px] font-medium text-[#60758e]">{label}</div>
            <div className="mt-2 flex items-baseline gap-1.5"><strong className={cn("text-[29.5px] leading-none tracking-[-.8px]", cls)}>{value}</strong><span className="text-[11.5px] text-[#6f8094]">{t("tr.c.hours")}</span></div>
            {i === 2 && <p className="mt-2 text-[10.5px] text-[#8493a5]">{t("tr.h.entries", { n: rows.length })}</p>}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 2xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Section
          className="min-w-0"
          title={t("tr.h.entries", { n: rows.length })}
          extra={
            <div className="flex flex-wrap items-center gap-2">
              <Select value={machineId} onChange={setMachineId} className="!h-8 !w-[150px]" testId="select-hours-machine-filter">
                <option value="">{t("tr.h.machine")}: {t("common.all")}</option>
                {state.machines.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}
              </Select>
              <Select value={operatorId} onChange={setOperatorId} className="!h-8 !w-[150px]" testId="select-hours-operator-filter">
                <option value="">{t("tr.h.operator")}: {t("common.all")}</option>
                {state.operators.map((o) => <option key={o.id} value={o.id}>{o.fullName}</option>)}
              </Select>
              <Select value={projectId} onChange={setProjectId} className="!h-8 !w-[170px]" testId="select-hours-project-filter">
                <option value="">{t("tr.h.project")}: {t("common.all")}</option>
                {state.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </div>
          }
        >
          {!rows.length ? (
            <EmptyState title={t("tr.h.empty")} />
          ) : (
            <div className="max-h-[560px] overflow-auto">
              <Table head={[t("tr.h.date"), t("tr.h.machine"), t("tr.h.operator"), t("tr.h.project"), t("tr.h.normal"), t("tr.h.overtime"), t("tr.h.total"), t("tr.h.note")]} right={[4, 5, 6]}>
                {rows.map((h) => {
                  const m = machine(h.machineId);
                  return (
                    <tr key={h.id} data-testid={`row-hours-${h.id}`}>
                      <td className="px-3 py-2">{fmtD(h.date)}</td>
                      <td className="px-3 py-2 font-semibold">{m ? `${m.code} · ${m.name}` : "—"}</td>
                      <td className="px-3 py-2">{operator(h.operatorId)}</td>
                      <td className="px-3 py-2">{project(h.projectId)}</td>
                      <td className="px-3 py-2 text-right">{hrs(h.normalHours)}</td>
                      <td className={cn("px-3 py-2 text-right", h.overtimeHours > 0 ? "font-bold text-[#b08126]" : "text-[#9fb0c4]")}>{h.overtimeHours ? hrs(h.overtimeHours) : "—"}</td>
                      <td className="px-3 py-2 text-right font-bold">{hrs(h.normalHours + h.overtimeHours)}</td>
                      <td className="max-w-[200px] truncate px-3 py-2 text-[#6f8298]">{h.note || ""}</td>
                    </tr>
                  );
                })}
              </Table>
            </div>
          )}
        </Section>
        <Section className="min-w-0" title={t("tr.h.byOperator")} extra={<span className="text-[10px] text-[#8192a5]">{t("tr.c.hours")}</span>}>
          <div className="space-y-2.5 px-4 py-3">
            {!byOperator.length && <p className="py-4 text-center text-[12.5px] text-[#8392a6]">{t("tr.h.empty")}</p>}
            {byOperator.map((x, i) => (
              <div key={x.id} data-testid={`operator-bar-${x.id}`}>
                <div className="mb-1 flex justify-between gap-2 text-[11.5px]">
                  <span className="truncate">{operator(x.id)} <span className="text-[#8a9bb0]">· {t("tr.r.workDays", { n: x.days.size })}</span></span>
                  <b className="shrink-0">{fmtNum(x.n + x.o)} <span className="font-normal text-[#b08126]">· +{fmtNum(x.o)}</span></b>
                </div>
                <div className="relative h-[5px] overflow-hidden rounded bg-[#edf2f8]">
                  <div className="sb-chart-bar absolute inset-0 bg-[#1e6fd9]" style={{ transform: barTransform(x.n, maxOp), opacity: 1 - i * 0.1 }} />
                  <div className="sb-chart-bar absolute inset-0 bg-[#e3b45a]" style={{ transform: barTransform(x.o, maxOp, x.n) }} />
                </div>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </Page>
  );
}
