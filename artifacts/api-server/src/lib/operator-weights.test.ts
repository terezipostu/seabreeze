import assert from "node:assert/strict";
import { test } from "node:test";
import { operatorExitReading } from "@workspace/scale";
import { FIELD_RULES, operatorRegistrationRules } from "./meta";

test("scale operator starts inbound with gross and outbound with tare", () => {
  const inbound = operatorRegistrationRules("scale", "op_1c", "in");
  const outbound = operatorRegistrationRules("scale", "op_1c", "out");
  assert.deepEqual([inbound.grossKg, inbound.tareKg], ["required", "absent"]);
  assert.deepEqual([outbound.grossKg, outbound.tareKg], ["absent", "required"]);
  for (const rules of [inbound, outbound]) {
    assert.equal(rules.entryAt, "required");
    assert.equal(rules.unit, "auto");
  }
  const internal = operatorRegistrationRules("scale", "op_1c", "internal");
  assert.deepEqual([internal.grossKg, internal.tareKg], ["optional", "optional"]);
  assert.deepEqual(operatorRegistrationRules("scale", "admin", "in"), FIELD_RULES.scale);
  assert.deepEqual([FIELD_RULES.scale.grossKg, FIELD_RULES.scale.tareKg], ["optional", "optional"]);
  assert.equal(operatorRegistrationRules("invoice", "op_excel", "in").quantity, "optional");
});

test("the second weighing fills the missing weight, even for a trip started under the old rules", () => {
  for (const direction of ["in", "out"] as const) {
    assert.equal(operatorExitReading("op_1c", { direction, grossKg: 27000, tareKg: null }), "tare");
    assert.equal(operatorExitReading("op_1c", { direction, grossKg: null, tareKg: 9000 }), "gross");
    assert.equal(operatorExitReading("op_1c", { direction, grossKg: 27000, tareKg: 9000 }), null);
    assert.equal(operatorExitReading("admin", { direction, grossKg: 27000, tareKg: null }), null);
  }
  assert.equal(operatorExitReading("op_1c", { direction: "internal", grossKg: 27000, tareKg: null }), null);
});
