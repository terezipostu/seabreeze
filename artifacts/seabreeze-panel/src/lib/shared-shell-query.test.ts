import { test } from "node:test";
import assert from "node:assert/strict";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { sharedShellQueryOptions } from "./shared-shell-query";

test("cached shared page does not refetch on mount, still sees invalidation and manual refresh", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const queryKey = ["shared-test"];
  let calls = 0;
  const queryFn = async () => ++calls;
  await client.fetchQuery({ queryKey, queryFn });
  const page = new QueryObserver(client, { queryKey, queryFn, ...sharedShellQueryOptions });
  const unsubscribe = page.subscribe(() => {});
  try {
    assert.equal(calls, 1);
    assert.equal(page.getCurrentResult().data, 1);
    await client.invalidateQueries({ queryKey });
    assert.equal(calls, 2);
    assert.equal(page.getCurrentResult().data, 2);
    await page.refetch();
    assert.equal(page.getCurrentResult().data, 3);
  } finally { unsubscribe(); client.clear(); }
});
test("uncached shared page still fetches initially", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  let calls = 0;
  const page = new QueryObserver(client, { queryKey: ["empty-test"], queryFn: async () => ++calls, ...sharedShellQueryOptions });
  const unsubscribe = page.subscribe(() => {});
  try {
    await page.refetch({ cancelRefetch: false });
    assert.equal(calls, 1);
    assert.equal(page.getCurrentResult().data, 1);
  } finally { unsubscribe(); client.clear(); }
});
