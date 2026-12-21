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

import { routeModulePath } from "./route-resource";

test("navigation warms registered detail modules once, without retaining search or record identity", () => {
  const known = new Set(["/","/records","/records/new","/records/:id","/records/:id/receipt","/drivers/:id","/vehicles/:id","/waiting/:key"]);
  for(const [href,expected] of [
    ["/","/"],["/records?filter=abc","/records"],["/records/new","/records/new"],
    ["/records/7678?tab=history","/records/:id"],["/records/12/receipt/#copy","/records/:id/receipt"],
    ["/drivers/9","/drivers/:id"],["/vehicles/39","/vehicles/:id"],["/waiting/a-3","/waiting/:key"]
  ] as const) assert.equal(routeModulePath(href,known),expected);
  for(const href of ["//example.org/records/1","/records/0","/unknown/1","/records/1/manage","/vehicles/4/receipt","/waiting/"])
    assert.equal(routeModulePath(href,known),undefined);
});
