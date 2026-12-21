import assert from "node:assert/strict";
import test from "node:test";
import { scaleProjectIndex, templateIndex } from "./registration-template-search";
import { advise, checkedSuggestion, liveCorrection } from "./writing";

const projects = scaleProjectIndex([], []);

test("complete project words in a different order give a local choice, never a silent edit", () => {
  for (const [raw, expected] of [
    ["Hotel Riksos", "Rixos Hotel"], ["HOTEL RIXOS", "Rixos Hotel"],
    ["Otel Riksos", "Rixos Hotel"], ["Villas Riksos", "Rixos Villas"],
    ["Rezdens Mayami", "Miami Residence"], ["Mol Venesian Harbor", "Venetian Harbour Mall"],
  ] as const) {
    assert.deepEqual(advise("project", raw, projects), { value: raw, suggestions: [expected] }, raw);
    assert.equal(liveCorrection("project", raw, raw.length, projects), undefined, raw);
    assert.deepEqual(advise("project", raw, projects, raw), { value: raw, suggestions: [] });
  }
  const custom = templateIndex(["Green Moon Garden", "Garden Moon Green"], [], "projects");
  assert.deepEqual(advise("project", "Moon Green Garden", custom).suggestions.sort(),
    ["Garden Moon Green", "Green Moon Garden"]);
  const exact = scaleProjectIndex([], ["Hotel Riksos"]);
  assert.deepEqual(advise("project", "Hotel Riksos", exact), { value: "Hotel Riksos", suggestions: [] });
});

test("project reordering does not discard qualifiers, repeat words, or reinterpret identifiers", () => {
  for (const raw of ["Hotel Riksos 2", "Hotel Riksos MMC", "Hotel Hotel Riksos", "Hotel Riskos", "Hotel Riksos/1"]) {
    assert.ok(!advise("project", raw, projects).suggestions.includes("Rixos Hotel"), raw);
  }
  assert.deepEqual(advise("project", "Residence Park 4", projects).suggestions, []);
  assert.deepEqual(advise("person", "Hotel Riksos", projects).suggestions, []);
});

test("a model's answer is applied only when a single known full name independently agrees", () => {
  const hotel = ["Rixos Hotel"];
  assert.equal(checkedSuggestion("project", "Riksos Hotl", hotel, projects), "Rixos Hotel");
  assert.equal(checkedSuggestion("project", "Riksos Hottel", hotel, projects), "Rixos Hotel");
  assert.equal(checkedSuggestion("project", "Riksos Vilas", ["Rixos Villas"], projects), "Rixos Villas");
  for (const raw of ["Riksos Hotel 2", "Riksos", "Hotel Riksos", "Riksos Motel", "River Hotel", "Riksos Hotl MMC"]) {
    assert.equal(checkedSuggestion("project", raw, hotel, projects), undefined, raw);
  }
  assert.equal(checkedSuggestion("project", "Riksos Hotl", ["Rixos Hotel", "Rixos Villas"], projects), undefined);
  assert.equal(checkedSuggestion("project", "Riksos Hotl", hotel, scaleProjectIndex([], ["Riksos Hotl"])), undefined);
  assert.equal(checkedSuggestion("project", "Riksos Hotl", hotel, scaleProjectIndex([], ["Rixos Hotli"])), undefined);
  assert.equal(checkedSuggestion("project", "Palm Reach", ["Palm Beach"], projects), undefined);
  assert.equal(checkedSuggestion("company", "Baku Steeel", ["Baku Steel"]), undefined);
  assert.equal(checkedSuggestion("project", "Neww Twer", ["Neww Tower"], projects), undefined);
  assert.equal(checkedSuggestion("material", "Beton blkk", ["Beton blok"]), undefined);
});

test("spoken vehicle makes use an approved label without a provider call", () => {
  for (const [typed, name] of [
    ["Hunday", "Hyundai"], ["Şaxman", "Shacman"], ["Şaqman", "Shacman"],
    ["Mitsubisi Fuso", "Mitsubishi Fuso"], ["Katerpilar", "Caterpillar"], ["Libher", "Liebherr"],
  ] as const) assert.equal(advise("make", typed).value, name, typed);
  assert.equal(advise("make", "Şaxman", templateIndex(["Şaxman"], [], "makes")).value, "Şaxman");
});

test("a spoken project and a missing or transposed letter in its descriptor resolve together", () => {
  for (const [raw, expected] of [
    ["Mayami Rezdens", "Miami Residence"],
    ["MAYAMİ   REZDENS", "Miami Residence"],
    ["mayamirezdens", "Miami Residence"],
    ["mayami residnce", "Miami Residence"],
    ["miyami rezidnes", "Miami Residence"],
    ["qarden rezdens", "Garden Residence"],
    ["vayt rezidnes", "White Residence"],
    ["praym rezdens2", "Prime Residence 2"],
    ["parkrezdens4", "Park Residence 4"],
    ["skay layn", "Skyline"],
    ["venesian harbor mol", "Venetian Harbour Mall"],
    ["halfmun rezdensial apartaments", "Halfmoon Residential Apartments"],
  ] as const) {
    assert.deepEqual(advise("project", raw, projects), { value: expected, suggestions: [] }, raw);
    assert.deepEqual(liveCorrection("project", raw, raw.length, projects),
      { value: expected, caret: expected.length }, raw);
    assert.equal(advise("project", expected, projects).value, expected);
  }
});

test("never invent a site, qualifier, code or building number from an approximate pronunciation", () => {
  for (const raw of [
    "Mayami", "Mayami Gardens", "Mayami Rezdens 2", "Mayami Rezdens MMC", "Mayami Rezdens (İnvest)",
    "Mayami Rezdenz", "Mayami Rezdens/5", "Palm Reach", "Praym Rezdens 3", "Park Rezdens 45",
    "parkrezdens6", "77JS433", "A-123", "Riksos", "Vayt Rose", "Skyline 2",
  ]) {
    assert.equal(advise("project", raw, projects).value, raw, raw);
    assert.equal(liveCorrection("project", raw, raw.length, projects), undefined, raw);
  }
  const partial = advise("project", "park rezdens", projects);
  assert.equal(partial.value, "park rezdens");
  assert.deepEqual(partial.suggestions.sort(), ["Park Residence 3", "Park Residence 4", "Park Residence 5"]);
});

test("exact catalogue labels and an explicit undo take priority, conflicting pronunciations need a choice", () => {
  const custom = templateIndex(["Mayami Rezdens"], [], "projects");
  assert.equal(advise("project", "mayami rezdens", custom).value, "Mayami Rezdens");
  const ambiguous = templateIndex(["Mayami Rezidens"], [], "projects");
  const raw = "Mayami Rezdens";
  const choice = advise("project", raw, ambiguous);
  assert.equal(choice.value, raw);
  assert.deepEqual(choice.suggestions.sort(), ["Mayami Rezidens", "Miami Residence"]);
  assert.equal(liveCorrection("project", raw, raw.length, projects, raw), undefined);
  assert.equal(advise("project", raw, projects, raw).value, raw);
});
