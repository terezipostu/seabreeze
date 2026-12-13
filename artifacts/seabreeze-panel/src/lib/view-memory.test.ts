import assert from "node:assert/strict";
import test from "node:test";
import { listAddress } from "./view-memory";

test("only read-only department screens and filters can be resumed", () => {
  assert.equal(listAddress("scale", "/records", "?q=90&page=4"), "/records?q=90&page=4");
  assert.equal(listAddress("scale", "/records/new", ""), undefined);
  assert.equal(listAddress("scale", "/records/11/receipt", ""), undefined);
  assert.equal(listAddress("hauling", "/dasinma/cekler", ""), "/dasinma/cekler");
  assert.equal(listAddress("transport", "/neqliyyat/texnika", ""), "/neqliyyat/texnika");
  assert.equal(listAddress("warehouse", "/anbar/muracietler", "?cargo=1&token=test"), "/anbar/muracietler");
  assert.equal(listAddress("warehouse", "/anbar/idxal", ""), undefined);
  assert.equal(listAddress("warehouse", "/records", ""), undefined);
});
