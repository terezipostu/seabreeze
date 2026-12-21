import { test } from "node:test";
import assert from "node:assert/strict";
import type { Role } from "@workspace/db";
import { ROLE_PERMISSIONS, hasPermission } from "./permissions";

test("fleet and catalogues are reserved for the two administrator profiles in all departments", () => {
  for (const role of Object.keys(ROLE_PERMISSIONS) as Role[]) {
    const allowed = role === "admin" || role === "super_admin";
    for (const grant of ["catalogs.view", "vehicles.view"] as const)
      assert.equal(hasPermission(role, grant), allowed, role + " " + grant);
    if (!allowed)
      for (const grant of ["catalogs.manage", "catalogs.delete", "catalogs.add", "vehicles.manage"] as const)
        assert.equal(hasPermission(role, grant), false, role + " " + grant);
  }
  for (const role of ["op_1c", "op_excel"] as const) {
    assert.equal(hasPermission(role, "vehicles.lookup"), true);
    assert.equal(hasPermission(role, "catalogs.lookup"), true);
  }
});
