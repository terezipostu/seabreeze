import { test } from "node:test";
import assert from "node:assert/strict";
import { templateIndex, matchTemplates, scaleProjectIndex, scaleProjectMatches } from "./registration-template-search";

test("scale choices include new sites and contractors, collapse duplicates and preserve the Miami qualifier", () => {
  const index = scaleProjectIndex([
    { name: "Miami Residence", isActive: true }, { name: "Villa 204", isActive: true },
    { name: "Skyline", isActive: false }, { name: "Casino", isActive: true },
  ], ["Caspian Mayer", "Kazino"]);
  assert.deepEqual(scaleProjectMatches(index, "Miami"), ["Miami Residence", "Miami Residence (SeaBreeze Construction)"]);
  assert.deepEqual(scaleProjectMatches(index, "Casino"), ["Royale Casino"]);
  assert.deepEqual(scaleProjectMatches(index, "Kazino"), ["Royale Casino"]);
  assert.deepEqual(scaleProjectMatches(index, "Caspi"), ["CaspiMayr"]);
  assert.deepEqual(scaleProjectMatches(index, "Villa 204"), ["Villa 204"]);
  assert.deepEqual(scaleProjectMatches(index, "Rixos"), ["Rixos Villas", "Rixos Hotel"]);
  assert.deepEqual(scaleProjectMatches(index, "Skyline"), []);
});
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

test("receiving company suggestions merge active catalog names and search the separate receiver list", () => {
  const receivers = templateIndex(["Existing MMC"], ["existing mmc", "Qəbul MMC", "Other MMC"], "receivers");
  assert.equal(receivers.length, 3);
  assert.deepEqual(matchTemplates(receivers, "qebul", "receivers"), ["Qəbul MMC"]);
  assert.deepEqual(matchTemplates(receivers, "existing", "receivers"), ["Existing MMC"]);
  assert.deepEqual(matchTemplates(receivers, "Sender only", "receivers"), []);
});
