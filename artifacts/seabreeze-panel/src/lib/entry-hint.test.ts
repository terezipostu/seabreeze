import test from "node:test";
import assert from "node:assert/strict";
import { entryHint } from "./entry-hint";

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
