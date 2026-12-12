import { test } from "node:test";
import assert from "node:assert/strict";
import { routeResource } from "./route-resource";

test("intent and navigation share one load, followed by a synchronous read", async () => {
  let calls = 0;
  const page = routeResource(async () => ++calls);
  assert.equal(page.current(), undefined);
  const intent = page.load();
  assert.equal(page.load(), intent);
  await intent;
  assert.equal(page.current(), 1);
  assert.equal(await page.load(), 1);
  assert.equal(calls, 1);
});

test("a failed prefetch does not prevent a later navigation", async () => {
  let calls = 0;
  const page = routeResource(async () => {
    if (++calls === 1) throw new Error("offline");
    return "loaded";
  });
  await assert.rejects(page.load(), /offline/);
  assert.equal(page.current(), undefined);
  assert.equal(await page.load(), "loaded");
  assert.equal(page.current(), "loaded");
});
