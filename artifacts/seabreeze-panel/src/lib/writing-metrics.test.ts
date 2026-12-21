import assert from "node:assert/strict";
import test from "node:test";
import { localShare } from "./writing/metrics";

test("no share is claimed for empty or inconsistent source counts", () => {
  assert.equal(localShare({ total: 0, local: 0, learned: 0, external: 0 }), null);
  assert.equal(localShare({ total: 2, local: 2, learned: 1, external: 0 }), null);
  assert.equal(localShare({ total: 2, local: 2, learned: 1, external: -1 }), null);
});

test("local and dictionary applications use only all applied corrections as denominator", () => {
  const data = { total: 500, local: 350, learned: 125, external: 25, undo: 7, requests: 81 };
  assert.deepEqual(localShare(data), { count: 475, total: 500, percent: 95, smallSample: false });
  assert.equal(localShare({ ...data, learned: 145, external: 5 })?.percent, 99);
  assert.equal(localShare({ ...data, learned: 150, external: 0 })?.percent, 100);
  assert.equal(localShare({ ...data, learned: 0, local: 0, external: 500 })?.percent, 0);
});

test("sample warning uses the size of a single correction's contribution", () => {
  for (const total of [1, 99, 100, 101]) {
    const result = localShare({ total, local: total, learned: 0, external: 0 });
    assert.equal(result?.smallSample, total < 100);
  }
});
