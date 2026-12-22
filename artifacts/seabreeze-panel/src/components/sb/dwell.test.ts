import { test } from "node:test";
import { strict as assert } from "node:assert";
import { dwell } from "./dwell";
test("Dwell threshold seconds and hours over one day", () => {
  assert.match(dwell(3600).tone,/emerald/);
  assert.match(dwell(3601).tone,/amber/);
  assert.match(dwell(7200).tone,/amber/);
  assert.match(dwell(7201).tone,/red/);
  assert.equal(dwell(90001).time,"25:00:01");
});
