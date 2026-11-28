/*
 * The operations kept on a computer, followed by hand.
 *
 * The browser holds the receipt numbers 501 and 502. The operator (user 4)
 * writes records on 19.11.2026, so their receipts are «26-000501» and
 * «26-000502»; a third record has no number to take.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { OfflineOperationResult, RecordInput, TripRecord } from "@workspace/api-client-react";
import {
  KEEP_APPLIED_MS, KEEP_CLOSED_MS, addExitOp, addPrintOp, addRecordOp, dropRefused, getDeviceKey, listOps, noteRefusal, numbersLeft, prune,
  rangeRequestKey, recordResult, storeRange,
} from "./queue";
import { memoryStorage } from "./storage";

const user = { id: 4, fullName: "Rəşad Əliyev" };
const at = new Date("2026-11-19T06:00:00Z");
const record: RecordInput = { operationType: "scale", plateNumber: "10-AB-123", lines: [] };
const exit = { exitAt: "2026-11-19T07:00:00.000Z" };
const HOUR = 3_600_000;

function keys(prefix = "key") {
  let n = 0;
  return () => `${prefix}-${String(++n).padStart(12, "0")}`;
}

const answer = (clientKey: string, state: OfflineOperationResult["state"], extra: Partial<OfflineOperationResult> = {}): OfflineOperationResult => ({
  clientKey, state, duplicate: false, recordId: null, receiptNo: null, reason: null, note: null, ...extra,
});

describe("kept operations", () => {
  test("the browser's key is made once", async () => {
    const s = memoryStorage();
    const makeKey = keys("device");
    assert.equal(await getDeviceKey(s, makeKey), "device-000000000001");
    assert.equal(await getDeviceKey(s, makeKey), "device-000000000001");
  });

  test("a request for numbers keeps its key until its answer is stored, and one answer is stored once", async () => {
    const s = memoryStorage();
    const makeKey = keys("ask");
    // The page is closed before the answer arrives: the next attempt asks with the same key.
    assert.equal(await rangeRequestKey(s, makeKey), "ask-000000000001");
    assert.equal(await rangeRequestKey(s, makeKey), "ask-000000000001");
    assert.equal(await storeRange(s, { from: 501, to: 700 }, "ask-000000000001"), 200);
    // The same answer arriving again (another tab asked with the same key) adds nothing…
    assert.equal(await storeRange(s, { from: 501, to: 700 }, "ask-000000000001"), 200);
    // …even after every number of the block has been given out here.
    for (let i = 0; i < 200; i++) await addRecordOp(s, { user, record, at, makeKey: keys(`r${i}`) });
    assert.equal(await numbersLeft(s), 0);
    const next = await rangeRequestKey(s, makeKey);
    assert.equal(next, "ask-000000000002");
    assert.equal(await storeRange(s, { from: 501, to: 700 }, "ask-000000000001"), 0);
    assert.equal(await storeRange(s, { from: 701, to: 900 }, next), 200);
  });

  test("without a number no record is kept", async () => {
    const s = memoryStorage();
    assert.equal(await addRecordOp(s, { user, record, at, makeKey: keys() }), null);
    assert.deepEqual(await listOps(s), []);
  });

  test("each record takes the next number; the third finds none", async () => {
    const s = memoryStorage();
    const makeKey = keys();
    assert.equal(await storeRange(s, { from: 501, to: 502 }), 2);
    const a = await addRecordOp(s, { user, record, at, makeKey });
    const b = await addRecordOp(s, { user, record, at, makeKey });
    const c = await addRecordOp(s, { user, record, at, makeKey });
    assert.equal(a?.receiptNo, "26-000501");
    assert.equal(b?.receiptNo, "26-000502");
    assert.equal(c, null);
    assert.equal(await numbersLeft(s), 0);
    assert.deepEqual((await listOps(s)).map((o) => [o.seq, o.kind, o.state, o.userId, o.userName, o.occurredAt]), [
      [1, "record", "pending", 4, "Rəşad Əliyev", "2026-11-19T06:00:00.000Z"],
      [2, "record", "pending", 4, "Rəşad Əliyev", "2026-11-19T06:00:00.000Z"],
    ]);
  });

  test("a record the server refused outright gives its number back", async () => {
    const s = memoryStorage();
    const makeKey = keys();
    await storeRange(s, { from: 501, to: 502 });
    const a = await addRecordOp(s, { user, record, at, makeKey });
    await addRecordOp(s, { user, record, at, makeKey });
    await dropRefused(s, a!.clientKey);
    assert.equal(await numbersLeft(s), 1);
    assert.deepEqual((await listOps(s)).map((o) => o.receiptNo), ["26-000502"]);
    const again = await addRecordOp(s, { user, record, at, makeKey });
    // The number is used again; the order number on this computer is not.
    assert.equal(again?.receiptNo, "26-000501");
    assert.equal(again?.seq, 3);
  });

  test("an operation the server has answered for is not dropped", async () => {
    const s = memoryStorage();
    const makeKey = keys();
    await storeRange(s, { from: 501, to: 502 });
    const a = await addRecordOp(s, { user, record, at, makeKey });
    await recordResult(s, a!.clientKey, answer(a!.clientKey, "applied", { recordId: 910 }), at);
    await dropRefused(s, a!.clientKey);
    assert.equal((await listOps(s)).length, 1);
    assert.equal(await numbersLeft(s), 1);
  });

  test("one exit per trip, until Admin closes it", async () => {
    const s = memoryStorage();
    const makeKey = keys();
    const target = { recordClientKey: "record-000000000001" };
    const first = await addExitOp(s, { user, target, exit, at, makeKey });
    assert.notEqual(first, "already");
    assert.equal(await addExitOp(s, { user, target, exit, at, makeKey }), "already");
    // The exit of another trip is not in the way.
    assert.notEqual(await addExitOp(s, { user, target: { recordClientKey: "record-000000000002" }, exit, at, makeKey }), "already");
    if (first === "already") return;
    await recordResult(s, first.clientKey, answer(first.clientKey, "closed", { reason: "Maşın ərazidə deyil", note: "Təkrar yazılıb" }), at);
    assert.notEqual(await addExitOp(s, { user, target, exit, at, makeKey }), "already");
  });

  test("an exit of a saved record carries the record it was made from", async () => {
    const s = memoryStorage();
    const about = { id: 77, plateNumber: "10AB123" } as TripRecord;
    const op = await addExitOp(s, { user, target: { recordId: 77, about }, exit, at, makeKey: keys() });
    assert.notEqual(op, "already");
    if (op === "already") return;
    assert.equal(op.recordId, 77);
    assert.equal(op.recordClientKey, undefined);
    assert.equal(op.about?.plateNumber, "10AB123");
    assert.equal(await addExitOp(s, { user, target: { recordId: 77, about }, exit, at, makeKey: keys("other") }), "already");
  });

  test("the server's answer is written on the operation", async () => {
    const s = memoryStorage();
    const makeKey = keys();
    await storeRange(s, { from: 501, to: 502 });
    const a = (await addRecordOp(s, { user, record, at, makeKey }))!;
    await noteRefusal(s, a.clientKey, "Bu əməliyyat üçün icazəniz yoxdur");
    assert.equal((await listOps(s))[0]!.lastError, "Bu əməliyyat üçün icazəniz yoxdur");

    const t1 = new Date("2026-11-19T08:00:00Z");
    // An answer of the earlier check stage («conflict») no longer parks the operation: it stays here and is sent again.
    const waiting = await recordResult(s, a.clientKey, answer(a.clientKey, "conflict", { reason: "Bağlantı yoxlanılmayıb" }), t1);
    assert.equal(waiting?.state, "pending");
    assert.equal(waiting?.lastError, "Bağlantı yoxlanılmayıb");
    assert.equal(waiting?.settledAt, null);

    const t2 = new Date("2026-11-19T09:00:00Z");
    const saved = await recordResult(s, a.clientKey, answer(a.clientKey, "applied", { recordId: 910, receiptNo: "26-000501" }), t2);
    assert.equal(saved?.state, "applied");
    assert.equal(saved?.serverRecordId, 910);
    assert.equal(saved?.reason, null);
    assert.equal(saved?.settledAt, "2026-11-19T09:00:00.000Z");
    assert.equal(saved?.receiptNo, "26-000501");

    // Asked again an hour later: still saved, and the moment it was saved does not move.
    const again = await recordResult(s, a.clientKey, answer(a.clientKey, "applied", { recordId: 910, duplicate: true }), new Date("2026-11-19T10:00:00Z"));
    assert.equal(again?.settledAt, "2026-11-19T09:00:00.000Z");

    assert.equal(await recordResult(s, "no-such-operation", answer("no-such-operation", "applied"), t2), null);
  });

  test("a trip is cleared only when all of it is settled and a day old", async () => {
    const s = memoryStorage();
    const makeKey = keys();
    await storeRange(s, { from: 501, to: 502 });
    const rec = (await addRecordOp(s, { user, record, at, makeKey }))!;
    const out = await addExitOp(s, { user, target: { recordClientKey: rec.clientKey }, exit, at, makeKey });
    const print = await addPrintOp(s, { user, target: { recordClientKey: rec.clientKey }, at, makeKey });
    assert.notEqual(out, "already");
    if (out === "already") return;

    const saved = new Date("2026-11-19T08:00:00Z");
    await recordResult(s, rec.clientKey, answer(rec.clientKey, "applied", { recordId: 910 }), saved);
    await recordResult(s, print.clientKey, answer(print.clientKey, "applied", { recordId: 910 }), saved);
    // The exit still waits: two days later nothing is cleared.
    assert.equal(await prune(s, new Date(saved.getTime() + 48 * HOUR)), 0);

    const exitSaved = new Date(saved.getTime() + HOUR); // 09:00
    await recordResult(s, out.clientKey, answer(out.clientKey, "applied", { recordId: 910 }), exitSaved);
    // 24 h are counted from the newest part of the trip (09:00), not from the record (08:00).
    assert.equal(await prune(s, new Date(saved.getTime() + KEEP_APPLIED_MS)), 0);
    assert.equal(await prune(s, new Date(exitSaved.getTime() + KEEP_APPLIED_MS)), 3);
    assert.deepEqual(await listOps(s), []);
  });

  test("what Admin closed stays for a week", async () => {
    const s = memoryStorage();
    const makeKey = keys();
    await storeRange(s, { from: 501, to: 502 });
    const rec = (await addRecordOp(s, { user, record, at, makeKey }))!;
    const closed = new Date("2026-11-19T08:00:00Z");
    await recordResult(s, rec.clientKey, answer(rec.clientKey, "closed", { reason: "Bağlantı yoxlanılmayıb", note: "Sınaq qeydi" }), closed);
    assert.equal(await prune(s, new Date(closed.getTime() + 6 * 24 * HOUR)), 0);
    assert.equal((await listOps(s))[0]!.note, "Sınaq qeydi");
    assert.equal(await prune(s, new Date(closed.getTime() + KEEP_CLOSED_MS)), 1);
  });

  test("operations on a saved record are cleared together, others stay", async () => {
    const s = memoryStorage();
    const makeKey = keys();
    const about = { id: 77 } as TripRecord;
    const a = await addPrintOp(s, { user, target: { recordId: 77, about }, at, makeKey });
    const b = await addPrintOp(s, { user, target: { recordId: 78, about: { id: 78 } as TripRecord }, at, makeKey });
    const saved = new Date("2026-11-19T08:00:00Z");
    await recordResult(s, a.clientKey, answer(a.clientKey, "applied", { recordId: 77 }), saved);
    assert.equal(await prune(s, new Date(saved.getTime() + KEEP_APPLIED_MS)), 1);
    assert.deepEqual((await listOps(s)).map((o) => o.clientKey), [b.clientKey]);
  });

  test("a change that fails leaves nothing behind", async () => {
    const s = memoryStorage();
    await storeRange(s, { from: 501, to: 502 });
    await assert.rejects(
      s.tx(async (tx) => {
        tx.kvSet("pool", { free: [], ranges: [] });
        throw new Error("the disk is full");
      }),
    );
    assert.equal(await numbersLeft(s), 2);
  });
});
