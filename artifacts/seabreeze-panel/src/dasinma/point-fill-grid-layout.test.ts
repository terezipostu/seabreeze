import { test } from "node:test";
import assert from "node:assert/strict";
import { fillGridPage, fillGridPageSize, fillGridRowHeight } from "./point-fill-grid-layout";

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

test("larger rings fit eight or nine points when enough space is available", () => {
  assert.equal(fillGridRowHeight(null), 66);
  assert.equal(fillGridRowHeight(300), 66);
  assert.equal(fillGridRowHeight(203), 54);
  assert.equal(fillGridPageSize(338), 10);
  assert.equal(fillGridPageSize(278, 203), 10);
  assert.equal(fillGridPage(points.slice(0, 8), 1, 10).pages, 1);
  assert.equal(fillGridPage(points.slice(0, 9), 1, 10).pages, 1);
});

test("short panels use fewer rows and old page numbers are clamped after filtering", () => {
  assert.equal(fillGridPageSize(201), 4);
  assert.equal(fillGridPageSize(202), 6);
  assert.equal(fillGridPageSize(165, 203), 4);
  assert.equal(fillGridPageSize(166, 203), 6);
  assert.equal(fillGridPageSize(20), 2);
  assert.equal(fillGridPageSize(null), 10);
  const filtered = fillGridPage(points.slice(0, 2), 5, 10);
  assert.equal(filtered.page, 1);
  assert.equal(filtered.pages, 1);
  assert.equal(filtered.total, 230);
  assert.equal(fillGridPage([], 1, 10).total, 0);
});
