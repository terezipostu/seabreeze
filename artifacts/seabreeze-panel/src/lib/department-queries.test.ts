import type { Department } from "./department";
import assert from "node:assert/strict";
import { test } from "node:test";
import { onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { getGetMeQueryKey, type AuthSession, getGetDashboardSummaryQueryKey, getGetHaulingDashboardQueryKey } from "@workspace/api-client-react";
import { landingKey, receiveSession, prepareChoices, prepareFirstVisits, startDashboardRead, constructionQuery, overviewQuery, shiftQuery } from "./department-queries";
import { bakuYmd } from "./baku-time";
import { createLiveRefresh } from "./live-updates";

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
    ["scale", "manager", constructionQuery(dates).queryKey, "/api/dashboard/construction?" + search],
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
    assert.equal(requests.length, 3);
    assert.match(requests[1]!, /^\/api\/dashboard\/summary/);
    assert.match(requests[2]!, /^\/api\/cargo\/overview/);
    await new Promise(resolve => setImmediate(resolve));
    client.clear();
    t.mock.timers.tick(600);
    assert.equal(requests.length, 3);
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

test("initial dashboards can overlap counts and a background sync trigger, and wait for page data", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new QueryClient();
  const session = client.setQueryData(getGetMeQueryKey(), {
    user: { id: 4, role: "admin" }, permissions: ["records.view", "dashboard.full", "hauling.view", "warehouse.view"],
  } as AuthSession)!;
  const paths: string[] = [];
  const release: Array<() => void> = [];
  t.mock.method(globalThis, "fetch", (url: string) => new Promise<Response>(resolve => {
    paths.push(String(url));
    release.push(() => resolve(Response.json({ ok: true })));
  }));
  const pending = (name: string, sidebar: boolean) => {
    let finish!: () => void;
    const request = client.fetchQuery({
      queryKey: [name], meta: { departmentBadge: sidebar },
      queryFn: () => new Promise<boolean>(resolve => { finish = () => resolve(true); }),
    });
    return () => { finish(); return request; };
  };
  let finishSync!: () => void;
  const sync = client.getMutationCache().build(client, {
    meta: { backgroundRefresh: true },
    mutationFn: () => new Promise<void>(done => { finishSync = done; }),
  }).execute(undefined);
  await Promise.resolve();
  const badge = pending("/api/dashboard/navigation", true);
  const foreground = pending("/api/records", false);
  const stop = prepareFirstVisits(client, session,
    ["transport", "hauling", "hauling", "warehouse", "scale"], () => true, () => true);
  try {
    t.mock.timers.tick(300);
    assert.equal(paths.length, 0);
    await foreground();
    t.mock.timers.tick(100);
    assert.deepEqual(paths.map(x => x.split("?")[0]), ["/api/hauling/dashboard", "/api/cargo/overview"]);
    const click = startDashboardRead(client, "warehouse", "admin", () => true);
    assert.equal(paths.length, 2);
    release.forEach(finish => finish());
    await click;
    assert.equal(client.isMutating(), 1);
    finishSync();
    await sync;
    await badge();
    t.mock.timers.tick(6000);
    assert.equal(paths.length, 2);
  } finally { stop(); client.clear(); }
});

test("a queued first visit cannot cross an account change or outlive the preparation window", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new QueryClient();
  const key = getGetMeQueryKey();
  const session = client.setQueryData(key, {
    user: { id: 1, role: "admin" }, permissions: ["warehouse.view"],
  } as AuthSession)!;
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  let live = true;
  const stop = prepareFirstVisits(client, session, ["warehouse"], () => true, () => live);
  try {
    // A read has already been scheduled but the account changes before it runs.
    client.setQueryData(key, { ...session, user: { ...session.user, id: 9 } });
    t.mock.timers.tick(300);
    assert.equal(fetch.mock.callCount(), 0);
    const next = client.getQueryData<AuthSession>(key)!;
    live = false;
    const cancel = prepareFirstVisits(client, next, ["warehouse"], () => true, () => live);
    t.mock.timers.tick(6100);
    live = true;
    client.setQueryData(["late-completion"], true);
    t.mock.timers.tick(1000);
    cancel();
    assert.equal(fetch.mock.callCount(), 0);
  } finally { stop(); client.clear(); }
});

test("a session landing seeds only the same role and today's exact dashboard key", t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-12T20:01:00Z") });
  const day = "2026-12-13";
  const dates = { dateFrom: day, dateTo: day };
  for (const [department, kind, role, permissions, key] of [
    ["scale", "scale", "admin", ["records.view", "dashboard.full"], getGetDashboardSummaryQueryKey(dates)],
    ["scale", "construction", "top_manager", ["records.view", "dashboard.full"], constructionQuery(dates).queryKey],
    ["scale", "shift", "op_1c", ["records.view", "dashboard.shift"], shiftQuery(dates).queryKey],
    ["hauling", "hauling", "super_admin", ["hauling.view"], getGetHaulingDashboardQueryKey({})],
    ["hauling", "hauling", "manager", ["hauling.view"], getGetHaulingDashboardQueryKey(dates)],
    ["warehouse", "warehouse", "chief_storekeeper", ["warehouse.view"], overviewQuery(new URLSearchParams({ ...dates, page: "1" }).toString()).queryKey],
  ] as const) {
    const qc = new QueryClient();
    const session = { user: { id: 1, role }, permissions: [...permissions] } as AuthSession;
    const data = { value: 71 };
    const response = { ...session, firstDashboard: { kind, data, day, language: "ru" } };
    const stored = receiveSession(qc, response, department, "ru");
    assert.deepEqual(stored, session);
    assert.equal("firstDashboard" in stored, false);
    assert.deepEqual(qc.getQueryData(key), data);
    assert.equal(qc.getQueryCache().getAll().length, 1);
    qc.clear();
  }
});

test("a stale landing cannot fill another screen or overwrite a newer or restored view", () => {
  const qc = new QueryClient();
  const day = bakuYmd();
  const key = getGetDashboardSummaryQueryKey({ dateFrom: day, dateTo: day });
  const session = { user: { id: 1, role: "admin" }, permissions: ["records.view", "dashboard.full"] } as AuthSession;
  const firstDashboard = { kind: "scale", day, language: "az", data: { old: true } };
  const reply = { ...session, firstDashboard };
  for (const department of ["hauling", "warehouse", "transport", null] as const) {
    assert.deepEqual(receiveSession(qc, reply, department, "az"), session);
  }
  receiveSession(qc, reply, "scale", "ru");
  receiveSession(qc, { ...reply, permissions: ["records.view"] }, "scale", "az");
  receiveSession(qc, { ...reply, firstDashboard: { ...firstDashboard, day: "1999-01-01" } }, "scale", "az");
  receiveSession(qc, session, "scale", "az");
  assert.equal(qc.getQueryCache().getAll().length, 0);
  qc.setQueryData(getGetMeQueryKey(), { user: { id: 2 } });
  receiveSession(qc, reply, "scale", "az");
  assert.equal(qc.getQueryState(key), undefined);
  qc.clear();
  qc.setQueryData(key, { fresh: true });
  receiveSession(qc, reply, "scale", "az");
  assert.deepEqual(qc.getQueryData(key), { fresh: true });
  qc.clear();
});

test("a reload fills the paused observer once, leaving changed accounts and filters alone", async () => {
  const day = bakuYmd();
  const qc = new QueryClient();
  const session = { user: { id: 2, role: "op_1c" }, permissions: ["records.view", "dashboard.shift"] } as AuthSession;
  const data = { recordsCount: 3 };
  const reply = { ...session, firstDashboard: { kind: "shift", day, language: "az", data } };
  qc.setQueryData(getGetMeQueryKey(), session);
  const queryKey = shiftQuery({ dateFrom: day, dateTo: day }).queryKey;
  const observer = new QueryObserver(qc, {
    queryKey, enabled: false, staleTime: 2000,
    queryFn: async () => assert.fail("no second shift read on reload"),
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    assert.equal(landingKey(session, "scale"), qc.getQueryCache().find({ queryKey })?.queryHash);
    assert.equal(landingKey(session, "hauling"), undefined);
    assert.equal(landingKey(session, null), undefined);
    const changed = { ...reply, user: { ...session.user, id: 3 } };
    receiveSession(qc, changed, "scale", "az");
    assert.equal(qc.getQueryData(queryKey), undefined);
    receiveSession(qc, reply, "scale", "az");
    observer.setOptions({ ...observer.options, enabled: true });
    assert.equal(observer.getCurrentResult().fetchStatus, "idle");
    assert.deepEqual(qc.getQueryData(queryKey), data);
    assert.equal(qc.getQueryData(shiftQuery({ dateFrom: "2001-01-01", dateTo: day }).queryKey), undefined);
  } finally {
    unsubscribe();
    qc.clear();
  }
});

test("mutations postpone first visits and removing the session cancels queued reads", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new QueryClient();
  const key = getGetMeQueryKey();
  const session = client.setQueryData(key, {
    user: { id: 7, role: "admin" }, permissions: ["warehouse.view", "hauling.view"],
  } as AuthSession)!;
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  let resolve!: () => void;
  const pending = new Promise<void>(done => { resolve = done; });
  const mutation = client.getMutationCache().build(client, { mutationFn: () => pending }).execute(undefined);
  const stop = prepareFirstVisits(client, session, ["warehouse"], () => true, () => true);
  try {
    t.mock.timers.tick(200);
    assert.equal(fetch.mock.callCount(), 0);
    resolve();
    await mutation;
    t.mock.timers.tick(100);
    assert.equal(fetch.mock.callCount(), 1);
    const cancel = prepareFirstVisits(client, session, ["hauling"], () => true, () => true);
    client.clear();
    t.mock.timers.tick(500);
    assert.equal(fetch.mock.callCount(), 1);
    cancel();
  } finally { stop(); client.clear(); }
});

test("a picker skips an invalidated or still rechecking saved session", async t => {
  const client = new QueryClient();
  const key = getGetMeQueryKey();
  const session = client.setQueryData(key, {
    user: { id: 7, role: "admin" }, permissions: ["warehouse.view"],
  } as AuthSession)!;
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  let finish!: () => void;
  const check = client.fetchQuery({ queryKey: key, queryFn: () =>
    new Promise<AuthSession>(resolve => { finish = () => resolve(session); }) });
  prepareChoices(client, session, ["warehouse"], () => true);
  finish();
  await check;
  await client.invalidateQueries({ queryKey: key, refetchType: "none" });
  prepareChoices(client, session, ["warehouse"], () => true);
  assert.equal(fetch.mock.callCount(), 0);
  client.clear();
});

test("chooser snapshots share the real keys, expire unused and drop on live updates", t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-12T20:01:00Z") });
  const qc = new QueryClient();
  const live = createLiveRefresh(qc);
  try {
    const session = {
      user: { id: 1, role: "admin" },
      permissions: ["records.view", "dashboard.full", "hauling.view", "warehouse.view", "transport.view"],
    } as AuthSession;
    const day = bakuYmd();
    const period = { dateFrom: day, dateTo: day };
    const scale = getGetDashboardSummaryQueryKey(period);
    const hauling = getGetHaulingDashboardQueryKey({});
    const warehouse = overviewQuery(new URLSearchParams({ ...period, page: "1" }).toString()).queryKey;
    const dashboardChoices = ["scale", "shift", "warehouse", "hauling"].map(kind =>
      ({ kind, day, language: "az", data: { kind } }));
    const response = { ...session, dashboardChoices };
    assert.deepEqual(receiveSession(qc, response, "scale", "az"), session);
    assert.equal(qc.getQueryCache().getAll().length, 3);
    assert.deepEqual(qc.getQueryData(scale), { kind: "scale" });
    assert.deepEqual(qc.getQueryData(warehouse), { kind: "warehouse" });
    assert.deepEqual(qc.getQueryData(hauling), { kind: "hauling" });
    live.refresh(["requests"]);
    assert.equal(qc.getQueryState(warehouse), undefined);
    t.mock.timers.tick(2001);
    assert.equal(qc.getQueryState(hauling), undefined);
    assert.deepEqual(qc.getQueryData(scale), { kind: "scale" });
    qc.clear();
    for (const target of ["picker", "transport"] as const) {
      assert.deepEqual(receiveSession(qc, response, target, "az"), session);
      assert.equal(qc.getQueryCache().getAll().length, 3);
      live.refresh();
      assert.equal(qc.getQueryCache().getAll().length, 0);
    }
  } finally { live.dispose(); qc.clear(); }
});

test("a chooser never fills mismatched accounts, days, language, permissions or a newer query", () => {
  const qc = new QueryClient();
  const session = { user: { id: 1, role: "manager" }, permissions: ["hauling.view"] } as AuthSession;
  const day = bakuYmd();
  const key = getGetHaulingDashboardQueryKey({ dateFrom: day, dateTo: day });
  const data = { items: [1] };
  const view = { day, language: "ru", data, kind: "hauling" };
  const response = { ...session, dashboardChoices: [view, { ...view, kind: "warehouse" }] };
  try {
    assert.deepEqual(receiveSession(qc, response, null, "ru"), session);
    receiveSession(qc, response, "picker", "az");
    receiveSession(qc, { ...response, dashboardChoices: [{ ...view, day: "2025-01-01" }] }, "picker", "ru");
    assert.equal(qc.getQueryCache().getAll().length, 0);
    for (const saved of [{ ...session, user: { id: 2, role: "manager" } }, { ...session, permissions: [] }]) {
      qc.setQueryData(getGetMeQueryKey(), saved);
      receiveSession(qc, response, "picker", "ru");
      assert.equal(qc.getQueryState(key), undefined);
    }
    qc.clear();
    receiveSession(qc, response, "picker", "ru");
    assert.equal(qc.getQueryCache().getAll().length, 1);
    assert.deepEqual(qc.getQueryData(key), data);
    qc.setQueryData(key, { newer: true });
    receiveSession(qc, response, "picker", "ru");
    assert.deepEqual(qc.getQueryData(key), { newer: true });
  } finally { qc.clear(); }
});

test("an unused pre-stream choice refreshes once while live, preserving figures during the read", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-12T20:01:00Z") });
  const client = new QueryClient();
  const day = bakuYmd();
  const session = client.setQueryData(getGetMeQueryKey(), {
    user: { id: 1, role: "admin" }, permissions: ["hauling.view"],
  } as AuthSession)!;
  const key = getGetHaulingDashboardQueryKey({});
  receiveSession(client, {
    ...session, dashboardChoices: [{ day, kind: "hauling", language: "az", data: { n: 1 } }],
  }, "transport", "az");
  let finish!: () => void;
  const fetch = t.mock.method(globalThis, "fetch", () => new Promise<Response>(resolve => {
    finish = () => resolve(Response.json({ n: 2 }));
  }));
  const stop = prepareFirstVisits(client, session, ["hauling"], () => true, () => true);
  try {
    t.mock.timers.tick(1000);
    assert.equal(fetch.mock.callCount(), 0);
    t.mock.timers.tick(300);
    assert.equal(fetch.mock.callCount(), 1);
    assert.deepEqual(client.getQueryData(key), { n: 1 });
    finish();
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(5000);
    assert.deepEqual(client.getQueryData(key), { n: 2 });
    assert.equal(fetch.mock.callCount(), 1);
  } finally { stop(); client.clear(); }
});
