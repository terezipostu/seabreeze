import { test } from "node:test";
import assert from "node:assert/strict";
import { dashboardPointFiltersActive, visibleDashboardPoints } from "./dashboard-points";

const zero = { name: "Ada1", unloads: 0, vehicles: 0, totals: [], openShiftNo: 27 };
const match = { name: "Aypara", unloads: 10, vehicles: 4, totals: [{ quantity: 180, trips: 10 }], openShiftNo: 28 };
const zeroTotal = { name: "Hamam", unloads: 0, vehicles: 0, totals: [{ quantity: 0, trips: 0 }], openShiftNo: null };
const historical = { name: "Historical", unloads: 0, vehicles: 0, totals: [{ quantity: 0, trips: 1 }], openShiftNo: null };

test("the initial today view shows every point, even when there are no trips", () => {
  assert.equal(dashboardPointFiltersActive("today", {}), false);
  const points = [zero, match, zeroTotal];
  assert.equal(visibleDashboardPoints(points, false), points);
});

test("any selected location, material or non-default period filters zero results", () => {
  for (const filters of [{ project: "Source" }, { point: "Aypara" }, { transportType: "Torpaq" }]) {
    assert.equal(dashboardPointFiltersActive("today", filters), true);
  }
  assert.equal(dashboardPointFiltersActive("week", {}), true);
  assert.equal(dashboardPointFiltersActive("today", { project: "", point: "", transportType: "" }), false);
  assert.deepEqual(visibleDashboardPoints([zero, match, zeroTotal], true), [match]);
  assert.deepEqual(visibleDashboardPoints([zero, zeroTotal], true), []);
});

test("nonzero results remain in server order, including historical operations", () => {
  assert.deepEqual(visibleDashboardPoints([zero, historical, match, zeroTotal], true), [historical, match]);
  assert.deepEqual(visibleDashboardPoints([{ ...zero, totals: [{ quantity: 18 }] }], true).length, 1);
  assert.deepEqual(visibleDashboardPoints([{ ...zero, vehicles: 1 }], true).length, 1);
});
