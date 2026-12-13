import test from "node:test";
import assert from "node:assert/strict";
import { sharedRead, forgetSharedReads } from "./shared-read";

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
