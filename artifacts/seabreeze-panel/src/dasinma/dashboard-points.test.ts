import { test } from "node:test";
import assert from "node:assert/strict";
import { dashboardPointFiltersActive, hideTestDashboardPoints, orderDashboardPoints, receiptsBelowFold, visibleDashboardPoints } from "./dashboard-points";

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

test("active points take priority, inactive points follow Azerbaijani alphabetical order", () => {
  const activeZ = { ...match, name: "Zəfər", openShiftNo: 30 };
  const activeA = { ...zero, name: "Ada1" };
  const inactive = ["Şahdağ", "Parking1", "Çinar", "Aypara", "Günəş paneli", "Bakı", "Sahil"].map(name => ({ ...zeroTotal, name }));
  const unnamed = { ...zeroTotal, name: null };
  const input = [inactive[0]!, activeZ, inactive[1]!, inactive[2]!, activeA, ...inactive.slice(3), unnamed];
  const before = [...input];
  assert.deepEqual(orderDashboardPoints(input).map(p => p.name), ["Zəfər", "Ada1", "Aypara", "Bakı", "Çinar", "Günəş paneli", "Parking1", "Sahil", "Şahdağ", null]);
  assert.deepEqual(input, before);
});

test("a newly opened point moves before inactive points without bypassing existing filters", () => {
  const inactiveMatch = { ...match, openShiftNo: null };
  const activeHistorical = { ...historical, openShiftNo: 31 };
  const input = [inactiveMatch, zero, activeHistorical];
  assert.deepEqual(orderDashboardPoints(visibleDashboardPoints(input, true)), [activeHistorical, inactiveMatch]);
  assert.deepEqual(orderDashboardPoints([inactiveMatch, { ...activeHistorical, openShiftNo: null }]).map(p => p.name), ["Aypara", "Historical"]);
  assert.deepEqual(orderDashboardPoints([]), []);
});

test("leadership dashboard hides only the test checkpoint, not actual points or their records", () => {
  const input = [zero, { ...match, name: "Test Məntəqə" }, { ...match, name: "Test Menteqe" }, { ...match, name: "TEST MƏNTƏQƏSİ" }, { ...match, name: "Test Sahəsi" }, match, { ...match, name: null }];
  assert.deepEqual(hideTestDashboardPoints(input).map(p => p.name), ["Ada1", "Test Sahəsi", "Aypara", null]);
  assert.equal(input.length, 7);
  assert.equal(input[1]!.unloads, 10);
});

test("receipts render eagerly under short grids and on tall screens", () => {
  assert.equal(receiptsBelowFold(4, 1366, 800), false);
  assert.equal(receiptsBelowFold(14, 1366, 800), true);
  assert.equal(receiptsBelowFold(14, 1920, 1080), false);
  assert.equal(receiptsBelowFold(14, 390, 844), true);
  assert.equal(receiptsBelowFold(2, 390, 844), false);
  assert.equal(receiptsBelowFold(1, 200, 500), false);
});
