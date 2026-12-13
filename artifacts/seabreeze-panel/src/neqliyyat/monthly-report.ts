import { eachDayOfInterval, endOfMonth, isSameMonth, isWeekend, startOfMonth } from "date-fns";
import { orderAmountInMonth, type TransportState } from "./data";

// Visit each entry once. A rental's day allocation is the same in both
// views, so calculate it only once even when a machine has a project.
export function monthlyReport(state: TransportState, month: Date) {
  const workDays = eachDayOfInterval({ start: startOfMonth(month), end: endOfMonth(month) }).filter(d => !isWeekend(d)).length;
  const projects = new Map(state.projects.map(p => [p.id, {
    ...p, machines: new Set<number>(), normal: 0, overtime: 0, cost: 0,
  }]));
  const machines = new Map(state.machines.map(m => [m.id, {
    m, normal: 0, overtime: 0, days: new Set<string>(), cost: 0, income: 0,
  }]));
  const totals = { normal: 0, overtime: 0, cost: 0, income: 0 };
  for (const h of state.hours) {
    if (!isSameMonth(new Date(h.date), month)) continue;
    totals.normal += h.normalHours;
    totals.overtime += h.overtimeHours;
    const project = projects.get(h.projectId);
    if (project) {
      project.normal += h.normalHours;
      project.overtime += h.overtimeHours;
      project.machines.add(h.machineId);
    }
    const machine = machines.get(h.machineId);
    if (machine) {
      machine.normal += h.normalHours;
      machine.overtime += h.overtimeHours;
      machine.days.add(h.date);
    }
  }
  for (const o of state.orders) {
    if (o.status === "cancelled") continue;
    const amount = orderAmountInMonth(o, month);
    const machine = o.machineId === null ? undefined : machines.get(o.machineId);
    if (o.direction === "out") {
      totals.income += amount;
      if (machine) machine.income += amount;
    } else {
      if (machine) machine.cost += amount;
      const project = o.projectId === null ? undefined : projects.get(o.projectId);
      if (project) project.cost += amount;
      if (!o.projectId) totals.cost += amount;
    }
  }
  const byProject = [...projects.values()].filter(x => x.normal + x.overtime + x.cost > 0)
    .map(x => ({ ...x, machines: x.machines.size }));
  totals.cost += byProject.reduce((sum, x) => sum + x.cost, 0);
  const byMachine = [...machines.values()].filter(x => x.normal + x.overtime + x.cost + x.income > 0)
    .map(x => ({ ...x, days: x.days.size, utilization: workDays ? Math.round(x.days.size / workDays * 100) : 0 }))
    .sort((a, b) => b.normal + b.overtime - (a.normal + a.overtime));
  return { workDays, byProject, byMachine, totals };
}
