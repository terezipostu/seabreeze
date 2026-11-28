/*
 * The receipt numbers a browser gives out on its own, worked out by hand.
 *
 * The server set the block 101…103 aside for this browser: three numbers.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { addRange, counterOf, emptyPool, formatReceiptNo, giveBack, poolLeft, takeNumber, type Pool } from "./pool";

const take = (p: Pool) => {
  const got = takeNumber(p);
  assert.ok(got, "a number was expected");
  return got;
};

describe("receipt number pool", () => {
  test("an empty pool gives nothing", () => {
    assert.equal(takeNumber(emptyPool()), null);
    assert.equal(poolLeft(emptyPool()), 0);
  });

  test("a block is given out smallest first, each number once", () => {
    let p = addRange(emptyPool(), { from: 101, to: 103 });
    assert.equal(poolLeft(p), 3);
    const got: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t = take(p);
      got.push(t.counter);
      p = t.pool;
    }
    assert.deepEqual(got, [101, 102, 103]);
    assert.equal(poolLeft(p), 0);
    assert.equal(takeNumber(p), null);
  });

  test("a second block is used after the first", () => {
    let p = addRange(addRange(emptyPool(), { from: 1, to: 2 }), { from: 10, to: 11 });
    assert.equal(poolLeft(p), 4);
    const got: number[] = [];
    for (let i = 0; i < 4; i++) {
      const t = take(p);
      got.push(t.counter);
      p = t.pool;
    }
    assert.deepEqual(got, [1, 2, 10, 11]);
  });

  test("a number given back is the next one used", () => {
    let p = addRange(emptyPool(), { from: 101, to: 103 });
    p = take(p).pool; // 101
    p = take(p).pool; // 102
    p = giveBack(p, 101);
    assert.equal(poolLeft(p), 2); // 101 and 103
    const a = take(p);
    assert.equal(a.counter, 101);
    assert.equal(take(a.pool).counter, 103);
  });

  test("a number is never held twice", () => {
    const p = addRange(emptyPool(), { from: 101, to: 103 });
    // 102 has not been given out: it is still in the block.
    assert.equal(giveBack(p, 102), p);
    const once = giveBack(take(p).pool, 101);
    assert.equal(giveBack(once, 101), once);
    assert.equal(poolLeft(once), 3);
  });

  test("a block that overlaps what is held is not taken", () => {
    const p = addRange(emptyPool(), { from: 101, to: 103 });
    assert.equal(addRange(p, { from: 103, to: 110 }), p);
    assert.equal(addRange(p, { from: 90, to: 101 }), p);
    const afterOne = giveBack(take(p).pool, 101); // free: 101, block: 102…103
    assert.equal(addRange(afterOne, { from: 100, to: 101 }), afterOne);
    assert.equal(poolLeft(addRange(p, { from: 104, to: 105 })), 5);
  });

  test("a block that is not a block is not taken", () => {
    const p = emptyPool();
    assert.equal(addRange(p, { from: 5, to: 4 }), p);
    assert.equal(addRange(p, { from: 0, to: 4 }), p);
    assert.equal(addRange(p, { from: 1.5, to: 4 }), p);
  });
});

describe("receipt number text", () => {
  test("the Baku year of the record and the number padded to six digits", () => {
    assert.equal(formatReceiptNo(123, new Date("2026-11-19T10:00:00Z")), "26-000123");
    assert.equal(formatReceiptNo(1234567, new Date("2026-11-19T10:00:00Z")), "26-1234567");
  });

  test("half past midnight in Baku on 1 January is already the new year", () => {
    // 31.12.2026 20:30 UTC = 01.01.2027 00:30 in Baku (UTC+4).
    assert.equal(formatReceiptNo(7, new Date("2026-12-31T20:30:00Z")), "27-000007");
    // 31.12.2026 19:59 UTC = 31.12.2026 23:59 in Baku.
    assert.equal(formatReceiptNo(7, new Date("2026-12-31T19:59:00Z")), "26-000007");
  });

  test("the number is read back out of the text", () => {
    assert.equal(counterOf("26-000123"), 123);
    assert.equal(counterOf("26-1234567"), 1234567);
    assert.equal(counterOf("26-123"), null);
    assert.equal(counterOf("123"), null);
  });
});
