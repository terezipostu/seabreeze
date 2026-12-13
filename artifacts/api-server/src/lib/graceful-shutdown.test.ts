import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ShutdownWork } from "./shutdown-work";
import { createGracefulShutdown } from "./graceful-shutdown";

function latch() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

async function listening(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test("shutdown waits for HTTP and tracked jobs before closing the pool, and is idempotent", async () => {
  const work = new ShutdownWork();
  const entered = latch(), response = latch(), background = latch();
  const order: string[] = [];
  const server = createServer((_req, res) => {
    entered.release();
    void response.promise.then(() => { order.push("http"); res.end("ok"); });
  });
  const url = await listening(server);
  const request = fetch(url);
  await entered.promise;
  void work.track(background.promise.then(() => { order.push("background"); }));
  const stop = createGracefulShutdown({
    server, work, stopSchedulers: () => { order.push("stop"); },
    closeDatabase: async () => { order.push("pool"); },
    timeoutMs: 5000,
  });
  const first = stop();
  assert.equal(stop(), first);
  assert.equal(work.draining, true);
  assert.deepEqual(order, ["stop"]);
  response.release();
  assert.equal(await (await request).text(), "ok");
  assert.deepEqual(order, ["stop", "http"]);
  background.release();
  assert.equal(await first, "complete");
  assert.deepEqual(order, ["stop", "http", "background", "pool"]);
});

test("tracking drains work created by a settling job and observes errors without changing results", async () => {
  const work = new ShutdownWork();
  const first = latch(), second = latch();
  void work.track(first.promise.then(() => { void work.track(second.promise); }));
  const rejected = work.track(Promise.reject(new Error("expected")));
  await assert.rejects(rejected, /expected/);
  let done = false;
  const idle = work.idle().then(() => { done = true; });
  first.release();
  await first.promise;
  assert.equal(done, false);
  second.release();
  await idle;
  assert.equal(done, true);
});

test("deadline refuses a false success and does not close the pool under an unfinished tracked job", async () => {
  const work = new ShutdownWork(), job = latch();
  const server = createServer();
  await listening(server);
  void work.track(job.promise);
  let poolClosed = false;
  const stop = createGracefulShutdown({
    server, work, stopSchedulers: () => {},
    closeDatabase: async () => { poolClosed = true; },
    timeoutMs: 25,
  });
  assert.equal(await stop(), "timeout");
  assert.equal(poolClosed, false);
  job.release();
  await work.idle();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(poolClosed, false);
});

test("database close errors are reported as incomplete", async () => {
  const work = new ShutdownWork();
  const server = createServer();
  await listening(server);
  const stop = createGracefulShutdown({
    server, work, stopSchedulers: () => {},
    closeDatabase: async () => { throw new Error("close failed"); },
    timeoutMs: 1000,
  });
  assert.equal(await stop(), "error");
});
