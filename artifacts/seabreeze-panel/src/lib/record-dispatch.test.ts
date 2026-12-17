import { test } from "node:test";
import assert from "node:assert/strict";
import { dispatchProblem, registrationLink, type Dispatch } from "./record-dispatch";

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

const approved = { id: 53, status: "approved", approvalStage: "final", requestType: "regular" } as const;

test("the registration link targets the selected request or exact dispatch, using an allowed form", () => {
  assert.equal(registrationLink(approved, true, false), "/records/new?type=invoice&request=53");
  assert.equal(registrationLink({ ...approved, requestType: "declaration" }, true, true), "/records/new?type=entry_decl&request=53");
  for (const requestType of ["release_act", "leadership_act"] as const) {
    const r = { ...approved, requestType };
    assert.equal(registrationLink(r, true, false), "/records/new?type=release_act&request=53");
    assert.equal(registrationLink({ ...r, dispatchCargoId: 9 }, true, true), "/records/new?type=release_act&dispatch=9");
    assert.equal(registrationLink({ ...r, dispatchCargoId: 9 }, false, true), "/records/new?type=scale&dispatch=9");
  }
  assert.equal(registrationLink(approved, false, true), "/records/new?type=scale&request=53");
});

test("the create action stays hidden without permission, before final approval or for a closed act", () => {
  assert.equal(registrationLink(approved, false, false), null);
  assert.equal(registrationLink({ ...approved, approvalStage: "preliminary" }, true, true), null);
  for (const status of ["pending", "cancelled"] as const) {
    assert.equal(registrationLink({ ...approved, status }, true, true), null);
  }
  assert.equal(registrationLink({ ...approved, requestType: "leadership_act", registrationBlocked: true }, true, true), null);
});
