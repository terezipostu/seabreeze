import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { requestApiStop } from "./shutdown-utils.mjs";

function child() {
  return Object.assign(new EventEmitter(), {
    pid: 1234, exitCode: null, signalCode: null, connected: true,
    sent: [], send(message, callback) { this.sent.push(message); callback(); },
  });
}

test("owned API receives IPC and exits normally without force", async () => {
  const c = child();
  let forced = false;
  const stop = requestApiStop(c, { timeoutMs: 1000, force: () => { forced = true; } });
  assert.deepEqual(c.sent, ["seabreeze:shutdown"]);
  c.emit("exit", 0, null);
  assert.deepEqual(await stop, { code: 0, signal: null, forced: false });
  assert.equal(forced, false);
});

test("timeout is not success and invokes only the provided fallback", async () => {
  const c = child();
  let forced = 0;
  const result = await requestApiStop(c, { timeoutMs: 20, force: () => { forced++; c.emit("exit", 0, null); } });
  assert.deepEqual(result, { code: null, signal: null, forced: true });
  assert.equal(forced, 1);
});

test("disconnected child is given time to drain", async () => {
  const c = child();
  c.connected = false;
  const stop = requestApiStop(c, { timeoutMs: 1000, force: () => assert.fail("forced") });
  c.emit("exit", 1, null);
  assert.deepEqual(await stop, { code: 1, signal: null, forced: false });
  assert.deepEqual(c.sent, []);
});

test("already exited API preserves its exit code", async () => {
  const c = child(); c.exitCode = 1;
  assert.deepEqual(await requestApiStop(c, { force: () => assert.fail("forced") }), { code: 1, signal: null, forced: false });
});

test("real isolated Node child receives cooperative IPC and exits", async () => {
  const c = spawn(process.execPath, ["-e", "process.on('message', msg => { if (msg === 'seabreeze:shutdown') setTimeout(() => process.exit(0), 20) })"], {
    stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true, shell: false,
  });
  try {
    await new Promise((resolve, reject) => { c.once("spawn", resolve); c.once("error", reject); });
    const result = await requestApiStop(c, { timeoutMs: 5000, force: () => c.kill() });
    assert.deepEqual(result, { code: 0, signal: null, forced: false });
  } finally {
    if (c.exitCode === null && c.signalCode === null) c.kill();
  }
});
