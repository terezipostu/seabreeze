import test from "node:test";
import assert from "node:assert/strict";
import { entryHint, overviewHint, screenHint } from "./entry-hint";

test("only the chooser or the matching summary asks for an entry read", () => {
  assert.equal(entryHint(null, "/"), "picker");
  assert.equal(entryHint("scale", "/"), "scale");
  assert.equal(entryHint("hauling", "/dasinma/"), "hauling");
  assert.equal(entryHint("warehouse", "/anbar"), "warehouse");
  assert.equal(entryHint("hauling", "/dasinma/cekler"), undefined);
  assert.equal(entryHint("scale", "/records"), undefined);
  assert.equal(entryHint("warehouse", "/"), undefined);
  assert.equal(entryHint("transport", "/neqliyyat"), undefined);
});

test("an early view is limited to the chooser and exact department homes", () => {
  assert.equal(overviewHint(null, "/"), "picker");
  assert.equal(overviewHint(null, "/records"), undefined);
  assert.equal(overviewHint("transport", "/neqliyyat/"), "transport");
  assert.equal(overviewHint("transport", "/neqliyyat/texnika"), undefined);
  assert.equal(overviewHint("scale", "/"), "scale");
  assert.equal(overviewHint("hauling", "/dasinma"), "hauling");
  assert.equal(overviewHint("warehouse", "/anbar"), "warehouse");
  assert.equal(overviewHint("warehouse", "/dasinma"), undefined);
});

test("a new tab chooses code from the session result without consuming it", async () => {
  const { signal } = new AbortController();
  const session = { user: { id: 7 } };
  const success = Promise.resolve(session);
  assert.equal(await screenHint(success, signal), "panel");
  assert.equal(await success, session);
  for (const status of [401, 403, 503]) {
    const error = Object.assign(new Error("unavailable"), { status });
    const response = Promise.reject(error);
    assert.equal(await screenHint(response, signal), status === 503 ? undefined : "login");
    await assert.rejects(response, error);
  }
  assert.equal(await screenHint(Promise.reject(new TypeError("offline")), signal), undefined);
});

test("discarding a session cancels hints even if a response is already queued", async () => {
  const controller = new AbortController();
  const success = screenHint(Promise.resolve({}), controller.signal);
  const denied = screenHint(Promise.reject({ status: 401 }), controller.signal);
  controller.abort();
  assert.equal(await success, undefined);
  assert.equal(await denied, undefined);
});
