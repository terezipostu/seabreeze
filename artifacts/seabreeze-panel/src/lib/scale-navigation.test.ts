import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { navigationKey, refreshNavigation, removePendingRequest } from "./scale-navigation";

test("a saved decision updates only this user's pending counter, never a hidden value", () => {
  const client = new QueryClient();
  const a = [...navigationKey, 1, "admin"];
  const b = [...navigationKey, 2, "admin"];
  const c = [...navigationKey, 1, "restricted"];
  const initial = { requests: 1, corrections: 3, devices: 5, cargo: 7 };
  client.setQueryData(a, initial);
  client.setQueryData(b, initial);
  client.setQueryData(c, { ...initial, requests: null });
  removePendingRequest(client, 1);
  removePendingRequest(client, 1);
  assert.deepEqual(client.getQueryData(a), { ...initial, requests: 0 });
  assert.deepEqual(client.getQueryData(b), initial);
  assert.deepEqual(client.getQueryData(c), { ...initial, requests: null });
  refreshNavigation(client);
  assert.equal(client.getQueryState(a)?.isInvalidated, true);
  client.clear();
});
