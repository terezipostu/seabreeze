import { test } from "node:test";
import assert from "node:assert/strict";
import { lastSevenDays } from "./dashboard-period";
import { isLeadershipRole } from "../lib/leadership";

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
