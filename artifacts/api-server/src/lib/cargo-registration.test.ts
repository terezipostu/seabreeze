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
