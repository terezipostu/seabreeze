import { test } from "node:test";
import assert from "node:assert/strict";
import { dispatchProblem, type Dispatch } from "./record-dispatch";

const act: Dispatch = { cargoId: 8, requestNumber: 41, plateNumber: "10-AB-278", documentNumber: 3, products: ["Taxta"] };
const other = { ...act, cargoId: 9, requestNumber: 42 };
const lookup = { rows: [act], loading: false, error: false };
const plate = "10AB278";

test("matched truck needs an explicit act choice, even if there is only one option", () => {
  assert.equal(dispatchProblem(null, plate, lookup, true), "wh.dispatch.pick");
  assert.equal(dispatchProblem({ skipPlate: plate }, plate, lookup, true), null);
  assert.equal(dispatchProblem({ skipPlate: "99YA123" }, plate, lookup, true), "wh.dispatch.pick");
  assert.equal(dispatchProblem(null, plate, { ...lookup, rows: [] }, true), null);
  assert.equal(dispatchProblem(null, plate, { ...lookup, loading: true }, true), "pick.searching");
});

test("same document number and plate cannot replace the selected cargo", () => {
  assert.equal(dispatchProblem({ act }, plate, lookup, true), null);
  assert.equal(dispatchProblem({ act }, plate, { ...lookup, rows: [other] }, true), "wh.dispatch.closed");
  assert.equal(dispatchProblem({ act }, plate, { ...lookup, rows: [] }, true), "wh.dispatch.closed");
  assert.equal(dispatchProblem({ act }, "99YA123", lookup, true), "wh.dispatch.wrongPlate");
});

test("an offline weighing keeps its existing selection and still checks the plate", () => {
  const offline = { loading: false, error: false };
  assert.equal(dispatchProblem(null, plate, offline, false), null);
  assert.equal(dispatchProblem({ act }, plate, offline, false), null);
  assert.equal(dispatchProblem({ act }, "99YA123", offline, false), "wh.dispatch.wrongPlate");
});
