import { test } from "node:test";
import assert from "node:assert/strict";
import { projects, summarize, NO_FILTERS, matches, searchChoices } from "./construction";

const rows = [
  { project: 63, operation: "invoice", entries: 5, exits: 3, onSite: 0, scaleKg: 0, documentKg: 8000,
    materials: [{ name: "Beton", scaleKg: 0, documentKg: 5000 }, { name: "Qum", scaleKg: 0, documentKg: 3000 }] },
  { project: 33, operation: "scale", entries: 0, exits: 1, onSite: 0, scaleKg: 0, documentKg: 0,
    materials: [{ name: "Beton", scaleKg: 0, documentKg: 0 }] },
];

test("construction catalogue includes inactive projects with stable numbers", () => {
  const empty = summarize([], NO_FILTERS);
  assert.equal(empty.items.length, 72);
  assert.equal(new Set(projects.map(p => p.name)).size, 72);
  assert.equal(empty.active.length, 0);
  assert.equal(projects[32]?.name, "CaspiMayr");
  assert.equal(projects[62]?.name, "Business District");
  assert.ok(matches("Business District", "business dis"));
  assert.ok(matches("Ağdam", "agdam"));
  assert.equal(searchChoices(projects, "33", p => p.name)[0]?.name, "CaspiMayr");
});

test("the same filters control totals, rankings and material counts without duplicating mixed trips", () => {
  const all = summarize(rows, NO_FILTERS);
  assert.equal(all.total.exits, 4);
  assert.equal(all.active.length, 2);
  assert.equal(all.total.entries, 5);
  const scope = { operations: ["invoice"], projects: ["63", "33"], materials: ["Beton", "Qum"] };
  const both = summarize(rows, scope);
  assert.equal(both.items.length, 2);
  assert.equal(both.active.length, 1);
  assert.equal(both.total.documentKg, 8000);
  assert.equal(both.total.entries, 5);
  assert.equal(both.total.exits, 3);
  const only = summarize(rows, { ...scope, materials: ["Qum"] });
  assert.equal(only.total.documentKg, 3000);
  assert.equal(only.items[1]?.documentKg, 3000);
  assert.equal(only.materials.length, 1);
  assert.equal(summarize(rows, { ...scope, projects: ["33"] }).total.entries, 0);
});
