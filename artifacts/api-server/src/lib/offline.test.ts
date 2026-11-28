/**
 * Work without connection, server side (`offline.ts`), in a dedicated test
 * database (`<db>_offline_test`). The panel delivers what was done at the
 * weighbridge post one operation per request; the tests send the operations
 * the way the panel does and compare what is stored with values worked out by
 * hand below. The tests build on each other and run in file order.
 *
 * Two post computers: D1 and D2. Receipt blocks are 200 numbers; a browser may
 * hold at most 600 unused ones.
 *   D1 → 1–200, D2 → 201–400, D1 → 401–600, D1 → 601–800, D1 again → refused
 *   (600 unused + 200 > 600), counter stays 800; the next record made by the
 *   ordinary request therefore takes 801. Each request carries a key; one
 *   repeated with its key answers the block it got the first time (D1's first
 *   → 1–200 again) and the counter does not move.
 *
 * Every operation carries the account that made it, and only that account's
 * session delivers it. O3 is tried under Admin's and Super Admin's sessions
 * first (two tabs of one browser share the session, so a tab left open by the
 * operator can find another account signed in): refused, nothing stored
 * anywhere; later the operator's own session delivers it.
 *
 * Operations (all by «Elçin Operator» unless said otherwise; times are Baku, 10.11.2026)
 *   O1  record  D1 №26-000001  08:00  90-OF-001  Qum     gross 25000
 *   E1  exit of O1 (by its key) 09:00  tare 10000 → net 15000
 *   P1  print of O1             09:01      P2 print again 09:05
 *   O2  record  D1 №26-000002  08:10  90-OF-001  Qum     gross 26000 — sent twice at the same moment
 *   C1  ordinary record (not through the queue) №26-000801, 90-OF-002, gross 27000
 *   E2  exit of C1 (by its id)  09:30  tare 11000 → net 16000
 *   O3  record  D1 №26-000003  10:00  90-OF-003  Çınqıl  gross 28000; Admin registers the exit in the
 *       panel (tare 12000 → net 16000) before the post's own exit arrives:
 *   E3  exit of O3 10:40 → refused («maşın ərazidə deyil»), nothing stored, refused again when resent
 *   O9  record  D1 №26-000009  11:00  90-OF-009  Qum     gross 24000
 *   E9  exit of O9 11:30 without a reading → refused («Tara tərəzidən oxunmalıdır»), the truck stays on site
 *   — the connection confirmation is withdrawn —
 *   O4  record №26-000004 12:00 90-OF-004 gross 30000, E4 its exit 12:40 tare 12000, P4 its print 12:41
 *       → all three refused, nothing stored; after the confirmation the same three are saved (net 18000)
 *   O7  record  D1 №26-000001 (the number of O1 again) → refused, nothing stored
 *   L1  record  D1 №26-000010 13:10 gross 23500, parked by the earlier check stage → delivered again, saved once
 *   O8  record  D1 №26-000008 made "tomorrow" (clock ahead) → saved with the arrival time
 *
 * There is no Admin check: a refused operation leaves nothing on the server (the post computer keeps it and
 * sends it again). Records at the end: O1, O2, C1, O3, O9, O4, L1, O8 = 8. Readings 12, prints 3, record
 * versions 12, one old row in `sync_conflicts` (L1's).
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { User } from "@workspace/db";
import { stableGrossHex } from "@workspace/scale/testing";
import type { HttpError, ReadingInput } from "./records";
import type { PostOperation } from "./offline";
import { TEST_USERS, baku, reading, type UserKey } from "../test/records-fixture";

// `@workspace/db` opens its pool from DATABASE_URL the moment it is imported.
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "offline" });
process.env["LOG_LEVEL"] ??= "silent";

const {
  db,
  pool,
  usersTable,
  recordsTable,
  recordVersionsTable,
  scaleReadingsTable,
  receiptPrintsTable,
  receiptRangesTable,
  syncConflictsTable,
  settingsTable,
  activityLogTable,
} = await import("@workspace/db");
const { asc, count, eq } = await import("drizzle-orm");
const records = await import("./records");
const offline = await import("./offline");
const connection = await import("./scale-connection");
const { getSettings } = await import("./settings");
const { formatBakuDateTime } = await import("./time");

const D1 = "post-computer-one-0001";
const D2 = "post-computer-two-0002";
const DAY = "10.11.2026";
const at = (hhmm: string) => baku(`${DAY} ${hhmm}`);
const key = (name: string) => `op-${name}-0123456789abcdef`;
const no = (n: number) => `26-${String(n).padStart(6, "0")}`;
const fmt = (d: Date | null) => (d ? formatBakuDateTime(d) : null);

const users = {} as Record<UserKey, User>;
const started = new Date();

before(async () => {
  const rows = await db
    .insert(usersTable)
    .values(TEST_USERS.map((u) => ({ username: u.username, fullName: u.fullName, role: u.role, passwordHash: "test-only" })))
    .returning();
  TEST_USERS.forEach((u, i) => {
    users[u.key] = rows[i]!;
  });
});

after(async () => {
  await pool.end();
});

/** A record the way the panel sends it inside an operation. */
function input(plate: string, product: string, hhmm: string, readings: ReadingInput[]): NonNullable<PostOperation["record"]> {
  return {
    operationType: "scale",
    direction: "in",
    entryAt: at(hhmm),
    plateNumber: plate,
    vehicleMake: "KamAZ",
    driverName: "Rəşad Əliyev",
    senderCompanyName: "Qum Karxanası MMC",
    projectName: "Ada layihəsi",
    readings,
    lines: [{ productName: product }],
  };
}

type Mode = PostOperation["onConflict"];
/** An operation as it is made at the post; `send` adds the account that made it. */
type Draft = Omit<PostOperation, "userId">;

function recordOp(name: string, n: number, hhmm: string, plate: string, product: string, grossKg: number, mode: Mode = "store"): Draft {
  return {
    clientKey: key(name),
    deviceKey: D1,
    kind: "record",
    occurredAt: at(hhmm),
    onConflict: mode,
    receiptNo: no(n),
    record: input(plate, product, hhmm, [reading(name, "gross", grossKg, `${DAY} ${hhmm}`)]),
  };
}

function exitOp(name: string, target: { of?: string; id?: number }, hhmm: string, tareKg: number | null, mode: Mode = "store"): Draft {
  return {
    clientKey: key(name),
    deviceKey: D1,
    kind: "exit",
    occurredAt: at(hhmm),
    onConflict: mode,
    ...(target.of ? { recordClientKey: key(target.of) } : { recordId: target.id }),
    exit: { exitAt: at(hhmm), readings: tareKg === null ? [] : [reading(name, "tare", tareKg, `${DAY} ${hhmm}`)] },
  };
}

function printOp(name: string, of: string, hhmm: string, mode: Mode = "store"): Draft {
  return { clientKey: key(name), deviceKey: D1, kind: "print", occurredAt: at(hhmm), onConflict: mode, recordClientKey: key(of) };
}

/** Delivered by the account that made it — the only way an operation is taken. */
const send = (op: Draft, who: UserKey = "op1c") => offline.submitOperation({ ...op, userId: users[who].id }, users[who]);
/** Made by `madeBy`, but the session it arrives under belongs to `session`. */
const sendUnder = (op: Draft, madeBy: UserKey, session: UserKey) =>
  offline.submitOperation({ ...op, userId: users[madeBy].id }, users[session]);

async function expectWrongAccount(promise: Promise<unknown>): Promise<void> {
  await assert.rejects(promise, (err: unknown) => {
    const e = err as HttpError;
    assert.deepEqual([e.status, e.message, e.extra], [409, "Bu əməliyyat başqa hesabla edilib; onu yalnız həmin hesab göndərə bilər", { code: "wrong_account" }]);
    return true;
  });
}

async function expectHttpError(promise: Promise<unknown>, status: number, message: RegExp): Promise<void> {
  await assert.rejects(promise, (err: unknown) => {
    const e = err as HttpError;
    assert.equal(e.status, status, `status of: ${e.message}`);
    assert.match(e.message, message);
    return true;
  });
}

async function total(table: typeof recordsTable | typeof scaleReadingsTable | typeof receiptPrintsTable | typeof syncConflictsTable | typeof recordVersionsTable | typeof activityLogTable): Promise<number> {
  const [row] = await db.select({ n: count() }).from(table);
  return Number(row!.n);
}

async function byKey(name: string) {
  const [row] = await db.select().from(recordsTable).where(eq(recordsTable.clientKey, key(name)));
  assert.ok(row, `${name} üçün qeyd tapılmadı`);
  return row;
}

async function history(recordId: number): Promise<unknown[][]> {
  const rows = await db
    .select()
    .from(recordVersionsTable)
    .where(eq(recordVersionsTable.recordId, recordId))
    .orderBy(asc(recordVersionsTable.version));
  return rows.map((v) => [v.version, v.changeType, v.changedByName, fmt(v.changedAt)]);
}

async function counter(): Promise<number> {
  return (await getSettings()).receiptCounter;
}

// ---------------------------------------------------------------- receipt number blocks

describe("Qəbz nömrəsi aralıqları", () => {
  test("each browser gets its own block out of the one sequence", async () => {
    assert.deepEqual(await offline.issueReceiptRange(D1, key("range-1"), users.op1c), { from: 1, to: 200 });
    assert.deepEqual(await offline.issueReceiptRange(D2, key("range-1"), users.super), { from: 201, to: 400 });
    assert.deepEqual(await offline.issueReceiptRange(D1, key("range-2"), users.op1c), { from: 401, to: 600 });
    assert.deepEqual(await offline.issueReceiptRange(D1, key("range-3"), users.op1c), { from: 601, to: 800 });
    assert.equal(await counter(), 800);
  });

  test("a request repeated with its key answers the same block and moves nothing", async () => {
    // The answer to D1's first request never arrived: the browser asks again with the key it kept.
    assert.deepEqual(await offline.issueReceiptRange(D1, key("range-1"), users.op1c), { from: 1, to: 200 });
    // Both at the same moment (two tabs): one block, not two.
    const twice = await Promise.all([
      offline.issueReceiptRange(D1, key("range-3"), users.op1c),
      offline.issueReceiptRange(D1, key("range-3"), users.op1c),
    ]);
    assert.deepEqual(twice, [{ from: 601, to: 800 }, { from: 601, to: 800 }]);
    assert.equal(await counter(), 800);
    assert.equal((await db.select().from(receiptRangesTable)).length, 4);
  });

  test("a browser that still holds 600 unused numbers gets no more, and the sequence does not move", async () => {
    await expectHttpError(offline.issueReceiptRange(D1, key("range-4"), users.op1c), 409, /hələ istifadə olunmayıb/);
    assert.equal(await counter(), 800);
    const rows = await db.select().from(receiptRangesTable).orderBy(asc(receiptRangesTable.id));
    assert.deepEqual(
      rows.map((r) => [r.deviceKey, r.fromNo, r.toNo, r.issuedToName]),
      [
        [D1, 1, 200, "Elçin Operator"],
        [D2, 201, 400, null], // Super Admin leaves no trace
        [D1, 401, 600, "Elçin Operator"],
        [D1, 601, 800, "Elçin Operator"],
      ],
    );
  });
});

// ---------------------------------------------------------------- delivery

describe("Oflayn əməliyyatın çatdırılması", () => {
  test("nothing is weighed before «Bağlantı yoxlanıldı», delivered or not", async () => {
    await expectHttpError(send(recordOp("O1", 1, "08:00", "90-OF-001", "Qum", 25000, "reject")), 400, /hələ təsdiqlənməyib/);
    assert.equal(await total(recordsTable), 0);
    assert.equal(await total(syncConflictsTable), 0);
    await connection.confirmConnection({ rawHex: stableGrossHex(12340), weightKg: 12340 }, users.admin);
  });

  test("a record made at the post is saved with its own number and its own time", async () => {
    const result = await send(recordOp("O1", 1, "08:00", "90-OF-001", "Qum", 25000));
    const row = await byKey("O1");
    assert.deepEqual(result, { clientKey: key("O1"), state: "applied", duplicate: false, recordId: row.id, receiptNo: no(1), reason: null, note: null });
    assert.deepEqual(
      [row.receiptNo, row.plateNumber, row.status, row.grossKg, row.tareKg, row.netKg, row.createdById, fmt(row.createdAt), fmt(row.entryAt), row.exitAt],
      [no(1), "90OF001", "active", 25000, null, null, users.op1c.id, `${DAY} 08:00`, `${DAY} 08:00`, null],
    );
    assert.ok(row.receivedAt && row.receivedAt >= started, "receivedAt is the moment it arrived");
    assert.deepEqual(await history(row.id), [[1, "create", "Elçin Operator", `${DAY} 08:00`]]);
    // The sequence is not touched: the number came out of the browser's block.
    assert.equal(await counter(), 800);
  });

  test("sending the same record again makes no second record, receipt or weight", async () => {
    const row = await byKey("O1");
    for (const mode of ["store", "reject"] as const) {
      const again = await send(recordOp("O1", 1, "08:00", "90-OF-001", "Qum", 25000, mode));
      assert.deepEqual(again, { clientKey: key("O1"), state: "applied", duplicate: true, recordId: row.id, receiptNo: no(1), reason: null, note: null });
    }
    assert.equal(await total(recordsTable), 1);
    assert.equal(await total(scaleReadingsTable), 1);
    assert.equal(await total(recordVersionsTable), 1);
    assert.equal(await total(syncConflictsTable), 0);
  });

  test("the same record sent twice at the same moment is saved once", async () => {
    const op = recordOp("O2", 2, "08:10", "90-OF-001", "Qum", 26000);
    const [a, b] = await Promise.all([send(op), send(op)]);
    const row = await byKey("O2");
    assert.deepEqual([a.state, b.state, a.recordId, b.recordId], ["applied", "applied", row.id, row.id]);
    assert.deepEqual([a.duplicate, b.duplicate].sort(), [false, true]);
    assert.equal(await total(recordsTable), 2);
    assert.equal(await total(scaleReadingsTable), 2);
  });

  test("the exit made at the post closes the trip once", async () => {
    const result = await send(exitOp("E1", { of: "O1" }, "09:00", 10000));
    const row = await byKey("O1");
    assert.deepEqual([result.state, result.duplicate, result.recordId, result.receiptNo], ["applied", false, row.id, no(1)]);
    assert.deepEqual([fmt(row.exitAt), row.grossKg, row.tareKg, row.netKg, row.version, row.exitClientKey], [`${DAY} 09:00`, 25000, 10000, 15000, 2, key("E1")]);

    const again = await send(exitOp("E1", { of: "O1" }, "09:00", 10000));
    assert.deepEqual([again.state, again.duplicate, again.recordId], ["applied", true, row.id]);
    assert.equal((await byKey("O1")).version, 2);
    assert.equal(await total(scaleReadingsTable), 3);
    assert.deepEqual(await history(row.id), [
      [1, "create", "Elçin Operator", `${DAY} 08:00`],
      [2, "exit", "Elçin Operator", `${DAY} 09:00`],
    ]);
  });

  test("a print made at the post is noted once; a reprint is another note and nothing else", async () => {
    const row = await byKey("O1");
    for (const op of [printOp("P1", "O1", "09:01"), printOp("P1", "O1", "09:01"), printOp("P2", "O1", "09:05")]) {
      const result = await send(op);
      assert.deepEqual([result.state, result.recordId, result.receiptNo], ["applied", row.id, no(1)]);
    }
    const prints = await db.select().from(receiptPrintsTable).orderBy(asc(receiptPrintsTable.id));
    assert.deepEqual(
      prints.map((p) => [p.recordId, p.printedByName, fmt(p.printedAt)]),
      [
        [row.id, "Elçin Operator", `${DAY} 09:01`],
        [row.id, "Elçin Operator", `${DAY} 09:05`],
      ],
    );
    const after = await byKey("O1");
    assert.deepEqual([after.version, after.receiptNo, after.netKg], [2, no(1), 15000]);
  });

  test("the server numbers past the blocks, and the post can close a record it did not make", async () => {
    const c1 = await records.createRecord(input("90-OF-002", "Qum", "08:30", [reading("C1", "gross", 27000, `${DAY} 08:30`)]), users.op1c);
    assert.equal(c1.receiptNo?.slice(3), "000801");
    assert.deepEqual([c1.clientKey, c1.receivedAt], [null, null]);

    const result = await send(exitOp("E2", { id: c1.id }, "09:30", 11000));
    assert.deepEqual([result.state, result.duplicate, result.recordId], ["applied", false, c1.id]);
    const row = await records.getRecordRow(c1.id);
    assert.deepEqual([fmt(row!.exitAt), row!.netKg, row!.version], [`${DAY} 09:30`, 16000, 2]);
  });

  test("the journal says what was done and when it was done at the post", async () => {
    const o1 = await byKey("O1");
    const rows = await db.select().from(activityLogTable).where(eq(activityLogTable.recordId, o1.id)).orderBy(asc(activityLogTable.id));
    assert.deepEqual(
      rows.map((r) => [r.action, r.actorName, r.summary]),
      [
        ["record.create", "Elçin Operator", `Yeni qeyd №${o1.id}: Tərəzi çəkisi · 90OF001 (oflayn edilib: ${DAY} 08:00)`],
        ["record.exit", "Elçin Operator", `Qeyd №${o1.id}: 90OF001 çıxışı qeyd edildi (oflayn edilib: ${DAY} 09:00)`],
        ["record.print", "Elçin Operator", `Qeyd №${o1.id}: qəbz №${no(1)} çap edildi (oflayn edilib: ${DAY} 09:01)`],
        ["record.print", "Elçin Operator", `Qeyd №${o1.id}: qəbz №${no(1)} təkrar çap edildi (oflayn edilib: ${DAY} 09:05)`],
      ],
    );
  });
});

// ---------------------------------------------------------------- rules

describe("Qaydalar çatdırılmada da qüvvədədir", () => {
  test("a number outside the browser's own blocks is refused", async () => {
    await expectHttpError(send(recordOp("X1", 201, "08:40", "90-OF-001", "Qum", 25100, "reject")), 409, /^Qəbz №26-000201 bu kompüterə ayrılmış nömrələrdən deyil$/);
    const odd = { ...recordOp("X2", 5, "08:41", "90-OF-001", "Qum", 25200, "reject"), receiptNo: "26-5" };
    await expectHttpError(send(odd), 400, /^Qəbz nömrəsi düzgün deyil$/);
  });

  test("only a weighbridge record is made at the post, and only by somebody who may make one", async () => {
    const invoice = recordOp("X3", 5, "08:42", "90-OF-001", "Qum", 25300, "reject");
    invoice.record = { ...invoice.record!, operationType: "invoice" };
    await expectHttpError(send(invoice), 400, /^Oflayn yalnız «Tərəzi çəkisi» növündə qeyd yaradılır$/);
    await expectHttpError(send(recordOp("X4", 5, "08:43", "90-OF-001", "Qum", 25400, "reject"), "manager"), 403, /icazəniz yoxdur/);
  });

  test("an operation is taken only from the account that made it", async () => {
    const journal = await total(activityLogTable);
    const o3 = recordOp("O3", 3, "10:00", "90-OF-003", "Çınqıl", 28000);
    // Both of these accounts may make a weighbridge record themselves: without the check O3 would be saved in their name.
    for (const session of ["admin", "super"] as const) {
      await expectWrongAccount(sendUnder(o3, "op1c", session));
      await expectWrongAccount(sendUnder({ ...o3, onConflict: "reject" }, "op1c", session));
    }
    // An account that may not make one is told the same, not «icazəniz yoxdur»: nothing of the operation is looked at.
    await expectWrongAccount(sendUnder(o3, "op1c", "manager"));
    // Not even where a saved operation stands is told to another account.
    await expectWrongAccount(sendUnder(recordOp("O1", 1, "08:00", "90-OF-001", "Qum", 25000), "op1c", "admin"));
    assert.equal(await total(activityLogTable), journal);
    const [row] = await db.select().from(recordsTable).where(eq(recordsTable.clientKey, key("O3")));
    assert.equal(row, undefined);
  });

  test("asked to refuse, the server stores nothing of a refused operation", async () => {
    assert.equal(await total(recordsTable), 3);
    assert.equal(await total(scaleReadingsTable), 5);
    assert.equal(await total(syncConflictsTable), 0);
  });
});

// ---------------------------------------------------------------- what the server does not accept

/** The refusal is the ordinary error with its reason; whatever its status, nothing is stored. */
async function expectRefused(promise: Promise<unknown>, message: RegExp): Promise<void> {
  await assert.rejects(promise, (err: unknown) => {
    const e = err as HttpError;
    assert.ok(e.status >= 400 && e.status < 500, `status ${e.status} of: ${e.message}`);
    assert.match(e.message, message);
    return true;
  });
}

const snapshot = async () => [
  await total(recordsTable),
  await total(scaleReadingsTable),
  await total(receiptPrintsTable),
  await total(recordVersionsTable),
  await total(syncConflictsTable),
];

describe("Qəbul edilməyən əməliyyat serverdə heç nə saxlamır (Admin yoxlaması yoxdur)", () => {
  test("an exit that arrives after the trip was closed in the panel is refused and overwrites nothing, however often it is sent", async () => {
    // The operator's own session delivers what the other sessions were refused.
    await send(recordOp("O3", 3, "10:00", "90-OF-003", "Çınqıl", 28000));
    const o3 = await byKey("O3");
    assert.deepEqual([o3.createdById, o3.receiptNo], [users.op1c.id, no(3)]);
    await records.registerExit(o3.id, { exitAt: at("10:30"), readings: [reading("ADMIN", "tare", 12000, `${DAY} 10:30`)] }, users.admin);
    const before = await snapshot();

    for (let i = 0; i < 2; i += 1) await expectRefused(send(exitOp("E3", { of: "O3" }, "10:40", 12500)), /^Bu qeyd üzrə maşın ərazidə deyil$/);
    assert.deepEqual(await snapshot(), before);
    const row = await byKey("O3");
    assert.deepEqual([fmt(row.exitAt), row.tareKg, row.netKg, row.version], [`${DAY} 10:30`, 12000, 16000, 2]);
  });

  test("an exit without a reading is refused and the truck stays on site", async () => {
    await send(recordOp("O9", 9, "11:00", "90-OF-009", "Qum", 24000));
    const before = await snapshot();
    await expectRefused(send(exitOp("E9", { of: "O9" }, "11:30", null)), /Tara tərəzidən oxunmalıdır/);
    assert.deepEqual(await snapshot(), before);
    assert.equal(records.isOnSite(await byKey("O9")), true);
  });

  test("while the connection is not confirmed nothing of a record, its exit or its print is saved; once it is, the same operations go through once", async () => {
    await db.update(settingsTable).set({ scaleConfirmedAt: null });
    const before = await snapshot();
    await expectRefused(send(recordOp("O4", 4, "12:00", "90-OF-004", "Torpaq", 30000)), /hələ təsdiqlənməyib/);
    // They belong to a record that has not reached the server: they wait for it, the order is kept on the post computer.
    await expectRefused(send(exitOp("E4", { of: "O4" }, "12:40", 12000)), /^Aid olduğu qeyd serverə çatmayıb$/);
    await expectRefused(send(printOp("P4", "O4", "12:41")), /^Aid olduğu qeyd serverə çatmayıb$/);
    assert.deepEqual(await snapshot(), before);

    await connection.confirmConnection({ rawHex: stableGrossHex(12340), weightKg: 12340 }, users.admin);
    const rec = await send(recordOp("O4", 4, "12:00", "90-OF-004", "Torpaq", 30000));
    const out = await send(exitOp("E4", { of: "O4" }, "12:40", 12000));
    const print = await send(printOp("P4", "O4", "12:41"));
    const row = await byKey("O4");
    assert.deepEqual([rec.state, out.state, print.state, rec.duplicate], ["applied", "applied", "applied", false]);
    assert.deepEqual(
      [row.receiptNo, fmt(row.createdAt), fmt(row.exitAt), row.grossKg, row.tareKg, row.netKg, row.version, row.exitClientKey],
      [no(4), `${DAY} 12:00`, `${DAY} 12:40`, 30000, 12000, 18000, 2, key("E4")],
    );
    // A second delivery of any of the three is recognised and writes nothing.
    const after = await snapshot();
    for (const op of [recordOp("O4", 4, "12:00", "90-OF-004", "Torpaq", 30000), exitOp("E4", { of: "O4" }, "12:40", 12000), printOp("P4", "O4", "12:41")]) {
      const again = await send(op);
      assert.deepEqual([again.state, again.duplicate, again.recordId, again.receiptNo], ["applied", true, row.id, no(4)]);
    }
    assert.deepEqual(await snapshot(), after);
  });

  test("a receipt number that is already on a record is refused, not parked", async () => {
    const o1 = await byKey("O1");
    const before = await snapshot();
    await expectRefused(send(recordOp("O7", 1, "13:00", "90-OF-007", "Qum", 23000)), new RegExp(`^Qəbz №${no(1)} artıq başqa qeyddədir \\(qeyd №${o1.id}\\)$`));
    assert.deepEqual(await snapshot(), before);
  });

  test("a record parked by the earlier check stage and never decided is simply delivered again", async () => {
    await db.insert(syncConflictsTable).values({
      clientKey: key("L1"), kind: "record", deviceKey: D1, userId: users.op1c.id, userName: "Elçin Operator", receiptNo: no(10),
      plateNumber: "90OF010", occurredAt: at("13:10"), reason: "Bu kompüterin bağlantısı hələ təsdiqlənməyib", payload: {},
    });
    const result = await send(recordOp("L1", 10, "13:10", "90-OF-010", "Qum", 23500));
    const row = await byKey("L1");
    assert.deepEqual([result.state, result.duplicate, result.recordId, result.receiptNo], ["applied", false, row.id, no(10)]);
    const again = await send(recordOp("L1", 10, "13:10", "90-OF-010", "Qum", 23500));
    assert.deepEqual([again.state, again.duplicate, again.recordId], ["applied", true, row.id]);
  });

  test("a clock that runs ahead cannot date a record into the future", async () => {
    const op = recordOp("O8", 8, "14:00", "90-OF-008", "Qum", 22000);
    op.occurredAt = new Date(Date.now() + 24 * 3_600_000);
    const result = await send(op);
    assert.equal(result.state, "applied");
    const row = await byKey("O8");
    assert.ok(row.createdAt >= started && row.createdAt.getTime() <= Date.now(), "createdAt is the arrival time");
    assert.deepEqual([row.receiptNo, fmt(row.entryAt)], [no(8), `${DAY} 14:00`]);
  });

  test("the totals at the end are the ones worked out by hand", async () => {
    // Records: O1, O2, C1, O3, O9, O4, L1, O8 = 8. Readings: 2 + 1 + 2 + 2 + 1 + 2 + 1 + 1 = 12. Prints: O1 2 + P4 = 3.
    // Versions: 8 creations + the exits of O1, C1, O3 (Admin's) and O4 = 12.
    // The one row of the earlier check stage (L1) is left as it was.
    assert.deepEqual(await snapshot(), [8, 12, 3, 12, 1]);
    const rows = await db.select().from(activityLogTable).where(eq(activityLogTable.actorName, "Super Admin"));
    assert.equal(rows.length, 0);
  });
});
