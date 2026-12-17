import { test } from "node:test";
import assert from "node:assert/strict";
import type { BotRequest } from "@workspace/api-client-react";
import { requestAutofill } from "./request-autofill";

const blank = { productName: "", quantity: "", unit: "", documentWeightKg: "" };
const units = ["m2", "m3", "kg", "pcs", "set", "l"].map(key => ({ key, label: key }));
const items = [
  { name: "Taxta", quantity: 10, unit: "ədəd", note: "Quru" },
  { name: "Taxta tir", quantity: 2.5, unit: "m³" },
];
const act = {
  id: 77, status: "approved", kind: "exit", requestType: "release_act", documentNumber: 54,
  dispatchCargoId: 12, plate: "99-AB-001", sender: { company: "Təchizat" },
  document: { organization: "Tikinti şöbəsi", responsible: "Anbardar", items },
  destination: "Skyline", purpose: "Satış",
} as BotRequest;
type Values = Parameters<typeof requestAutofill>[1];
type Options = Parameters<typeof requestAutofill>[2];
const options: Options = { units, op: "release_act", direction: "out", available: key => key !== "driverPhone" };
function fill(r = act, v: Values = { lines: [blank] }, overrides: Partial<Options> = {}) {
  const result = requestAutofill(r, v, { ...options, ...overrides });
  assert.ok(!("error" in result));
  return result;
}

test("dispatch fills the right parties, number and items and does not infer a driver or weights", () => {
  const plan = fill();
  assert.deepEqual(plan.fields, {
    plateNumber: act.plate, senderCompany: "Mərkəzi Anbar", receiverCompany: "Tikinti şöbəsi",
    project: "Skyline", documentNo: "54", note: "Satış\nTaxta — Quru",
  });
  assert.deepEqual(plan.rows?.map(l => [l.productName, l.quantity, l.unit, l.documentWeightKg]),
    [["Taxta", "10", "pcs", ""], ["Taxta tir", "2,5", "m3", ""]]);
  const again = fill(act, { ...plan.fields, lines: plan.rows! });
  assert.deepEqual(again.fields, {});
  assert.equal(again.rows, undefined);
  assert.equal(fill({ ...act, dispatchCargoId: undefined }).fields.senderCompany, "Təchizat");
});

test("manual fields, edited products and pre-existing lines are retained on repeated fill", () => {
  const lines = [{ ...blank, productName: "Taxta tir", quantity: "18" }, { ...blank, productName: "Armatur" }];
  const manual = { note: "Yoxlanıldı", driverName: "Sürücü", receiverCompany: "Əvvəlki", project: "Layihə" };
  const plan = fill(act, { ...manual, plateNumber: "99 AB 001", lines });
  assert.deepEqual(plan.fields, { senderCompany: "Mərkəzi Anbar", documentNo: "54" });
  assert.deepEqual(plan.rows?.map(l => l.productName), ["Taxta tir", "Armatur", "Taxta"]);
  assert.equal(plan.rows![0]!.quantity, "18");
  assert.equal(lines[0]!.unit, "");
  plan.rows![2]!.productName = "Yeni ad";
  plan.rows![0]!.quantity = "";
  const again = fill(act, { ...plan.fields, ...manual, lines: plan.rows! });
  assert.equal(again.rows?.length, 3);
  assert.equal(again.rows![2]!.productName, "Yeni ad");
  assert.equal(again.rows![0]!.quantity, "2,5");
});

test("identical product names stay separate, including when refilling after an edit", () => {
  const doc = { ...act.document!, items: [
    { ...items[0], unit: "шт.", name: "Lövhə", quantity: 12 },
    { ...items[0], unit: "м²", name: "Lövhə", quantity: 3 },
  ] } as BotRequest["document"];
  const r = { ...act, document: doc };
  const first = fill(r);
  assert.deepEqual(first.rows?.map(l => [l.quantity, l.unit]), [["12", "pcs"], ["3", "m2"]]);
  first.rows![0]!.quantity = "16";
  first.rows![1]!.unit = "";
  const second = fill(r, { lines: first.rows! });
  assert.deepEqual(second.rows?.map(l => [l.quantity, l.unit]), [["16", "pcs"], ["3", "m2"]]);
});

test("entry declaration uses actual driver and serial, and skips hidden fields", () => {
  const r = { ...act, requestType: "declaration", kind: "entry", dispatchCargoId: undefined, purpose: null,
    document: { organization: "Montaj", area: "Anbar", driverName: "Sürücü", driverPhone: "123",
      items: [{ name: "Açar", unit: "dəst", quantity: 2, serial: "DR-11" }] },
  } as BotRequest;
  const plan = fill(r, undefined, { op: "entry_decl", direction: "in" });
  assert.deepEqual(plan.fields, {
    senderCompany: "Montaj", project: "Anbar", documentNo: "54", plateNumber: act.plate,
    driverName: "Sürücü", note: "Açar — Seriya № DR-11",
  });
  assert.equal(plan.rows![0]!.unit, "set");
});

test("ordinary requests do not invent a quantity or turn a warehouse into a project", () => {
  const r = { ...act, requestType: "regular", kind: "entry", dispatchCargoId: undefined,
    document: null, project: "Şirkət", material: "Armatur", destination: "Mərkəzi Anbar" } as BotRequest;
  const plan = fill(r, undefined, { op: "invoice", direction: "in" });
  assert.equal(plan.fields.project, undefined);
  assert.equal(plan.fields.documentNo, undefined);
  assert.equal(plan.fields.senderCompany, "Şirkət");
  assert.equal(plan.fields.receiverCompany, "Mərkəzi Anbar");
  assert.deepEqual(plan.rows?.map(l => [l.productName, l.quantity, l.unit]), [["Armatur", "", ""]]);
});

test("unsupported or conflicting units require review and are never converted", () => {
  const plan = fill(act, { lines: [{ ...blank, productName: "Taxta", unit: "l" }] }, { units: units.filter(u => u.key !== "m3") });
  assert.deepEqual(plan.checkUnits, ["Taxta", "Taxta tir"]);
  assert.deepEqual(plan.rows?.map(l => [l.quantity, l.unit]), [["", "l"], ["", ""]]);
});

test("hidden receipt amounts, absent document numbers and oversized notes are skipped", () => {
  const plan = fill({ ...act, purpose: "a".repeat(1001) }, undefined, {
    op: "scale_receipt", available: key => !["quantity", "unit"].includes(key),
  });
  assert.equal(plan.fields.note, undefined);
  assert.equal(plan.longNote, true);
  assert.equal(plan.fields.documentNo, undefined);
  assert.deepEqual(plan.rows?.map(l => [l.quantity, l.unit]), [["", ""], ["", ""]]);
});

test("wrong vehicle, direction or unsupported operation blocks the whole fill", () => {
  const values = { lines: [blank] };
  assert.deepEqual(requestAutofill(act, { ...values, plateNumber: "99-AB-002" }, options), { error: "reqFill.vehicle" });
  assert.deepEqual(requestAutofill(act, values, { ...options, direction: "in" }), { error: "reqFill.direction" });
  assert.deepEqual(requestAutofill(act, values, { ...options, op: "machinery" }), { error: "reqFill.operation" });
});
