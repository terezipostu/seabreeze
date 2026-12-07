import { test } from "node:test";
import assert from "node:assert/strict";
import { fillGridPage, fillGridPageSize } from "./point-fill-grid-layout";

const points = Array.from({ length: 12 }, (_, i) => ({ key: String(i), name: "Point " + i, volume: 120 - 10 * i }));

test("ten points fit on the first page with all points included in total and shares", () => {
  const first = fillGridPage(points, 1, 10);
  const next = fillGridPage(points, 2, 10);
  assert.equal(first.items.length, 10);
  assert.equal(next.items.length, 2);
  assert.equal(first.total, 780);
  assert.equal(next.total, first.total);
  assert.equal(first.items[0]!.share, 120 / 780);
  assert.equal(next.items[0]!.share, 20 / 780);
  assert.deepEqual([...first.items, ...next.items].map(p => p.key), points.map(p => p.key));
});

test("eight or nine points do not require paging on a normal-height card", () => {
  assert.equal(fillGridPageSize(148), 10);
  assert.equal(fillGridPage(points.slice(0, 8), 1, 10).pages, 1);
  assert.equal(fillGridPage(points.slice(0, 9), 1, 10).pages, 1);
});

test("short panels use fewer rows and old page numbers are clamped after filtering", () => {
  assert.equal(fillGridPageSize(117), 6);
  assert.equal(fillGridPageSize(118), 8);
  assert.equal(fillGridPageSize(20), 2);
  assert.equal(fillGridPageSize(null), 10);
  const filtered = fillGridPage(points.slice(0, 2), 5, 10);
  assert.equal(filtered.page, 1);
  assert.equal(filtered.pages, 1);
  assert.equal(filtered.total, 230);
  assert.equal(fillGridPage([], 1, 10).total, 0);
});
