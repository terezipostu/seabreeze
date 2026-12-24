import test from "node:test";
import assert from "node:assert/strict";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { getGetDailyDigestQueryKey, getGetTvBoardQueryKey } from "@workspace/api-client-react";
import { readFreshness, affected, refreshScale, createLiveRefresh, liveInterval } from "./live-updates";

test("live hints select only their read models and fail back to polling", () => {
  assert.equal(liveInterval(5000)(), 5000);
  assert.ok(affected("/api/records/on-site", ["scale"]));
  assert.ok(affected("/api/scale-billing", ["scale"]));
  assert.ok(affected("/api/scale-billing", ["billing"]));
  assert.ok(!affected("/api/dashboard", ["billing"]));
  assert.ok(!affected("/api/records", ["billing"]));
  assert.ok(affected("/api/products", ["scale"]));
  assert.ok(affected("/api/projects", ["scale"]));
  assert.ok(affected("/api/dashboard/navigation", ["scale"]));
  assert.ok(affected("/api/dashboard/navigation", ["requests"]));
  assert.ok(!affected("/api/dashboard/navigation", ["hauling"]));
  assert.ok(affected("/api/bot/requests/count", ["requests"]));
  assert.ok(affected("/api/warehouse/requests", ["requests"]));
  assert.ok(affected("/api/hauling/dashboard", ["hauling"]));
  assert.ok(!affected("/api/hauling/contractor-reports", ["hauling"]));
  assert.ok(!affected("/api/auth/me", ["requests", "scale", "hauling", "__proto__"]));
  assert.ok(!affected("/api/records", ["hauling"]));
});

test("daily and TV updates stay with the department that changed", () => {
  for (const path of ["/api/reports/daily", "/api/reports/tv"]) {
    assert.ok(affected(path, ["scale"], { scope: "scale", date: "2026-03-10" }));
    assert.ok(!affected(path, ["hauling"], { scope: "scale" }));
    assert.ok(affected(path, ["hauling"], { scope: "hauling" }));
    assert.ok(!affected(path, ["scale"], { scope: "hauling" }));
    assert.ok(!affected(path, ["requests"], { scope: "hauling" }));
  }
});

test("live updates invalidate only the matching daily and TV cache entries", () => {
  const client = new QueryClient();
  const updates = createLiveRefresh(client);
  const keys = (scope: "scale" | "hauling") => [
    getGetDailyDigestQueryKey({ scope }), getGetDailyDigestQueryKey({ scope, date: "2026-03-10" }),
    getGetTvBoardQueryKey({ scope }),
  ];
  try {
    for (const queryKey of [...keys("scale"), ...keys("hauling")]) client.setQueryData(queryKey, 1);
    updates.refresh(["hauling"]);
    for (const key of keys("scale")) assert.equal(client.getQueryState(key)?.isInvalidated, false);
    for (const key of keys("hauling")) assert.equal(client.getQueryState(key)?.isInvalidated, true);
  } finally {
    updates.dispose();
    client.clear();
  }
});

// Live refresh batches background reads for 200 ms. Resolve the current
// request before advancing the clock for its trailing refresh.
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function slowList(client: QueryClient, endpoint: string) {
  const key = [endpoint, { page: 1 }];
  client.setQueryData(key, 0);
  const reads: Array<{ signal: AbortSignal; finish: (value: number) => void }> = [];
  const observer = new QueryObserver(client, {
    queryKey: key, staleTime: Infinity, retry: false,
    queryFn: ({ signal }) => new Promise<number>(finish => reads.push({ signal, finish })),
  });
  const unsubscribe = observer.subscribe(() => {});
  return { reads, key, unsubscribe };
}

test("saving invalidates lists without reloading the form that is closing", async () => {
  const client = new QueryClient();
  const active = [slowList(client, "/api/products"), slowList(client, "/api/records/duplicate-check")];
  try {
    await refreshScale(client, "none");
    for (const item of active) {
      assert.equal(item.reads.length, 0);
      assert.equal(client.getQueryState(item.key)?.isInvalidated, true);
    }
  } finally {
    for (const item of active) item.unsubscribe();
    client.clear();
  }
});

test("live bursts finish slow reads and queue just one fresh read per affected active list", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new QueryClient();
  const updates = createLiveRefresh(client);
  const scale = slowList(client, "/api/records");
  const warehouse = slowList(client, "/api/warehouse/requests");
  const hauling = slowList(client, "/api/hauling/receipts");
  try {
    updates.refresh(["scale", "requests"]);
    t.mock.timers.tick(200);
    for (let i = 0; i < 30; i++) updates.refresh(["scale"]);
    assert.equal(scale.reads.length, 1);
    assert.equal(scale.reads[0]!.signal.aborted, false);
    assert.equal(hauling.reads.length, 0);
    scale.reads[0]!.finish(1);
    await tick();
    assert.equal(client.getQueryData(scale.key), 1);
    t.mock.timers.tick(200);
    assert.equal(scale.reads.length, 2, "a slow warehouse list must not block scale");
    scale.reads[1]!.finish(2);
    warehouse.reads[0]!.finish(3);
    await tick();
    assert.equal(scale.reads.length, 2);
    assert.equal(client.getQueryData(scale.key), 2);
    assert.equal(warehouse.reads.length, 1);
  } finally {
    updates.dispose();
    scale.unsubscribe(); warehouse.unsubscribe(); hauling.unsubscribe();
    client.clear();
  }
});

test("a pending refresh cannot restart a read after logout or a switch of department", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new QueryClient();
  const updates = createLiveRefresh(client);
  const oldList = slowList(client, "/api/hauling/receipts");
  updates.refresh(["hauling"]); t.mock.timers.tick(200); updates.refresh(["hauling"]);
  oldList.unsubscribe();
  t.mock.timers.tick(200);
  await tick();
  assert.equal(oldList.reads.length, 1);
  assert.equal(client.getQueryState(oldList.key)?.isInvalidated, true);
  client.clear();
  const newList = slowList(client, "/api/hauling/receipts");
  await tick();
  assert.equal(newList.reads.length, 0);
  updates.refresh(["hauling"]); t.mock.timers.tick(200); updates.refresh(["hauling"]);
  updates.dispose();
  newList.reads[0]!.finish(1);
  t.mock.timers.tick(200);
  await tick();
  assert.equal(newList.reads.length, 1);
  newList.unsubscribe(); client.clear();
});

test("only summaries or lists fetched under the current connection receive longer reuse", () => {
  assert.equal(readFreshness(100, 99, 2000), 15000);
  assert.equal(readFreshness(100, 101, 2000), 2000);
  assert.equal(readFreshness(100, undefined, 0), 0);
  assert.equal(readFreshness(100, 99, 0), 15000);
});

test("a live change discards unobserved idle dashboards, including pending results", async () => {
  const client = new QueryClient();
  const updates = createLiveRefresh(client);
  const ready = ["/api/dashboard/summary", { dateFrom: "today" }];
  const loading = ["/api/cargo/overview", "page=1"];
  const meta = { idleDashboard: true };
  try {
    await client.prefetchQuery({ queryKey: ready, queryFn: async () => 1, meta });
    let aborted = false;
    const work = client.prefetchQuery({
      queryKey: loading, meta,
      queryFn: ({ signal }) => new Promise<number>((_resolve, reject) => {
        signal.addEventListener("abort", () => { aborted = true; reject(new Error("cancelled")); });
      }),
    });
    updates.refresh(["hauling"]);
    assert.equal(client.getQueryData(ready), 1);
    assert.equal(aborted, false);
    updates.refresh(["scale", "requests"]);
    await work;
    assert.equal(aborted, true);
    assert.equal(client.getQueryState(loading), undefined);
    assert.equal(client.getQueryState(ready), undefined);
  } finally { updates.dispose(); client.clear(); }
});

test("an observed dashboard is still refreshed in place after an idle read", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new QueryClient();
  const updates = createLiveRefresh(client);
  const key = ["/api/dashboard/summary", "seen"];
  let n = 0;
  const opts = { queryKey: key, queryFn: async () => ++n, meta: { idleDashboard: true }, staleTime: Infinity };
  await client.prefetchQuery(opts);
  const active = new QueryObserver(client, opts);
  const unsubscribe = active.subscribe(() => {});
  try {
    updates.refresh(["scale"]);
    t.mock.timers.tick(200);
    await tick();
    assert.equal(client.getQueryData(key), 2);
  } finally { unsubscribe(); updates.dispose(); client.clear(); }
});

test("an operator write refreshes both project-scoped home and all-project reports", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new QueryClient();
  const updates = createLiveRefresh(client);
  const queries = ["/api/dashboard/construction", "/api/reports/scale"].map(endpoint => slowList(client, endpoint));
  try {
    updates.refresh(["hauling"]);
    for (const q of queries) assert.equal(q.reads.length, 0);
    updates.refresh(["scale"]);
    t.mock.timers.tick(200);
    for (const q of queries) {
      assert.equal(q.reads.length, 1);
      q.reads[0]!.finish(42);
    }
    await tick();
    for (const q of queries) assert.equal(client.getQueryData(q.key), 42);
  } finally {
    for (const q of queries) q.unsubscribe();
    updates.dispose();
    client.clear();
  }
});

test("the offline fallback invalidates scale, reports and linked cargo but not hauling", async () => {
  const client = new QueryClient();
  const targets = [["/api/records/1"], ["/api/cargo/overview"], ["/api/cargo/4"], ["/api/dashboard/construction"],
    ["/api/reports/scale"], ["/api/reports/tv", { scope: "scale" }], ["/api/reports/daily", { scope: "scale" }]];
  const others = [["/api/reports/daily", { scope: "hauling" }], ["/api/hauling/dashboard"]];
  for (const key of [...targets, ...others]) client.setQueryData(key, 1);
  await refreshScale(client);
  for (const key of targets) assert.equal(client.getQueryState(key)?.isInvalidated, true);
  for (const key of others) assert.equal(client.getQueryState(key)?.isInvalidated, false);
  client.clear();
});
