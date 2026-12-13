import { test } from "node:test";
import assert from "node:assert/strict";
import { measurements, requestGroup } from "./panel-performance";

test("only same-origin API timing groups survive, without URLs, identifiers or filters", () => {
  const api = new URL("https://test.invalid/panel/api/");
  for (const path of ["../login", "live/changes", "healthz", "https://other.invalid/panel/api/records"]) {
    assert.equal(requestGroup(new URL(path, api).href, api), undefined);
  }
  assert.equal(requestGroup(new URL("hauling/receipts?name=private", api).href, api), "hl.rc.title");
  assert.equal(requestGroup(new URL("users/42?secret=value", api).href, api), "perf.other");
});

test("the last 60 requests drive the median and nearest-rank p95, and the last five stay in time order", () => {
  const data = measurements();
  assert.equal(data.read().median, undefined);
  assert.equal(data.read().p95, undefined);
  data.add("perf.other", NaN);
  data.add("perf.other", -1);
  for (let i = 0; i <= 60; i++) data.add("perf.other", i);
  data.change(12.2);
  data.stall();
  const sample = data.read();
  assert.equal(sample.count, 60);
  assert.equal(sample.median, 31);
  assert.equal(sample.p95, 57);
  assert.equal(sample.transition, 12);
  assert.equal(sample.stalls, 1);
  assert.deepEqual(sample.recent.map(r => r.ms), [60, 59, 58, 57, 56]);
});

test("figures track the selected dashboard once and ignore unrelated responses and abandoned visits", () => {
  const data = measurements();
  data.change(11, { department: "scale", at: 100 });
  data.ready("hauling", 120);
  assert.equal(data.read().figures, undefined);
  data.ready("scale", 280);
  data.ready("scale", 300);
  assert.equal(data.read().figures, 180);
  data.change(9, { department: "warehouse", at: 420 });
  data.leave("warehouse");
  data.ready("warehouse", 525);
  assert.equal(data.read().figures, undefined);
  data.change(13);
  data.ready("scale", 800);
  assert.equal(data.read().figures, undefined);
});
