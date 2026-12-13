import test from "node:test";
import assert from "node:assert/strict";
import { scaleDetailsBelowFold } from "./scale-layout";

test("defer the lower management grid only on shorter screens with the trend and records", () => {
  assert.equal(scaleDetailsBelowFold(1366, 800, 7, 6), true);
  assert.equal(scaleDetailsBelowFold(390, 844, 7, 6), true);
  assert.equal(scaleDetailsBelowFold(1024, 920, 7, 6), true);
  assert.equal(scaleDetailsBelowFold(1280, 920, 7, 6), false);
  assert.equal(scaleDetailsBelowFold(1920, 1080, 7, 6), false);
  assert.equal(scaleDetailsBelowFold(390, 800, 0, 6), false);
  assert.equal(scaleDetailsBelowFold(390, 800, 7, 0), false);
});
