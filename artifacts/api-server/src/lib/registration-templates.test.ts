import { test } from "node:test";
import assert from "node:assert/strict";
import { registrationTemplateRows } from "./registration-templates";

test("import keeps original names, rejects duplicate keys and keeps categories separate", () => {
  const rows = registrationTemplateRows({ products: ["Qum", "qum", "  Yeni mal  "], projects: ["Qum"], makes: ["Volvo"], plates: ["01AB123", "01-AB-123", "34ABC123"] });
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.filter(r => r.kind === "products").map(r => r.value), ["Qum", "Yeni mal"]);
  assert.deepEqual(rows.filter(r => r.kind === "plates").map(r => r.value), ["01AB123", "34ABC123"]);
});
test("invalid plate punctuation, control chars and unknown groups cannot silently change input", () => {
  for (const data of [{ plates: ["12AB)34"] }, { makes: ["A\u0000B"] }, { other: ["x"] }, { products: [""] }]) assert.throws(() => registrationTemplateRows(data));
});
