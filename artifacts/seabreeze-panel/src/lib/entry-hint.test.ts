import test from "node:test";
import assert from "node:assert/strict";
import { entryHint, overviewHint } from "./entry-hint";

test("only the chooser or the matching summary asks for an entry read", () => {
  assert.equal(entryHint(null, "/"), "picker");
  assert.equal(entryHint("scale", "/"), "scale");
  assert.equal(entryHint("hauling", "/dasinma/"), "hauling");
  assert.equal(entryHint("warehouse", "/anbar"), "warehouse");
  assert.equal(entryHint("hauling", "/dasinma/cekler"), undefined);
  assert.equal(entryHint("scale", "/records"), undefined);
  assert.equal(entryHint("warehouse", "/"), undefined);
  assert.equal(entryHint("transport", "/neqliyyat"), undefined);
});

test("an early view is limited to the chooser and exact department homes", () => {
  assert.equal(overviewHint(null, "/"), "picker");
  assert.equal(overviewHint(null, "/records"), undefined);
  assert.equal(overviewHint("transport", "/neqliyyat/"), "transport");
  assert.equal(overviewHint("transport", "/neqliyyat/texnika"), undefined);
  assert.equal(overviewHint("scale", "/"), "scale");
  assert.equal(overviewHint("hauling", "/dasinma"), "hauling");
  assert.equal(overviewHint("warehouse", "/anbar"), "warehouse");
  assert.equal(overviewHint("warehouse", "/dasinma"), undefined);
});
