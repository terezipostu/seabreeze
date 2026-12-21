import test from "node:test";
import assert from "node:assert/strict";
import { matchesOriginalRegister } from "./register-check";

test("audit compares all totals to the verified workbook, including missing or misrouted cargo", () => {
  const counts = {
    source: 102206, uniqueRows: 102206, linked: 102206, skyline: 288,
    unassigned: 1241, unassignedBlank: 1027, unassignedOther: 214,
    cancelled: 0, undated: 0, firstDate: "01.01.2026", lastDate: "19.12.2026",
    warehouseExpected: 3587, warehouseLinked: 3587, warehouseMissing: 0, warehouseWrong: 0, warehouseOther: 0,
  };
  assert.equal(matchesOriginalRegister(102206, counts), true);
  for (const key of Object.keys(counts)) {
    assert.equal(matchesOriginalRegister(102206, { ...counts, [key]: null }), false, key);
  }
  assert.equal(matchesOriginalRegister(102205, counts), false);
  assert.equal(matchesOriginalRegister(102206, { ...counts, warehouseExpected: 3500, warehouseLinked: 3500 }), false);
});
