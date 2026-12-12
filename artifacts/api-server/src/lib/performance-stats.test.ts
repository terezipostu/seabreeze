import { test } from "node:test";
import assert from "node:assert/strict";
import { RequestStats, routeLabel, type RouteLabel } from "./performance-stats";

test("labels only allow known fixed routes", () => {
  assert.equal(routeLabel("GET", "/api/healthz"), "GET /api/healthz");
  assert.equal(routeLabel("GET", "/api/records/123"), "other");
  assert.equal(routeLabel("GET", "/api/records?q=private"), "other");
  assert.equal(routeLabel("POST", "/api/auth/login"), "other");
});
test("completed requests aggregate latency, slow count, 5xx and bounded percentile", () => {
  const stats = new RequestStats();
  for (const ms of [100, 200, 300, 2000, 2400]) stats.observe("GET /api/healthz", ms, ms === 2400 ? 503 : 200);
  stats.observe("GET /api/healthz", 900, null);
  assert.deepEqual(stats.drain(), [{ route: "GET /api/healthz", count: 5, meanMs: 1000, maxMs: 2400, p95UpperMs: 2400, slow: 2, errors5xx: 1, aborted: 1 }]);
  assert.deepEqual(stats.drain(), []);
});
test("unknown labels cannot grow memory; invalid durations are ignored", () => {
  const stats = new RequestStats();
  for (let i = 0; i < 1000; i++) stats.observe(("unknown" + i) as RouteLabel, 10, 200);
  stats.observe("other", NaN, 200);
  assert.equal(stats.drain()[0]?.count, 1000);
  assert.deepEqual(stats.drain(), []);
});
test("aborted requests are not counted as successful or in latency distribution", () => {
  const stats = new RequestStats();
  stats.observe("other", 3500, null);
  assert.deepEqual(stats.drain(), [{ route: "other", count: 0, meanMs: null, maxMs: null, p95UpperMs: null, slow: 0, errors5xx: 0, aborted: 1 }]);
});
test("percentile uses a bounded histogram and handles long outliers", () => {
  const stats = new RequestStats();
  for (let i = 0; i < 19; i++) stats.observe("other", 120, 200);
  stats.observe("other", 40000, 200);
  assert.equal(stats.drain()[0]?.p95UpperMs, 250);
  stats.observe("other", 40000, 200);
  assert.equal(stats.drain()[0]?.p95UpperMs, 40000);
});

test("department endpoints have bounded independent labels", () => {
  const paths = [
  "GET /api/hauling/status",
  "POST /api/hauling/refresh",
  "GET /api/hauling/dashboard",
  "GET /api/hauling/receipts",
  "GET /api/hauling/filters",
  "GET /api/hauling/shifts",
  "GET /api/hauling/match-reviews",
  "GET /api/hauling/point-shift-activity",
  "GET /api/hauling/point-shift-receipts",
  "GET /api/hauling/reports/overview",
  "GET /api/hauling/reports/detail",
  "GET /api/hauling/contractor-reports/summary",
  "GET /api/hauling/contractor-reports/rows",
  "GET /api/hauling/contractor-reports/filters",
  "GET /api/hauling/contractor-reports/files",
  "GET /api/cargo/overview",
  "GET /api/warehouse/requests",
  "GET /api/warehouse/requests/count",
  "GET /api/reports/daily",
  "GET /api/reports/scale",
  "GET /api/reports/tv",
  "GET /api/vehicles",
  "GET /api/drivers"
];
  const stats = new RequestStats();
  for (const label of paths) {
    const [method, path] = label.split(" ");
    assert.equal(routeLabel(method!, path!), label);
    stats.observe(routeLabel(method!, path!), 120, 200);
  }
  assert.equal(stats.drain().length, paths.length);
  assert.equal(routeLabel("GET", "/api/hauling/receipts/123"), "other");
  assert.equal(routeLabel("GET", "/api/hauling/receipts?q=private"), "other");
  assert.equal(routeLabel("POST", "/api/hauling/match-reviews/decision"), "other");
  assert.equal(routeLabel("GET", "/api/cargo/overview/private"), "other");
});
