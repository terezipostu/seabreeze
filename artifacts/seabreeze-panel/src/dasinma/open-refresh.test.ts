import assert from "node:assert/strict";
import test from "node:test";
import { refreshOnOpen, remainingChecks } from "./open-refresh";

test("rapid re-entry shares work only within the same session, measured from dispatch", async () => {
  const session = {};
  let clock = 100;
  const now = () => clock;
  let calls = 0;
  const start = async () => { calls++; return { started: true }; };
  const pending = refreshOnOpen(session, start, now);
  clock += 500;
  assert.equal(refreshOnOpen(session, start, now), pending);
  assert.equal(await pending, 600);
  assert.equal(await refreshOnOpen({}, start, now), 600);
  clock = 60_099;
  assert.equal(await refreshOnOpen(session, start, now), 600);
  assert.equal(calls, 2);
  clock++;
  assert.equal(await refreshOnOpen(session, start, now), 60_100);
  assert.equal(calls, 3);
});

test("an ineligible attempt or a failed connection allows another opening immediately", async () => {
  const session = {};
  assert.equal(await refreshOnOpen(session, async () => ({ started: false })), null);
  assert.equal(await refreshOnOpen(session, async () => { throw new Error("offline"); }), null);
  assert.equal(typeof await refreshOnOpen(session, async () => ({ started: true })), "number");
});

test("a late refusal cannot discard a newer successful check", async () => {
  let refuse!: (value: { started: boolean }) => void;
  const session = {};
  const old = refreshOnOpen(session, () => new Promise(resolve => { refuse = resolve; }), () => 0);
  const recent = refreshOnOpen(session, async () => ({ started: true }), () => 61_000);
  assert.equal(await recent, 61_000);
  refuse({ started: false });
  assert.equal(await old, null);
  assert.equal(refreshOnOpen(session, async () => ({ started: false }), () => 62_000), recent);
});

test("a remount keeps only outstanding fallback reads at their original deadlines", () => {
  assert.deepEqual(remainingChecks(1_000, 1_000), [8_000, 30_000]);
  assert.deepEqual(remainingChecks(1_000, 2_000), [7_000, 29_000]);
  assert.deepEqual(remainingChecks(1_000, 9_000), [22_000]);
  assert.deepEqual(remainingChecks(1_000, 31_000), []);
});
