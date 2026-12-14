import assert from "node:assert/strict";
import { test } from "node:test";
import { dateParams, selectedPeriod, togglePeriod, type PeriodKey } from "./period-selection";
import { pointShiftPeriod } from "./point-shift-period";

const today = "2026-12-14";
const custom = { from: "2026-10-28", to: "2026-11-02" };

test("overlapping choices count each day once, with no extra request fields for a single interval", () => {
  assert.deepEqual(selectedPeriod(["yesterday", "today", "year", "week"], custom, today, true),
    { range: { from: "2026-01-01", to: today }, days: 348 });
  assert.deepEqual(selectedPeriod(["today", "yesterday"], custom, "2027-01-01"),
    { range: { from: "2026-12-31", to: "2027-01-01" }, days: 2 });
  assert.equal(selectedPeriod(["week"], custom, today, true).days, 7);
  assert.equal(selectedPeriod(["week"], custom, today).days, 1);
});

test("custom and preset ranges merge without filling gaps or changing the saved custom selection", () => {
  const a = selectedPeriod(["today", "custom", "lastMonth"], custom, today);
  const b = selectedPeriod(["lastMonth", "today", "custom"], custom, today);
  assert.deepEqual(a, b);
  assert.equal(a.days, 35);
  assert.deepEqual(dateParams(a.range), {
    dateFrom: "2026-10-28", dateTo: today, dateRanges: "2026-10-28:2026-11-30,2026-12-14:2026-12-14",
  });
  assert.equal(custom.to, "2026-11-02");
  const previous = { dateFrom: a.range.from, dateTo: today, points: [] };
  assert.equal(pointShiftPeriod(previous, a.range).report, undefined);
  assert.ok(pointShiftPeriod({ ...previous, dateRanges: a.range.dateRanges }, a.range).report);
});

test("removing one period preserves the others and leaves at least one day selected", () => {
  const both = togglePeriod<PeriodKey>(["today"], "lastMonth");
  assert.deepEqual(both, ["today", "lastMonth"]);
  assert.deepEqual(togglePeriod(both, "today"), ["lastMonth"]);
  assert.deepEqual(togglePeriod(["lastMonth"], "lastMonth"), ["lastMonth"]);
});
