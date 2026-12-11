import { test } from "node:test";
import assert from "node:assert/strict";
import { createHealthProbe } from "./health-probe";

test("concurrent readiness checks share one SQL operation but later calls check again", async () => {
  let calls = 0;
  const probe = createHealthProbe(async () => { calls++; });
  const a = probe();
  const b = probe();
  assert.equal(a, b);
  assert.deepEqual(await Promise.all([a, b]), [true, true]);
  assert.equal(calls, 1);
  assert.equal(await probe(), true);
  assert.equal(calls, 2);
});
test("database failures are not reported as ready; later calls recover", async () => {
  let calls = 0;
  const probe = createHealthProbe(async () => { if (++calls === 1) throw new Error("test"); });
  assert.equal(await probe(), false);
  assert.equal(await probe(), true);
  assert.equal(calls, 2);
});
test("timed out checks do not create more queued queries while the driver is busy", async () => {
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const probe = createHealthProbe(async () => { calls++; await gate; }, 10);
  assert.equal(await probe(), false);
  assert.equal(await probe(), false);
  assert.equal(calls, 1);
  release();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(await probe(), true);
  assert.equal(calls, 2);
});
