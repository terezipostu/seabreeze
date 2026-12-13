import test from "node:test";
import assert from "node:assert/strict";
import { sharedRead, forgetSharedReads, prepareSummary, readSummary } from "./shared-read";

test("only overlapping reads in the same scope are shared and errors are evicted", async () => {
  let n = 0;
  const read = (scope = "a") => sharedRead(["test", scope], async () => ++n);
  assert.deepEqual(await Promise.all([read(), read(), read("b")]), [1, 1, 2]);
  const previous = read();
  forgetSharedReads();
  assert.deepEqual(await Promise.all([previous, read(), read()]), [3, 4, 4]);
  await assert.rejects(sharedRead(["test", "a"], async () => { throw Error("retry"); }));
  assert.equal(await read(), 5);
});

test("ready summaries are scoped to one session, exact filters and one use", async () => {
  forgetSharedReads();
  let n = 0;
  const task = { key: ["shift", 42, "today"], run: async () => ++n };
  prepareSummary("s1", task);
  prepareSummary("s1", task);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await readSummary("s2", task), 2);
  assert.equal(await readSummary("s1", { ...task, key: ["shift", 42, "yesterday"] }), 3);
  assert.equal(await readSummary("s1", task), 1);
  assert.equal(await readSummary("s1", task), 4);
});

test("a write discards outstanding preparation and failures do not poison a later read", async () => {
  forgetSharedReads();
  let n = 0;
  const task = { key: ["test"], run: async () => ++n };
  prepareSummary("s", task);
  forgetSharedReads();
  assert.equal(await readSummary("s", task), 2);
  prepareSummary("s", { ...task, run: async () => { throw Error("unavailable"); } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await readSummary("s", task), 3);
});
