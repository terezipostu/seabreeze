import { strict as assert } from "node:assert";
import test from "node:test";
import { NetWatch } from "./net";

test("first session can replace a single connectivity probe, never a recovery check", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const win = new EventTarget();
  const doc = new EventTarget();
  Object.assign(globalThis, { window: win, document: doc });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const probe = t.mock.method(globalThis, "fetch", async () => Response.json({ status: "ok" }));
  const watch = new NetWatch();
  watch.start("/api/healthz", Promise.resolve(true));
  await Promise.resolve();
  t.mock.timers.tick(19_999);
  assert.equal(probe.mock.callCount(), 0);
  t.mock.timers.tick(1);
  await watch.check();
  assert.equal(probe.mock.callCount(), 1);
  win.dispatchEvent(new Event("offline"));
  assert.equal(watch.isOnline(), false);
  win.dispatchEvent(new Event("online"));
  assert.equal(await watch.check(), true);
  assert.equal(probe.mock.callCount(), 2);

  const slow = new NetWatch();
  let finish!: (ok: boolean) => void;
  slow.start("/api/healthz", new Promise(resolve => { finish = resolve; }));
  t.mock.timers.tick(450);
  assert.equal(probe.mock.callCount(), 3);
  await slow.check();
  win.dispatchEvent(new Event("offline"));
  finish(true);
  await Promise.resolve();
  assert.equal(slow.isOnline(), false);

  for (const result of [undefined, Promise.resolve(false), Promise.reject(new Error("offline"))]) {
    const next = new NetWatch();
    const calls = probe.mock.callCount();
    next.start("/api/healthz", result);
    await Promise.resolve();
    assert.equal(probe.mock.callCount(), calls + 1);
    await next.check();
  }
});
