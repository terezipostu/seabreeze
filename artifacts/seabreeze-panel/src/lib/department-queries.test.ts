import type { Department } from "./department";
import assert from "node:assert/strict";
import { test } from "node:test";
import { onlineManager, QueryClient } from "@tanstack/react-query";
import { getGetMeQueryKey, type AuthSession, getGetDashboardSummaryQueryKey, getGetHaulingDashboardQueryKey } from "@workspace/api-client-react";
import { prepareChoices, prepareFirstVisits, startDashboardRead, overviewQuery, shiftQuery } from "./department-queries";
import { bakuYmd } from "./baku-time";

test("transport, offline and unauthorized choices never prefetch department data", async () => {
  const client = new QueryClient();
  try {
    for (const dept of ["scale", "transport", "warehouse", "hauling"] as const) {
      await startDashboardRead(client, dept, "admin", () => false);
    }
    await startDashboardRead(client, "transport", "admin", () => true);
    await startDashboardRead(client, "scale", "admin", perm => perm === "records.view");
    await startDashboardRead(client, "scale", "manager", perm => perm === "dashboard.full");
    onlineManager.setOnline(false);
    for (const dept of ["scale", "warehouse", "hauling"] as const) {
      await startDashboardRead(client, dept, "admin", () => true);
    }
    assert.equal(client.getQueryCache().getAll().length, 0);
  } finally {
    onlineManager.setOnline(true);
    client.clear();
  }
});

test("a cold click and the mounted page share one read with the correct role and Baku date", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-12T20:01:00Z") });
  const dates = { dateFrom: "2026-12-13", dateTo: "2026-12-13" };
  assert.equal(bakuYmd(), dates.dateFrom);
  const search = new URLSearchParams(dates).toString();
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    paths.push(String(url));
    return Response.json({ value: paths.length });
  });
  const cases = [
    ["scale", "admin", getGetDashboardSummaryQueryKey(dates), "/api/dashboard/summary?" + search],
    ["scale", "operator", shiftQuery(dates).queryKey, "/api/dashboard/shift?" + search],
    ["hauling", "admin", getGetHaulingDashboardQueryKey({}), "/api/hauling/dashboard"],
    ["hauling", "manager", getGetHaulingDashboardQueryKey({ ...dates, project: undefined }), "/api/hauling/dashboard?" + search],
    ["warehouse", "admin", overviewQuery(search + "&page=1").queryKey, "/api/cargo/overview?" + search + "&page=1"],
  ] as const;
  for (const [dept, role, queryKey, path] of cases) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      const n = paths.length;
      const clicked = startDashboardRead(client, dept, role, perm => role !== "operator" || perm !== "dashboard.full");
      const screen = client.fetchQuery({ queryKey, queryFn: async () => assert.fail("duplicate read") });
      await clicked;
      assert.deepEqual(await screen, { value: n + 1 });
      assert.deepEqual(paths.slice(n), [path]);
    } finally {
      client.clear();
    }
  }
});

test("clearing a session cancels the early request and discards its data", async t => {
  let aborted = false;
  t.mock.method(globalThis, "fetch", (_: unknown, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) => init.signal!.addEventListener("abort", () => {
      aborted = true;
      reject(new Error("aborted"));
    })));
  const client = new QueryClient();
  const read = startDashboardRead(client, "warehouse", "admin", () => true);
  client.clear();
  await read;
  assert.ok(aborted);
  assert.equal(client.getQueryCache().getAll().length, 0);
});

test("visible choices start two reads, share a click and drop queued work on dismissal", async t => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const session = client.setQueryData(getGetMeQueryKey(), {
    user: { id: 4, role: "admin" }, permissions: ["records.view", "dashboard.full", "hauling.view", "warehouse.view"],
  } as AuthSession)!;
  const pending: Array<() => void> = [];
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string) => new Promise<Response>(resolve => {
    paths.push(String(url));
    pending.push(() => resolve(Response.json({ total: 1 })));
  }));
  try {
    const stop = prepareChoices(client, session, ["hauling", "scale", "warehouse"], () => true);
    assert.equal(paths.length, 2);
    const clicked = startDashboardRead(client, "scale", "admin", () => true);
    assert.equal(paths.length, 2);
    stop();
    pending.forEach(finish => finish());
    await clicked;
    assert.equal(paths.length, 2);
    assert(!paths.some(path => path.includes("cargo")));
  } finally { client.clear(); }
});

test("a hidden chooser, removed session or missing permission never starts an extra read", async t => {
  const client = new QueryClient();
  const session = client.setQueryData(getGetMeQueryKey(), {
    user: { id: 7, role: "admin" }, permissions: ["warehouse.view"],
  } as AuthSession)!;
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    paths.push(String(url));
    return Response.json({});
  });
  prepareChoices(client, session, ["warehouse"], () => false);
  prepareChoices(client, session, ["scale", "hauling", "transport", "warehouse"], () => true);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(paths.length, 1);
  assert.match(paths[0]!, /^\/api\/cargo\/overview/);
  client.clear();
  prepareChoices(client, session, ["warehouse"], () => true);
  assert.equal(paths.length, 1);
});

test("idle first visits wait for live and foreground work, use the exact key once and stop on sign-out", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new QueryClient();
  const session = client.setQueryData(getGetMeQueryKey(), {
    user: { id: 4, role: "admin" }, permissions: ["records.view", "dashboard.full", "hauling.view", "warehouse.view"],
  } as AuthSession)!;
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests.push(String(url));
    return Response.json({ result: "ok" });
  });
  await startDashboardRead(client, "hauling", "admin", () => true);
  let live = false;
  const stop = prepareFirstVisits(client, session, ["hauling", "scale", "warehouse"], () => true, () => live);
  try {
    t.mock.timers.tick(300);
    assert.equal(requests.length, 1);
    live = true;
    let done!: () => void;
    const busy = client.fetchQuery({ queryKey: ["/active"], queryFn: () => new Promise<boolean>(resolve => {
      done = () => resolve(true);
    }) });
    t.mock.timers.tick(300);
    assert.equal(requests.length, 1);
    done();
    await busy;
    t.mock.timers.tick(300);
    assert.equal(requests.length, 2);
    assert.match(requests[1]!, /^\/api\/dashboard\/summary/);
    await new Promise(resolve => setImmediate(resolve));
    client.clear();
    t.mock.timers.tick(600);
    assert.equal(requests.length, 2);
  } finally { stop(); client.clear(); }
});

test("idle work skips hidden and cancelled screens, denied roles and unverified restored sessions", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new QueryClient();
  const session = client.setQueryData(getGetMeQueryKey(), {
    user: { id: 7, role: "admin" }, permissions: ["warehouse.view"],
  } as AuthSession)!;
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return Response.json({}); });
  const start = (visible: boolean, dept: Department = "warehouse") =>
    prepareFirstVisits(client, session, [dept], () => visible, () => true);
  start(false);
  start(true)();
  start(true, "hauling");
  t.mock.timers.tick(300);
  await client.invalidateQueries({ refetchType: "none" });
  start(true);
  t.mock.timers.tick(6100);
  assert.equal(calls, 0);
  client.clear();
});
