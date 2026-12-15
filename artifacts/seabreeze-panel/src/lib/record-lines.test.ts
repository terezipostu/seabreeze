/*
 * What the edit form of a record sends back for its goods lines.
 *
 * A historical record with three lines, as the server gives it:
 *
 *   № | Mal    | Miqdar | unit (panel list) | unit as the source writes it
 *   1 | Boya   | 16     | —                 | «bağlama» (not one of the panel's units)
 *   2 | Sement | 40     | ton               | «Ton»     (a unit of the list, in the source's spelling)
 *   3 | Qum    | 5,5    | m3                | —         (no source spelling)
 *
 * Saving replaces every line, so an edit that touches nothing here — a note,
 * a driver's name — has to send the source spelling back exactly as it came.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { validAmount, emptyEditLine, keepsSourceUnit, linesPayload, toEditLines } from "./record-lines";

const SERVER_LINES = [
  { productName: "Boya", quantity: 16, unit: null, unitText: "bağlama", documentWeightKg: null },
  { productName: "Sement", quantity: 40, unit: "ton" as const, unitText: "Ton", documentWeightKg: 40000 },
  { productName: "Qum", quantity: 5.5, unit: "m3" as const, unitText: null, documentWeightKg: null },
];

describe("goods lines of a record being edited", () => {
  test("an edit that does not touch the lines sends every source unit back unchanged", () => {
    assert.deepEqual(linesPayload(toEditLines(SERVER_LINES)), [
      { productName: "Boya", quantity: 16, unit: null, unitText: "bağlama", documentWeightKg: null },
      { productName: "Sement", quantity: 40, unit: "ton", unitText: "Ton", documentWeightKg: 40000 },
      { productName: "Qum", quantity: 5.5, unit: "m3", unitText: null, documentWeightKg: null },
    ]);
  });

  test("changing the quantity or the name of a line keeps its source unit", () => {
    const lines = toEditLines(SERVER_LINES);
    lines[0] = { ...lines[0]!, quantity: "18", productName: "Boya (ağ)" };
    assert.deepEqual(linesPayload(lines)[0], { productName: "Boya (ağ)", quantity: 18, unit: null, unitText: "bağlama", documentWeightKg: null });
  });

  test("a unit chosen in the form has no source spelling; choosing the first one again brings it back", () => {
    const lines = toEditLines(SERVER_LINES);
    lines[0] = { ...lines[0]!, unit: "kg" };
    lines[1] = { ...lines[1]!, unit: "" };
    assert.deepEqual(
      linesPayload(lines).map((l) => [l.productName, l.unit, l.unitText]),
      [
        ["Boya", "kg", null],
        ["Sement", null, null],
        ["Qum", "m3", null],
      ],
    );
    assert.equal(keepsSourceUnit(lines[0]!), false);

    lines[0] = { ...lines[0]!, unit: "" };
    lines[1] = { ...lines[1]!, unit: "ton" };
    assert.deepEqual(
      linesPayload(lines).map((l) => [l.productName, l.unit, l.unitText]),
      [
        ["Boya", null, "bağlama"],
        ["Sement", "ton", "Ton"],
        ["Qum", "m3", null],
      ],
    );
  });

  test("removing a line does not move a source unit to its neighbour; an added line has none", () => {
    const lines = [...toEditLines(SERVER_LINES).slice(1), { ...emptyEditLine(), productName: " Çınqıl ", quantity: "1 250,5", unit: "kg" }, emptyEditLine()];
    assert.deepEqual(linesPayload(lines), [
      { productName: "Sement", quantity: 40, unit: "ton", unitText: "Ton", documentWeightKg: 40000 },
      { productName: "Qum", quantity: 5.5, unit: "m3", unitText: null, documentWeightKg: null },
      { productName: "Çınqıl", quantity: 1250.5, unit: "kg", unitText: null, documentWeightKg: null },
    ]);
  });
});

test("mass input accepts decimal commas and rejects data JSON would silently erase", () => {
  for (const s of ["", "0", "1 250,5", "8.5", "10 500"]) assert.ok(validAmount(s), s);
  for (const s of ["-1", "1,2.3", "NaN", "Infinity", "8 5", "8 ton", "1e309"]) assert.ok(!validAmount(s), s);
});
