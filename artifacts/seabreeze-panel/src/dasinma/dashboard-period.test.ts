import { test } from "node:test";
import assert from "node:assert/strict";
import { lastSevenDays, leadershipReportRange } from "./dashboard-period";
import { isLeadershipRole, isManagerHiddenSection } from "../lib/leadership";

test("leadership dashboard week includes today and the preceding six days", () => {
  assert.deepEqual(lastSevenDays("2026-12-07"), { from: "2026-12-01", to: "2026-12-07" });
  assert.deepEqual(lastSevenDays("2027-01-02"), { from: "2026-12-27", to: "2027-01-02" });
  assert.deepEqual(lastSevenDays("2028-03-01"), { from: "2028-02-24", to: "2028-03-01" });
});
test("leadership presentation is limited to manager and top_manager", () => {
  assert.equal(isLeadershipRole("manager"), true);
  assert.equal(isLeadershipRole("top_manager"), true);
  for (const role of ["admin", "super_admin", "operator", "warehouse_manager", ""]) {
    assert.equal(isLeadershipRole(role), false);
  }
});

test("leadership report and dashboard use the same week and custom date bounds", () => {
  const calendarWeek = { from: "2026-12-07", to: "2026-12-10" };
  assert.deepEqual(leadershipReportRange("week", calendarWeek, "2026-12-10"), { from: "2026-12-04", to: "2026-12-10" });
  const month = { from: "2026-12-01", to: "2026-12-10" };
  assert.deepEqual(leadershipReportRange("month", month, "2026-12-10"), month);
  assert.deepEqual(leadershipReportRange("custom", { from: "2026-12-10", to: "2026-12-01" }, "2026-12-10"), month);
});

test("only manager hides the four specified sections", () => {
  for (const href of ["/vehicles", "/archive-documents"]) {
    assert.equal(isManagerHiddenSection("manager", "scale", href), true);
    assert.equal(isManagerHiddenSection("top_manager", "scale", href), false);
    assert.equal(isManagerHiddenSection("admin", "scale", href), false);
    assert.equal(isManagerHiddenSection("manager", "hauling", href), false);
  }
  for (const href of ["/dasinma/podratci", "/dasinma/podratci/setirler"]) {
    assert.equal(isManagerHiddenSection("manager", "hauling", href), true);
    assert.equal(isManagerHiddenSection("top_manager", "hauling", href), false);
    assert.equal(isManagerHiddenSection("operator", "hauling", href), false);
  }
  assert.equal(isManagerHiddenSection("manager", "scale", "/records"), false);
  assert.equal(isManagerHiddenSection("manager", "scale", "/vehicles/42"), false);
  assert.equal(isManagerHiddenSection("manager", "hauling", "/dasinma/podratci/idxal"), false);
});
