import { test } from "node:test";
import assert from "node:assert/strict";
import { filterDelay, SEARCH_PAUSE_MS } from "./debounced-filter";

const base = { search: "", dateFrom: "", dateTo: "", direction: "" };
test("typing nonempty search waits for a short pause", () => {
  assert.equal(filterDelay(base, { ...base, search: "10" }), SEARCH_PAUSE_MS);
  assert.equal(filterDelay({ ...base, search: "10" }, { ...base, search: "10AB" }), SEARCH_PAUSE_MS);
});
test("clearing search and filters applies immediately", () => {
  assert.equal(filterDelay({ ...base, search: "ABC" }, base), 0);
  assert.equal(filterDelay({ ...base, search: "ABC" }, { ...base, search: " " }), 0);
});
test("date and direction edits never wait for a pending search", () => {
  const old = { ...base, search: "ABC" };
  assert.equal(filterDelay(old, { ...old, dateFrom: "2026-12-11" }), 0);
  assert.equal(filterDelay(old, { ...old, dateTo: "2026-12-12" }), 0);
  assert.equal(filterDelay(old, { ...old, direction: "in" }), 0);
  assert.equal(filterDelay(old, { ...old, search: "XYZ", direction: "out" }), 0);
});
