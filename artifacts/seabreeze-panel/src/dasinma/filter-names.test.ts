import assert from "node:assert/strict";
import { test } from "node:test";
import { followRenames } from "./filter-names";

const old = { point: { 1: "Ada", 2: "Aypara" }, project: { 1: "Busines District" }, transportType: { 1: "Torpaq" } };
const current = { point: { 1: "Yeni ada", 2: "Aypara" }, project: { 1: "Business District" }, transportType: { 1: "Dəniz qumu" } };
const selected = { point: ["Ada", "Aypara"], project: ["Busines District"], transportType: ["Torpaq"], contractor: ["Ada"] };

test("ADS renames follow the original IDs across active multi-selects and later refreshes", () => {
  assert.deepEqual(followRenames(selected, old, current), {
    point: ["Yeni ada", "Aypara"], project: ["Business District"], transportType: ["Dəniz qumu"], contractor: ["Ada"],
  });
  const next = { ...current, point: { 1: "Liman", 2: "Aypara" } };
  assert.deepEqual(followRenames(selected, old, next).point, ["Liman", "Aypara"]);
  assert.deepEqual(followRenames(selected, old, { ...current, point: { 1: "Aypara", 2: "Aypara" } }).point, ["Aypara"]);
});

test("missing IDs, ambiguous names and unlinked names stay intact", () => {
  assert.equal(followRenames(selected, undefined, current), selected);
  assert.equal(followRenames(selected, old, undefined), selected);
  assert.equal(followRenames(selected, old, { ...old, point: { 3: "Yeni ada" } }), selected);
  assert.equal(followRenames(selected, { ...old, point: { 1: "Ada", 2: "Ada" } }, old), selected);
  const manual = { point: ["Excel"], project: [], transportType: [] };
  assert.equal(followRenames(manual, old, current), manual);
});
