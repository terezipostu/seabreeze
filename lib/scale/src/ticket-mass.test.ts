import test from "node:test";
import assert from "node:assert/strict";
import { lineKg, ticketMass } from "./ticket-mass";

test("quantities become kilograms only for explicit mass units; a document total always wins", () => {
  const invoice = { operationType: "invoice", weightSource: "none" };
  const lines = [{ unit: "ton", quantity: 8.5 }, { unit: "kg", quantity: 10500 }, { unit: "m3", quantity: 16 }];
  assert.equal(ticketMass(invoice, lines).kg, 19000);
  assert.equal(ticketMass({ ...invoice, documentWeightKg: 10500 }, lines).kg, 10500);
  assert.equal(ticketMass({ ...invoice, documentWeightKg: 0 }, lines).kg, 0);
  assert.equal(ticketMass({ ...invoice, origin: "historical_excel" }, lines).kg, null);
  for (const quantity of [undefined, null, -1, NaN, Infinity]) assert.equal(lineKg({ quantity, unit: "ton" }), null);
  for (const unit of ["m3", "m", "pcs", null, undefined]) assert.equal(lineKg({ quantity: 5, unit }), null);
  assert.equal(lineKg({ quantity: 1, unit: "ton", documentWeightKg: 850 }), 850);
});

test("a pending weighing has no inferred net and a completed weighing has only one net", () => {
  const t = { operationType: "scale", grossKg: 20000, documentWeightKg: 111 };
  const lines = [{ quantity: 5000, unit: "kg" }];
  assert.equal(ticketMass(t, lines).kg, null);
  assert.equal(ticketMass({ ...t, tareKg: 22000 }, lines).kg, null);
  assert.deepEqual(ticketMass({ ...t, tareKg: 9500 }, lines), { netKg: 10500, kg: 10500, documentKg: null });
});
