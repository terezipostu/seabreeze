import assert from "node:assert/strict";
import { test } from "node:test";
import { firstConnection } from "./first-connection";

function fixture() {
  let connect!: (client: { release(): void }) => void;
  let fail!: () => void;
  let releases = 0;
  const pool = {
    idleCount: 0, waitingCount: 0,
    connect: () => new Promise<{ release(): void }>((resolve, reject) => {
      connect = resolve;
      fail = () => reject(new Error("offline"));
    }),
  };
  return {
    pool, releases: () => releases, fail: () => fail(),
    finish: () => connect({ release: () => { releases++; } }),
  };
}

test("only one early session joins the opening client, which is immediately released", async () => {
  const f = fixture();
  const warm = firstConnection();
  assert.equal(warm.take(), undefined);
  const work = warm.prepare(f.pool);
  const first = warm.take();
  assert.ok(first);
  assert.equal(warm.take(), undefined);
  f.finish();
  await first;
  assert.equal(f.releases(), 1);
  await work;
  assert.equal(warm.take(), undefined);
});

test("a warm, busy or already prepared pool does not delay a restore", async () => {
  for (const state of ["idleCount", "waitingCount", "complete"] as const) {
    const f = fixture();
    const warm = firstConnection();
    const work = warm.prepare(f.pool);
    if (state === "complete") {
      f.finish();
      await work;
    } else {
      f.pool[state] = 1;
    }
    assert.equal(warm.take(), undefined);
    if (state !== "complete") f.finish();
    await work;
    assert.equal(f.releases(), 1);
  }
});

test("connection failure is optional, and a late client is released after timeout", async () => {
  for (const fails of [true, false]) {
    const f = fixture();
    const warm = firstConnection(1);
    const work = warm.prepare(f.pool);
    const joined = warm.take();
    assert.ok(joined);
    if (fails) f.fail();
    await joined;
    assert.equal(f.releases(), 0);
    if (!fails) f.finish();
    await work;
    assert.equal(f.releases(), fails ? 0 : 1);
  }
});
