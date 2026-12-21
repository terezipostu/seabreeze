import { test } from "node:test";
import assert from "node:assert/strict";
import { projects, summarize, NO_FILTERS, matches, searchChoices, toggleMaterial } from "./construction";

const rows = [
  { project: 63, operation: "invoice", records: 5, entries: 5, exits: 3, onSite: 0, scaleKg: 0, documentKg: 8000,
    materials: [{ name: "Beton", scaleKg: 0, documentKg: 5000 }, { name: "Qum", scaleKg: 0, documentKg: 3000 }] },
  { project: 33, operation: "scale", records: 1, entries: 0, exits: 1, onSite: 0, scaleKg: 0, documentKg: 0,
    materials: [{ name: "Beton", scaleKg: 0, documentKg: 0 }] },
];

test("construction catalogue includes inactive projects with stable numbers", () => {
  const empty = summarize([], NO_FILTERS);
  assert.equal(empty.items.length, 72);
  assert.equal(new Set(projects.map(p => p.name)).size, 72);
  assert.equal(empty.active.length, 0);
  assert.equal(projects[32]?.name, "Caspian Mayr");
  assert.equal(projects[62]?.name, "Business District");
  assert.ok(matches("Business District", "business dis"));
  assert.ok(matches("Ağdam", "agdam"));
  assert.equal(searchChoices(projects, "33", p => p.name)[0]?.name, "Caspian Mayr");
  assert.deepEqual(searchChoices(projects, "CaspiMayr", p => p.name), [projects[32]]);
  assert.deepEqual(searchChoices(projects, "sky  LİNE", p => p.name), [projects[14]]);
  assert.deepEqual(searchChoices(projects, "Sky Park", p => p.name), [projects[15]]);
  assert.deepEqual(searchChoices(projects, "Halfmoon Casino", p => p.name), [projects[6]]);
});

test("the same filters control totals, rankings and material counts without duplicating mixed trips", () => {
  const all = summarize(rows, NO_FILTERS);
  assert.equal(all.total.records, 6);
  assert.equal(all.total.exits, 4);
  assert.equal(all.active.length, 2);
  assert.equal(all.total.entries, 5);
  const scope = { operations: ["invoice"], projects: ["63", "33"], materials: ["Beton", "Qum"] };
  const both = summarize(rows, scope);
  assert.equal(both.items.length, 2);
  assert.equal(both.active.length, 1);
  assert.equal(both.total.records, 5);
  assert.equal(both.total.documentKg, 8000);
  assert.equal(both.total.entries, 5);
  assert.equal(both.total.exits, 3);
  const only = summarize(rows, { ...scope, materials: ["Qum"] });
  assert.equal(only.total.records, 5);
  assert.equal(only.total.documentKg, 3000);
  assert.equal(only.items[1]?.documentKg, 3000);
  assert.equal(only.materials.length, 1);
  assert.equal(summarize(rows, { ...scope, projects: ["33"] }).total.entries, 0);
});

test("material cards retain their order, shares and counts while the project figures are filtered", () => {
  const scope = { ...NO_FILTERS, projects: ["63"], operations: ["invoice"] };
  const all = summarize(rows, scope);
  const sand = summarize(rows, { ...scope, materials: ["Qum"] });
  assert.equal(sand.total.documentKg, 3000);
  assert.deepEqual(sand.breakdown, all.breakdown);
  assert.equal(sand.breakdown.total.documentKg, 8000);
  assert.deepEqual(sand.breakdown.items.map(m => [m.name, m.documentKg, m.exits]), [
    ["Beton", 5000, 3], ["Qum", 3000, 3],
  ]);
  assert.deepEqual(summarize(rows, { ...scope, materials: ["Kərpic"] }).breakdown, all.breakdown);
  assert.equal(summarize(rows, { ...scope, operations: ["scale"] }).breakdown.items.length, 0);
});

test("toggling a material again clears just that selection and restores mixed ticket totals", () => {
  const mixed = [{ ...rows[0]!, documentKg: 9000 }];
  const sand = toggleMaterial([], "Qum");
  const both = toggleMaterial(sand, "Beton");
  assert.deepEqual(sand, ["Qum"]);
  assert.deepEqual(toggleMaterial(both, "Qum"), ["Beton"]);
  const restored = toggleMaterial(sand, "Qum");
  assert.deepEqual(restored, []);
  assert.deepEqual(toggleMaterial([""], ""), []);
  for (const materials of [both, restored]) {
    const result = summarize(mixed, { ...NO_FILTERS, materials });
    assert.equal(result.total.entries, 5);
    assert.equal(result.total.documentKg, 9000);
  }
});

test("Armatur shows both document origins by default, with no duplication after filtering", async () => {
  const { weightOf } = await import("./construction");
  const tickets = [10500, 8500].map(documentKg => ({
    project: 2, operation: "invoice", records: 1, entries: 1, documents: 1, exits: 0, onSite: 0, scaleKg: 0, documentKg,
    materials: [{ name: "Armatur", scaleKg: 0, documentKg }],
  }));
  for (const filters of [NO_FILTERS, { projects: ["2"], materials: ["Armatur"], operations: ["invoice"] }]) {
    const view = summarize(tickets, filters);
    for (const r of [view.total, view.active[0]!, view.materials[0]!]) {
      assert.equal(r.entries, 2);
      assert.equal(r.documents, 2);
      assert.equal(weightOf(r, "total"), 19000);
      assert.equal(weightOf(r, "scaleKg"), 0);
      assert.equal(weightOf(r, "documentKg"), 19000);
    }
  }
});

test("Skyline retains quantity-only tickets, separate units and decimals without adding tons or trips", () => {
  const ticket = { project: 15, operation: "invoice", records: 1, entries: 1, exits: 0, documents: 1, onSite: 0, scaleKg: 0, documentKg: 0 };
  const line = { name: "Şnek", scaleKg: 0, documentKg: 0 };
  const data = [
    { ...ticket, materials: [{ ...line, quantities: { m: 10 } }] },
    { ...ticket, materials: [
      { ...line, quantities: { pcs: 10, m: 1.25 } },
      { ...line, name: "Beton", documentKg: 500, quantities: { m3: 2.5 } },
    ], documentKg: 500 },
  ];
  const single = summarize(data.slice(0, 1), NO_FILTERS);
  assert.equal(single.active[0]?.name, "Skyline");
  assert.deepEqual(single.active[0]?.quantities, { m: 10 });
  assert.equal(single.total.documentKg, 0);
  const all = summarize(data, NO_FILTERS);
  assert.deepEqual(all.active[0]?.quantities, { m: 11.25, pcs: 10, m3: 2.5 });
  assert.equal(all.total.documentKg, 500);
  assert.equal(all.total.entries, 2);
  assert.equal(all.total.documents, 2);
  const only = summarize(data, { ...NO_FILTERS, projects: ["15"], materials: ["Şnek"] });
  assert.equal(only.total.documentKg, 0);
  assert.deepEqual(only.total.quantities, { m: 11.25, pcs: 10 });
  assert.deepEqual(only.materials[0]?.quantities, only.active[0]?.quantities);
  assert.deepEqual(only.breakdown, all.breakdown);
  assert.deepEqual(summarize(data, { ...NO_FILTERS, operations: ["scale"] }).total.quantities, {});
  assert.deepEqual(summarize(data, { ...NO_FILTERS, projects: ["1"] }).total.quantities, {});
});

test("record counts include imported rows without times and omit out-of-period entries", () => {
  const load = { project: 15, operation: "invoice", records: 1, entries: 0, exits: 0,
    onSite: 0, scaleKg: 0, documentKg: 0, materials: [{ name: "", scaleKg: 0, documentKg: 0 }] };
  const daily = summarize([load], NO_FILTERS);
  assert.equal(daily.active[0]?.name, "Skyline");
  assert.equal(daily.active[0]?.records, 1);
  const view = summarize([load, { ...load, exits: 1 }, { ...load, records: 0, exits: 1 }], NO_FILTERS);
  assert.deepEqual([view.total.records, view.total.entries, view.total.exits], [2, 0, 2]);
});
