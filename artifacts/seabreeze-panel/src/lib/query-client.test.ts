import { test } from "node:test";
import assert from "node:assert/strict";
import { QueryObserver } from "@tanstack/react-query";
import { queryClient } from "./query-client";

test("read-only summaries reuse the same filters and refresh after invalidation", async () => {
  let n = 0;
  for (const endpoint of ["/api/dashboard/summary", "/api/dashboard/construction", "/api/dashboard/shift", "/api/hauling/dashboard", "/api/cargo/overview", "/api/notices/current"]) {
    const key = [endpoint, { from: "2026-12-13", page: 1 }];
    const load = (queryKey = key) => queryClient.fetchQuery({ queryKey, queryFn: async () => ++n });
    const first = await load();
    assert.equal(await load(), first);
    assert.equal(await load([endpoint, { from: "2026-12-13", page: 2 }]), first + 1);
    await queryClient.invalidateQueries({ queryKey: [endpoint] });
    assert.equal(await load(), first + 2);
  }
  queryClient.clear();
});

test("stale numbers stay visible during refresh, never across a session clear", async () => {
  const key = ["/api/dashboard/summary", { dateFrom: "2026-12-12" }];
  queryClient.setQueryData(key, 13, { updatedAt: Date.now() - 5000 });
  const observer = new QueryObserver(queryClient, { queryKey: key, queryFn: async () => 14 });
  const unsubscribe = observer.subscribe(() => {});
  assert.equal(observer.getCurrentResult().data, 13);
  assert.equal(observer.getCurrentResult().isFetching, true);
  await observer.refetch();
  assert.equal(observer.getCurrentResult().data, 14);
  unsubscribe();
  queryClient.clear();
  assert.equal(queryClient.getQueryData(key), undefined);
  for (const endpoint of ["/api/auth/me", "/api/bot/requests", "/api/cargo", "/api/records"]) {
    assert.equal(queryClient.getQueryDefaults([endpoint]).staleTime, undefined);
  }
});

test("badge counts reuse a rapid remount but explicit updates and expiry still win", async () => {
  try {
    for (const endpoint of ["/api/bot/requests/count", "/api/cargo/count", "/api/devices/count"]) {
      const queryKey = [endpoint];
      let count = 0;
      const load = () => queryClient.fetchQuery({ queryKey, queryFn: async () => ++count });
      assert.equal(await load(), 1);
      assert.equal(await load(), 1);
      await queryClient.invalidateQueries({ queryKey });
      assert.equal(await load(), 2);
      queryClient.setQueryData(queryKey, 2, { updatedAt: Date.now() - 2100 });
      assert.equal(await load(), 3);
      assert.equal(queryClient.getQueryDefaults([endpoint.replace("/count", "")]).staleTime, undefined);
    }
  } finally {
    queryClient.clear();
  }
});
