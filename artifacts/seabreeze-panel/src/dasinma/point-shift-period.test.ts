import assert from "node:assert/strict";
import { test } from "node:test";
import { pointShiftPeriod } from "./point-shift-period";

const open = { active: false, open: { startedAt: "2026-12-13T04:00Z" } };
const active = { active: true, open: null };
const historical = { active: false, open: null };
const today = { dateFrom: "2026-12-13", dateTo: "2026-12-13", points: [active, open, historical] };
const year = { from: "2026-01-01", to: today.dateTo };

test("year keeps point options immediately without displaying today's trips as annual totals", () => {
  assert.deepEqual(pointShiftPeriod(undefined, year), { choices: [], report: undefined });
  const pending = pointShiftPeriod(today, year);
  assert.equal(pending.choices, today.points);
  assert.equal(pending.report, undefined);
  const loaded = { ...today, dateFrom: year.from };
  assert.equal(pointShiftPeriod(loaded, year).report, loaded);
});

test("switching to a different period keeps current points and hides unrelated historical ones", () => {
  const other = { from: "2026-12-01", to: "2026-12-12" };
  assert.deepEqual(pointShiftPeriod(today, other), { choices: [active, open], report: undefined });
});
