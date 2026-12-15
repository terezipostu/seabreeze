/*
 * Sending the kept operations, followed by hand against a stand-in server.
 *
 * The stand-in applies an operation once per clientKey, as the real one does:
 * a second arrival of the same key answers «duplicate» and writes nothing.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { OfflineOperation, OfflineOperationResult, RecordInput, TripRecord, RecordDetail } from "@workspace/api-client-react";
import { addExitOp, addPrintOp, addRecordOp, listOps, numbersLeft, recordResult, storeRange } from "./queue";
import { memoryStorage } from "./storage";
import { canSendNow, sendNow, syncPass, toWire, type SendOutcome, type Sender } from "./sync";
import type { OfflineOp, OfflineStorage } from "./types";

const rashad = { id: 4, fullName: "Rəşad Əliyev" };
const leyla = { id: 9, fullName: "Leyla Həsənova" };
const at = new Date("2026-11-19T06:00:00Z");
const now = () => new Date("2026-11-19T12:00:00Z");
const record: RecordInput = { operationType: "scale", plateNumber: "10-AB-123", lines: [] };
const exit = { exitAt: "2026-11-19T07:00:00.000Z" };
const DEVICE = "device-000000000001";

function keys() {
  let n = 0;
  return () => `key-${String(++n).padStart(12, "0")}`;
}

/** Applies each key once and remembers every arrival. */
function server(script: (wire: OfflineOperation, arrival: number) => SendOutcome | "apply" = () => "apply") {
  const applied = new Map<string, number>();
  const arrivals: OfflineOperation[] = [];
  let nextId = 900;
  const send: Sender = async (wire) => {
    arrivals.push(wire);
    const scripted = script(wire, arrivals.length);
    if (scripted !== "apply") return scripted;
    const duplicate = applied.has(wire.clientKey);
    if (!duplicate) applied.set(wire.clientKey, wire.kind === "record" ? ++nextId : wire.recordId ?? applied.get(wire.recordClientKey ?? "") ?? 0);
    const result: OfflineOperationResult = {
      clientKey: wire.clientKey, state: "applied", duplicate, recordId: applied.get(wire.clientKey)!, receiptNo: wire.receiptNo ?? null, reason: null, note: null,
    };
    return { kind: "result", result };
  };
  return { send, arrivals, applied };
}

async function seeded(): Promise<{ s: OfflineStorage; makeKey: () => string }> {
  const s = memoryStorage();
  await storeRange(s, { from: 501, to: 510 });
  return { s, makeKey: keys() };
}

const states = async (s: OfflineStorage) => (await listOps(s)).map((o) => `${o.kind}:${o.state}`);

describe("what goes over the wire", () => {
  test("a record carries its receipt number; an exit names its record; each says who made it", async () => {
    const { s, makeKey } = await seeded();
    const rec = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    const out = (await addExitOp(s, { user: rashad, target: { recordClientKey: rec.clientKey }, exit, at, makeKey })) as OfflineOp;
    const print = await addPrintOp(s, { user: leyla, target: { recordId: 77, about: { id: 77 } as TripRecord }, at, makeKey });
    assert.deepEqual(toWire(rec, DEVICE, "reject"), {
      clientKey: "key-000000000001", deviceKey: DEVICE, userId: 4, kind: "record", occurredAt: "2026-11-19T06:00:00.000Z", onConflict: "reject",
      receiptNo: "26-000501", record,
    });
    assert.deepEqual(toWire(out, DEVICE, "store"), {
      clientKey: "key-000000000002", deviceKey: DEVICE, userId: 4, kind: "exit", occurredAt: "2026-11-19T06:00:00.000Z", onConflict: "store",
      recordClientKey: "key-000000000001", exit,
    });
    // The record as it was on screen stays on this computer; only its id is sent.
    assert.deepEqual(toWire(print, DEVICE, "store"), {
      clientKey: "key-000000000003", deviceKey: DEVICE, userId: 9, kind: "print", occurredAt: "2026-11-19T06:00:00.000Z", onConflict: "store", recordId: 77,
    });
  });
});

describe("sending right away", () => {
  test("only when nothing of the same user waits before it", async () => {
    const { s, makeKey } = await seeded();
    const a = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    const b = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    const c = (await addRecordOp(s, { user: leyla, record, at, makeKey }))!;
    const ops = await listOps(s);
    assert.equal(canSendNow(ops, a), true);
    assert.equal(canSendNow(ops, b), false);
    // Another user's waiting records are not in the way.
    assert.equal(canSendNow(ops, c), true);
  });

  test("an exit of a record made here goes alone only once that record is saved", async () => {
    const { s, makeKey } = await seeded();
    const rec = (await addRecordOp(s, { user: leyla, record, at, makeKey }))!;
    const out = (await addExitOp(s, { user: rashad, target: { recordClientKey: rec.clientKey }, exit, at, makeKey })) as OfflineOp;
    assert.equal(canSendNow(await listOps(s), out), false);
    await recordResult(s, rec.clientKey, { clientKey: rec.clientKey, state: "applied", duplicate: false, recordId: 901, receiptNo: null, reason: null, note: null }, now());
    assert.equal(canSendNow(await listOps(s), out), true);
  });

  test("saved: the operation is marked and knows its record", async () => {
    const { s, makeKey } = await seeded();
    const rec = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    const srv = server();
    const r = await sendNow(s, { deviceKey: DEVICE, send: srv.send, now }, rec);
    assert.equal(r.outcome, "applied");
    assert.equal(srv.arrivals[0]!.onConflict, "reject");
    const [op] = await listOps(s);
    assert.equal(op!.state, "applied");
    assert.equal(op!.serverRecordId, 901);
    assert.equal(op!.settledAt, "2026-11-19T12:00:00.000Z");
  });

  test("the authorized card goes to the current caller, not into persistent offline storage", async () => {
    const { s, makeKey } = await seeded();
    const rec = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    const detail = { id: 902, version: 1, history: [] } as unknown as RecordDetail;
    const srv = server(wire => ({ kind: "result", result: {
      clientKey: wire.clientKey, state: "applied", duplicate: false, recordId: 902,
      receiptNo: rec.receiptNo!, reason: null, note: null, detail,
    } }));
    const saved = await sendNow(s, { deviceKey: DEVICE, send: srv.send, now }, rec);
    assert.equal(saved.outcome, "applied");
    assert.equal(saved.detail, detail);
    const [stored] = await listOps(s);
    assert.equal(stored?.serverRecordId, 902);
    assert.equal("detail" in stored!, false);
  });

  test("no answer: the record stays kept with its number", async () => {
    const { s, makeKey } = await seeded();
    const rec = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    const r = await sendNow(s, { deviceKey: DEVICE, send: server(() => ({ kind: "network" })).send, now }, rec);
    assert.deepEqual(r, { outcome: "kept", why: "offline" });
    assert.deepEqual(await states(s), ["record:pending"]);
    assert.equal(await numbersLeft(s), 9);
  });

  test("a broken rule: nothing stays, the number goes back, the form gets the message", async () => {
    const { s, makeKey } = await seeded();
    const rec = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    const refuse: SendOutcome = { kind: "refused", status: 400, message: "Dövlət nömrəsi yazılmayıb", data: { error: "Dövlət nömrəsi yazılmayıb", field: "plateNumber" } };
    const r = await sendNow(s, { deviceKey: DEVICE, send: server(() => refuse).send, now }, rec);
    assert.deepEqual(r, { outcome: "rejected", status: 400, message: "Dövlət nömrəsi yazılmayıb", data: { error: "Dövlət nömrəsi yazılmayıb", field: "plateNumber" } });
    assert.deepEqual(await states(s), []);
    assert.equal(await numbersLeft(s), 10);
  });

  test("a server that is busy or a session that is over keeps the record", async () => {
    const { s, makeKey } = await seeded();
    const rec = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    const busy = await sendNow(s, { deviceKey: DEVICE, send: server(() => ({ kind: "refused", status: 503, message: "Xidmət əlçatan deyil" })).send, now }, rec);
    assert.deepEqual(busy, { outcome: "kept", why: "server" });
    const signedOut = await sendNow(s, { deviceKey: DEVICE, send: server(() => ({ kind: "auth" })).send, now }, rec);
    assert.deepEqual(signedOut, { outcome: "kept", why: "auth" });
    assert.deepEqual(await states(s), ["record:pending"]);
  });
});

describe("a pass over what waits", () => {
  test("in the order made, asking the server to keep what breaks a rule", async () => {
    const { s, makeKey } = await seeded();
    const rec = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    await addExitOp(s, { user: rashad, target: { recordClientKey: rec.clientKey }, exit, at, makeKey });
    await addPrintOp(s, { user: rashad, target: { recordClientKey: rec.clientKey }, at, makeKey });
    const srv = server();
    const r = await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: 4 });
    assert.deepEqual(r, { answered: 3, stopped: null });
    assert.deepEqual(srv.arrivals.map((w) => [w.kind, w.onConflict]), [["record", "store"], ["exit", "store"], ["print", "store"]]);
    assert.deepEqual(await states(s), ["record:applied", "exit:applied", "print:applied"]);
    // Nothing waits any more: a second pass sends nothing.
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: 4 }), { answered: 0, stopped: null });
    assert.equal(srv.arrivals.length, 3);
  });

  test("a lost answer: the same record arrives again with the same key and number, and is saved once", async () => {
    const { s, makeKey } = await seeded();
    await addRecordOp(s, { user: rashad, record, at, makeKey });
    // First arrival: the server saves the record, the answer never reaches the browser.
    const saved = new Set<string>();
    const srv = server((wire, arrival) => {
      if (arrival === 1) {
        saved.add(wire.clientKey);
        return { kind: "network" };
      }
      return { kind: "result", result: { clientKey: wire.clientKey, state: "applied", duplicate: saved.has(wire.clientKey), recordId: 901, receiptNo: wire.receiptNo ?? null, reason: null, note: null } };
    });
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: 4 }), { answered: 0, stopped: "offline" });
    assert.deepEqual(await states(s), ["record:pending"]);
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: 4 }), { answered: 1, stopped: null });
    assert.equal(srv.arrivals.length, 2);
    assert.equal(srv.arrivals[0]!.clientKey, srv.arrivals[1]!.clientKey);
    assert.equal(srv.arrivals[0]!.receiptNo, "26-000501");
    assert.equal(srv.arrivals[1]!.receiptNo, "26-000501");
    const [op] = await listOps(s);
    assert.equal(op!.state, "applied");
    assert.equal(op!.serverRecordId, 901);
    assert.equal(op!.receiptNo, "26-000501");
  });

  test("the pass stops at the first missing answer and keeps the rest", async () => {
    const { s, makeKey } = await seeded();
    await addRecordOp(s, { user: rashad, record, at, makeKey });
    await addRecordOp(s, { user: rashad, record, at, makeKey });
    await addRecordOp(s, { user: rashad, record, at, makeKey });
    const srv = server((_w, arrival) => (arrival === 2 ? { kind: "network" } : "apply"));
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: 4 }), { answered: 1, stopped: "offline" });
    assert.equal(srv.arrivals.length, 2);
    assert.deepEqual(await states(s), ["record:applied", "record:pending", "record:pending"]);
  });

  test("only the signed-in user's operations are sent; what hangs on another user's record waits", async () => {
    const { s, makeKey } = await seeded();
    const hers = (await addRecordOp(s, { user: leyla, record, at, makeKey }))!;
    const mine = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    await addExitOp(s, { user: rashad, target: { recordClientKey: hers.clientKey }, exit, at, makeKey });
    const srv = server();
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: 4 }), { answered: 1, stopped: null });
    assert.deepEqual(srv.arrivals.map((w) => w.clientKey), [mine.clientKey]);
    assert.deepEqual(await states(s), ["record:pending", "record:applied", "exit:pending"]);
    // She signs in: her record goes. He signs in again: his exit of it follows.
    await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: 9 });
    await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: 4 });
    assert.deepEqual(await states(s), ["record:applied", "record:applied", "exit:applied"]);
    assert.equal(srv.arrivals[2]!.kind, "exit");
    assert.equal(srv.arrivals[2]!.recordClientKey, hers.clientKey);
  });

  test("refused for now: the reason is noted, the record stays, its exit waits with it, the rest goes on", async () => {
    const { s, makeKey } = await seeded();
    const a = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    await addExitOp(s, { user: rashad, target: { recordClientKey: a.clientKey }, exit, at, makeKey });
    const b = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    const srv = server((wire) => (wire.clientKey === a.clientKey ? { kind: "refused", status: 403, message: "Bu əməliyyat üçün icazəniz yoxdur" } : "apply"));
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: 4 }), { answered: 1, stopped: null });
    assert.deepEqual(srv.arrivals.map((w) => w.clientKey), [a.clientKey, b.clientKey]);
    const ops = await listOps(s);
    assert.deepEqual(ops.map((o) => `${o.kind}:${o.state}`), ["record:pending", "exit:pending", "record:applied"]);
    assert.equal(ops[0]!.lastError, "Bu əməliyyat üçün icazəniz yoxdur");
    assert.equal(ops[0]!.receiptNo, "26-000501");
  });

  test("a busy server or an ended session stops the pass", async () => {
    const { s, makeKey } = await seeded();
    await addRecordOp(s, { user: rashad, record, at, makeKey });
    await addRecordOp(s, { user: rashad, record, at, makeKey });
    const busy = server(() => ({ kind: "refused", status: 502, message: "Bad gateway" }));
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: busy.send, now, userId: 4 }), { answered: 0, stopped: "server" });
    assert.equal(busy.arrivals.length, 1);
    const out = server(() => ({ kind: "auth" }));
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: out.send, now, userId: 4 }), { answered: 0, stopped: "auth" });
    const ops = await listOps(s);
    assert.deepEqual(ops.map((o) => [o.state, o.lastError ?? null]), [["pending", null], ["pending", null]]);
  });

  test("a «conflict» answer of the earlier check stage keeps the operation here, and the next pass sends it again", async () => {
    const { s, makeKey } = await seeded();
    const rec = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    await addExitOp(s, { user: rashad, target: { recordClientKey: rec.clientKey }, exit, at, makeKey });
    let verdict: OfflineOperationResult["state"] = "conflict";
    const srv = server((wire) => ({
      kind: "result",
      result: {
        clientKey: wire.clientKey, state: verdict, duplicate: false, recordId: verdict === "applied" ? 901 : null, receiptNo: wire.receiptNo ?? null,
        reason: verdict === "applied" ? null : "İndikator bağlantısı yerində təsdiqlənməyib", note: verdict === "closed" ? "Sınaq qeydi" : null,
      },
    }));
    // The exit waits behind its record.
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: 4 }), { answered: 1, stopped: null });
    let ops = await listOps(s);
    assert.deepEqual(ops.map((o) => `${o.kind}:${o.state}`), ["record:pending", "exit:pending"]);
    assert.equal(ops[0]!.lastError, "İndikator bağlantısı yerində təsdiqlənməyib");
    assert.equal(ops[0]!.receiptNo, "26-000501");

    // The next pass sends them again by itself — nobody has to decide anything.
    verdict = "applied";
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: 4 }), { answered: 2, stopped: null });
    assert.equal(srv.arrivals.length, 3);
    ops = await listOps(s);
    assert.deepEqual(ops.map((o) => `${o.kind}:${o.state}`), ["record:applied", "exit:applied"]);
    assert.equal(ops[0]!.serverRecordId, 901);
    assert.equal(ops[0]!.reason, null);
  });

  test("an operation stored as «conflict» by an older version is sent again and saved", async () => {
    const { s, makeKey } = await seeded();
    const rec = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    await s.tx(async (tx) => tx.opPut({ ...(await tx.opGet(rec.clientKey))!, state: "conflict" as never, reason: "Köhnə səbəb" }));
    const srv = server((wire) => ({
      kind: "result",
      result: { clientKey: wire.clientKey, state: "applied", duplicate: false, recordId: 902, receiptNo: wire.receiptNo ?? null, reason: null, note: null },
    }));
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: 4 }), { answered: 1, stopped: null });
    const [op] = await listOps(s);
    assert.deepEqual([op!.state, op!.serverRecordId], ["applied", 902]);
  });

  test("what the earlier check closed is marked closed with the note", async () => {
    const { s, makeKey } = await seeded();
    const rec = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    await recordResult(s, rec.clientKey, { clientKey: rec.clientKey, state: "conflict", duplicate: false, recordId: null, receiptNo: null, reason: "Maşın artıq ərazidədir", note: null }, now());
    const srv = server((wire) => ({
      kind: "result",
      result: { clientKey: wire.clientKey, state: "closed", duplicate: true, recordId: null, receiptNo: null, reason: "Maşın artıq ərazidədir", note: "Təkrar yazılıb" },
    }));
    await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: 4 });
    const [op] = await listOps(s);
    assert.equal(op!.state, "closed");
    assert.equal(op!.note, "Təkrar yazılıb");
    assert.equal(op!.reason, "Maşın artıq ərazidədir");
    assert.equal(op!.settledAt, "2026-11-19T12:00:00.000Z");
  });
});

/*
 * The tabs of one browser share the session. Rəşad (id 4) leaves a tab open
 * with a record and its exit still waiting; in another tab he is signed out
 * and Leyla (id 9) signs in. The first tab still shows Rəşad. The stand-in
 * answers as the real server does under a session: anybody else's operation
 * is refused as a whole — nothing applied, nothing kept for a check.
 */
describe("two tabs, one session: an operation goes only under its own account", () => {
  const under = (signedIn: { id: number }) => server((wire) => (wire.userId === signedIn.id ? "apply" : { kind: "account" }));

  async function rashadsTab() {
    const { s, makeKey } = await seeded();
    const rec = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    await addExitOp(s, { user: rashad, target: { recordClientKey: rec.clientKey }, exit, at, makeKey });
    return { s, rec };
  }

  test("a pass of the tab left open delivers nothing under the next operator's session", async () => {
    const { s } = await rashadsTab();
    const leylas = under(leyla);
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: leylas.send, now, userId: rashad.id }), { answered: 0, stopped: "account" });
    // The pass stops at the first refusal; the exit is not even tried.
    assert.equal(leylas.arrivals.length, 1);
    assert.equal(leylas.applied.size, 0);
    assert.deepEqual((await listOps(s)).map((o) => [o.kind, o.state, o.userId, o.lastError ?? null]), [
      ["record", "pending", 4, null],
      ["exit", "pending", 4, null],
    ]);

    // Rəşad signs in again: his own session takes both, in the order they were made, with the number printed on the receipt.
    const rashads = under(rashad);
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: rashads.send, now, userId: rashad.id }), { answered: 2, stopped: null });
    assert.deepEqual(rashads.arrivals.map((w) => [w.kind, w.userId, w.receiptNo ?? null]), [["record", 4, "26-000501"], ["exit", 4, null]]);
    assert.deepEqual(await states(s), ["record:applied", "exit:applied"]);
  });

  test("pressing «Yadda saxla» in such a tab keeps the record on the computer, under the name that made it", async () => {
    const { s, makeKey } = await seeded();
    const rec = (await addRecordOp(s, { user: rashad, record, at, makeKey }))!;
    const leylas = under(leyla);
    assert.deepEqual(await sendNow(s, { deviceKey: DEVICE, send: leylas.send, now }, rec), { outcome: "kept", why: "account" });
    assert.equal(leylas.applied.size, 0);
    // Not dropped like an operation the server refused for what it says, and its receipt number is still taken.
    assert.deepEqual((await listOps(s)).map((o) => [o.state, o.userId, o.receiptNo]), [["pending", 4, "26-000501"]]);
    assert.equal(await numbersLeft(s), 9);
  });

  test("once the tab is told that the session changed hands, a pass under way sends nothing more", async () => {
    const { s, makeKey } = await seeded();
    for (let i = 0; i < 3; i++) await addRecordOp(s, { user: rashad, record, at, makeKey });
    // The other tab's message arrives while the first record is on its way.
    let told = false;
    const srv = server(() => {
      told = true;
      return "apply";
    });
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: srv.send, now, userId: rashad.id, halted: () => told }), { answered: 1, stopped: "account" });
    assert.equal(srv.arrivals.length, 1);
    assert.deepEqual(await states(s), ["record:applied", "record:pending", "record:pending"]);
    // Told before it began: nothing leaves the computer at all.
    const idle = server();
    assert.deepEqual(await syncPass(s, { deviceKey: DEVICE, send: idle.send, now, userId: rashad.id, halted: () => true }), { answered: 0, stopped: "account" });
    assert.equal(idle.arrivals.length, 0);
  });
});
