import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_STATE, type TransportState } from "./data";
import { monthlyReport } from "./monthly-report";

test("transport groups days, machines and monthly rent once without counting cancellations", () => {
  const month = new Date(2026, 11, 10);
  assert.deepEqual(monthlyReport(EMPTY_STATE, month).byMachine, []);
  const hours = { id: 1, date: "2026-12-10", projectId: 1, machineId: 1, operatorId: 1, normalHours: 4, overtimeHours: 1, note: "" };
  const order = {
    id: 1, no: "1", direction: "in", projectId: 1, machineId: 1, machineName: "", machineType: "loader",
    periodType: "daily", rate: 30, startDate: "2026-11-30", endDate: "2026-12-02", status: "finished",
    overtimeRate: 0, counterpartyId: 1, note: "", createdAt: "",
  } as const;
  const state: TransportState = {
    ...EMPTY_STATE, projects: [{ id: 1, name: "", location: "" }],
    machines: [{ id: 1, code: "", name: "", type: "loader", status: "working", plate: null, year: 2025,
      supplierId: null, ownership: "own", projectId: 1, operatorId: 1, hourlyRate: 0, overtimeRate: 0 }],
    hours: [hours, { ...hours, id: 2 }, { ...hours, id: 3, date: "2026-11-12" }],
    orders: [order, { ...order, id: 2, direction: "out" }, { ...order, id: 3, status: "cancelled" },
      { ...order, id: 4, projectId: null, machineId: null }],
  };
  const result = monthlyReport(state, month);
  assert.deepEqual(result.totals, { normal: 8, overtime: 2, cost: 120, income: 60 });
  assert.equal(result.byMachine[0]?.days, 1);
  assert.equal(result.byMachine[0]?.cost, 60);
  assert.equal(result.byMachine[0]?.income, 60);
  assert.equal(result.byProject[0]?.machines, 1);
  assert.equal(result.byProject[0]?.cost, 60);
});
