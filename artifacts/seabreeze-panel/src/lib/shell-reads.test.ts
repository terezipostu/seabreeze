import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";
import { getGetCurrentNoticeQueryKey, getGetMetaQueryKey, getListOnSiteVehiclesQueryKey } from "@workspace/api-client-react";
import { retainShellReads } from "./shell-reads";
import { createLiveRefresh } from "./live-updates";
import { navigationKey } from "./scale-navigation";

function screen(client: QueryClient, queryKey: QueryKey) {
  let resolve!: (value: number) => void;
  let calls = 0;
  const signals: AbortSignal[] = [];
  const open = () => new QueryObserver(client, {
    queryKey, staleTime: 2000, meta: { departmentBadge: true },
    queryFn: ({ signal }) => {
      calls++;
      signals.push(signal);
      return new Promise<number>(done => { resolve = done; });
    },
  }).subscribe(() => {});
  return { open, signals, calls: () => calls, finish: () => resolve(42) };
}

test("a hidden shell starts no reads and a quick return shares a pending request", async () => {
  const client = new QueryClient();
  const release = retainShellReads(client, 5, "admin", true);
  try {
    assert.equal(client.isFetching(), 0);
    for (const key of [getGetCurrentNoticeQueryKey(), getGetMetaQueryKey(), getListOnSiteVehiclesQueryKey(), [...navigationKey, 5, "admin"]]) {
      const view = screen(client, key);
      const leave = view.open();
      assert.equal(view.calls(), 1);
      leave();
      assert.equal(view.signals[0]?.aborted, false);
      const leaveAgain = view.open();
      assert.equal(view.calls(), 1);
      view.finish();
      await client.getQueryCache().find({ queryKey: key })?.promise;
      assert.equal(client.getQueryData(key), 42);
      leaveAgain();
      await client.invalidateQueries({ queryKey: key });
      assert.equal(view.calls(), 1);
      const final = view.open();
      assert.equal(view.calls(), 2);
      final();
    }
    assert.equal(client.getQueryCache().findAll({ type: "active" }).length, 0);
  } finally { release(); client.clear(); }
});

test("sign-out cancels an unfinished read, and a late reply cannot refill the cache", async () => {
  const client = new QueryClient();
  const key = getListOnSiteVehiclesQueryKey();
  const view = screen(client, key);
  const leave = view.open();
  const release = retainShellReads(client, 5, "admin", true);
  try {
    assert.equal(client.getQueryCache().find({ queryKey: key })?.meta?.departmentBadge, true);
    leave();
    await client.cancelQueries();
    assert.equal(view.signals[0]?.aborted, true);
    client.clear();
    view.finish();
    await Promise.resolve();
    assert.equal(client.getQueryData(key), undefined);
  } finally { release(); client.clear(); }
});

test("only this account's shell reads survive, and releasing the shell cancels pending work", () => {
  const client = new QueryClient();
  const release = retainShellReads(client, 5, "admin", false);
  for (const key of [getListOnSiteVehiclesQueryKey(), [...navigationKey, 6, "admin"], [...navigationKey, 5, "manager"], ["/api/records"], ["/api/dashboard/summary"]]) {
    const view = screen(client, key);
    view.open()();
    assert.equal(view.signals[0]?.aborted, true);
  }
  const notice = screen(client, getGetCurrentNoticeQueryKey());
  notice.open()();
  assert.equal(notice.signals[0]?.aborted, false);
  release();
  assert.equal(notice.signals[0]?.aborted, true);
  client.clear();
});

test("a live change during a retained read forces a fresh result on return", async () => {
  const client = new QueryClient();
  const key = getListOnSiteVehiclesQueryKey();
  const release = retainShellReads(client, 5, "admin", true);
  const changes = createLiveRefresh(client);
  try {
    const view = screen(client, key);
    view.open()();
    changes.refresh(["scale"]);
    view.finish();
    await client.getQueryCache().find({ queryKey: key })?.promise;
    await Promise.resolve();
    assert.equal(client.getQueryState(key)?.isInvalidated, true);
    assert.equal(view.calls(), 1);
    const leave = view.open();
    assert.equal(view.calls(), 2);
    leave();
  } finally {
    changes.dispose();
    release();
    client.clear();
  }
});
