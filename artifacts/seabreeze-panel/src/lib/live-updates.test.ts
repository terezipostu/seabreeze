import test from "node:test";
import assert from "node:assert/strict";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { readFreshness, affected, createLiveRefresh, liveInterval } from "./live-updates";

test("live hints select only their read models and fail back to polling", () => {
  assert.equal(liveInterval(5000)(), 5000);
  assert.ok(affected("/api/records/on-site", ["scale"]));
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

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));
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

test("live bursts finish slow reads and queue just one fresh read per affected active list", async () => {
  const client = new QueryClient();
  const updates = createLiveRefresh(client);
  const scale = slowList(client, "/api/records");
  const warehouse = slowList(client, "/api/warehouse/requests");
  const hauling = slowList(client, "/api/hauling/receipts");
  try {
    updates.refresh(["scale", "requests"]);
    for (let i = 0; i < 30; i++) updates.refresh(["scale"]);
    assert.equal(scale.reads.length, 1);
    assert.equal(scale.reads[0]!.signal.aborted, false);
    assert.equal(hauling.reads.length, 0);
    scale.reads[0]!.finish(1);
    await tick();
    assert.equal(client.getQueryData(scale.key), 1);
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

test("a pending refresh cannot restart a read after logout or a switch of department", async () => {
  const client = new QueryClient();
  const updates = createLiveRefresh(client);
  const oldList = slowList(client, "/api/hauling/receipts");
  updates.refresh(["hauling"]); updates.refresh(["hauling"]);
  oldList.unsubscribe();
  await tick();
  assert.equal(oldList.reads.length, 1);
  assert.equal(client.getQueryState(oldList.key)?.isInvalidated, true);
  client.clear();
  const newList = slowList(client, "/api/hauling/receipts");
  await tick();
  assert.equal(newList.reads.length, 0);
  updates.refresh(["hauling"]); updates.refresh(["hauling"]);
  updates.dispose();
  newList.reads[0]!.finish(1);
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
