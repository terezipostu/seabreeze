import assert from "node:assert/strict";
import { test } from "node:test";
import { onlineManager, QueryClient } from "@tanstack/react-query";
import { getGetDashboardSummaryQueryKey, getGetHaulingDashboardQueryKey } from "@workspace/api-client-react";
import { startDashboardRead, overviewQuery, shiftQuery } from "./department-queries";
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
