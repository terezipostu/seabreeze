import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { prepareOfflinePages } from "./offline-pages";

function schedule(t: TestContext, hasIdle = true) {
  const tasks = new Map<number, () => void>();
  let id = 0;
  const add = (callback: () => void) => { tasks.set(++id, callback); return id; };
  const remove = (handle: number) => tasks.delete(handle);
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    setTimeout: add, clearTimeout: remove,
    requestIdleCallback: hasIdle ? add : undefined, cancelIdleCallback: remove,
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  });
  return {
    pending: () => tasks.size,
    run(handle: number) {
      const task = tasks.get(handle);
      assert.ok(task);
      tasks.delete(handle);
      task();
    },
  };
}

test("each offline import gets a separate idle slot and the next waits for settlement", async t => {
  const clock = schedule(t);
  const paths: string[] = [];
  let finish!: () => void;
  prepareOfflinePages(true, path => {
    paths.push(path);
    if (paths.length === 1) return new Promise<void>(resolve => { finish = resolve; });
    if (paths.length === 2) return Promise.reject(new Error("offline"));
  });
  clock.run(2);
  assert.deepEqual(paths, ["/records/new"]);
  assert.equal(clock.pending(), 1);
  finish();
  await Promise.resolve();
  clock.run(3);
  await Promise.resolve();
  clock.run(4);
  assert.deepEqual(paths, ["/records/new", "/on-site", "/waiting"]);
  assert.equal(clock.pending(), 0);
});

test("a hung import cannot hold the remaining offline routes past their deadline", async t => {
  const clock = schedule(t);
  const paths: string[] = [];
  let finish!: () => void;
  prepareOfflinePages(false, path => {
    paths.push(path);
    if (paths.length === 1) return new Promise<void>(resolve => { finish = resolve; });
  });
  clock.run(2);
  clock.run(1);
  finish();
  await Promise.resolve();
  assert.deepEqual(paths, ["/on-site", "/waiting"]);
  assert.equal(clock.pending(), 0);
});

test("switching away during an import cancels unstarted work", async t => {
  const clock = schedule(t);
  let calls = 0;
  const cancel = prepareOfflinePages(true, async () => { ++calls; });
  clock.run(2);
  cancel();
  await Promise.resolve();
  assert.equal(clock.pending(), 0);
  assert.equal(calls, 1);
});

test("without idle scheduling the fallback respects registration permission", t => {
  const clock = schedule(t, false);
  const paths: string[] = [];
  prepareOfflinePages(false, path => { paths.push(path); });
  clock.run(1);
  assert.deepEqual(paths, ["/on-site", "/waiting"]);
});
