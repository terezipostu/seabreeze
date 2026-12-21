import { test } from "node:test";
import assert from "node:assert/strict";
import { automaticCargoDirection, isCentralWarehouseCompany } from "./cargo-registration";

test("recognises exact central warehouse name with case, keyboard and whitespace variants", () => {
  for (const name of ["Mərkəzi Anbar", "MƏRKƏZİ ANBAR", "Merkezi anbar", "  Mərkəzi   Anbar  ", "MERKEZI ANBAR"]) assert.equal(isCentralWarehouseCompany(name), true);
  for (const name of ["", "Other company", "Başqa Mərkəzi Anbar", "Mərkəzi Anbar 2", null, undefined]) assert.equal(isCentralWarehouseCompany(name), false);
});
test("receiver direction and sender dispatch determine warehouse movement", () => {
  const receiverCompanyName = "Mərkəzi Anbar";
  assert.equal(automaticCargoDirection({ receiverCompanyName, direction: "in" }), "incoming");
  assert.equal(automaticCargoDirection({ receiverCompanyName, direction: "out" }), "outgoing");
  assert.equal(automaticCargoDirection({ receiverCompanyName, direction: "internal" }), "incoming");
  assert.equal(automaticCargoDirection({ senderCompanyName: "Merkezi anbar", receiverCompanyName: "Example MMC", direction: "internal" }), "outgoing");
  assert.equal(automaticCargoDirection({ senderCompanyName: "Mərkəzi Anbar", direction: "out" }), "outgoing");
  assert.equal(automaticCargoDirection({ receiverCompanyName: "Other MMC", direction: "in" }), null);
  assert.equal(automaticCargoDirection({ direction: "out" }), null);
});

test("project-only routes are exact; sender/receiver rules take precedence for mixed fields", () => {
  for (const projectName of ["Mərkəzi Anbar", "MERKEZI ANBAR", "MƏRKƏZİ\u00a0Anbar", "MERKEZIANBAR", "  Merkezi\tAnbar "]) {
    assert.equal(automaticCargoDirection({ projectName, direction: "in" }), "incoming");
    assert.equal(automaticCargoDirection({ projectName, direction: "out" }), "outgoing");
    assert.equal(automaticCargoDirection({ projectName, direction: "internal" }), "incoming");
    assert.equal(automaticCargoDirection({ projectName, senderCompanyName: "Merkezi Anbar", direction: "in" }), "outgoing");
    assert.equal(automaticCargoDirection({ projectName, receiverCompanyName: "Merkezi Anbar", direction: "out" }), "outgoing");
  }
  for (const unrelated of ["anbar", "Mərkəzi Anbar 2", "Mərkəzi anbarı", "Başqa şirkət\nMərkəzi Anbar", "Mərkəzi Anbara"]) {
    assert.equal(automaticCargoDirection({ projectName: unrelated, receiverCompanyName: unrelated, senderCompanyName: unrelated }), null);
  }
});
