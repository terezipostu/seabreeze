import { test } from "node:test";
import assert from "node:assert/strict";
import { templateIndex, matchTemplates } from "./registration-template-search";
test("a full large list remains searchable, only thirty suggestions are rendered", () => {
  const data = Array.from({length: 12006}, (_, i) => "Material " + i);
  const index = templateIndex([], data, "products");
  assert.equal(index.length, 12006);
  assert.equal(matchTemplates(index, "", "products").length, 30);
  assert.equal(matchTemplates(index, "12005", "products")[0], "Material 12005");
});
test("existing catalog wins, Azerbaijani and plate search preserve the original spelling", () => {
  assert.deepEqual(matchTemplates(templateIndex(["Çınqıl"], ["çınqıl", "Qum"], "products"), "cinqil", "products"), ["Çınqıl"]);
  assert.deepEqual(matchTemplates(templateIndex([], ["01AB123", "34ABC123"], "plates"), "01-ab", "plates"), ["01AB123"]);
});
