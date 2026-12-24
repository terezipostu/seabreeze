/*
 * How the operations kept on a computer look as trips, worked out by hand.
 *
 * A truck comes in loaded: Brutto is read twice (41 200, then 41 250 kg — the
 * later reading counts). On the way out Tara 15 100 kg is read, so
 * Netto = 41 250 − 15 100 = 26 150 kg.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { RecordInput, TripRecord } from "@workspace/api-client-react";
import { buildTrips, cleanName, findTrip, localRecord, mergeOnSite, normalizePlate, withExit, type Catalogs } from "./local-trip";
import type { OfflineOp } from "./types";

const reading = (kind: "gross" | "tare", weightKg: number, n: number) => ({
  kind, weightKg, rawHex: "0d0a", readAt: "2026-11-19T06:00:00.000Z", clientKey: `reading-${String(n).padStart(8, "0")}`,
});

const catalogs: Catalogs = {
  companies: [{ id: 7, name: "Azər Beton" }, { id: 8, name: "SeaBreeze Construction" }],
  projects: [{ id: 3, name: "Marina" }],
  products: [{ id: 21, name: "Qum (yuyulmuş)" }],
  drivers: [{ id: 55, fullName: "Elçin Məmmədov" }],
};

const input: RecordInput = {
  operationType: "scale",
  plateNumber: "10-ab 123",
  entryAt: "2026-11-19T06:00:00.000Z",
  vehicleMake: " KamAZ ",
  driverName: "elçin məmmədov",
  senderCompanyName: "azər beton",
  receiverCompanyId: 8,
  receiverCompanyName: "başqa yazılış",
  projectName: "Yeni   layihə ",
  note: "  ",
  readings: [reading("gross", 41200, 1), reading("gross", 41250, 2)],
  lines: [{ productName: "qum (yuyulmuş)", quantity: null }, { productName: "Çınqıl 5-20", quantity: 12, unit: "ton" }],
};

function recordOp(over: Partial<OfflineOp> = {}): OfflineOp {
  return {
    clientKey: "record-000000000001", kind: "record", seq: 3, userId: 4, userName: "Rəşad Əliyev", occurredAt: "2026-11-19T06:00:30.000Z", state: "pending",
    receiptNo: "26-000501", record: input, ...over,
  };
}

function exitOp(over: Partial<OfflineOp> = {}): OfflineOp {
  return {
    clientKey: "exit-00000000000001", kind: "exit", seq: 4, userId: 4, userName: "Rəşad Əliyev", occurredAt: "2026-11-19T07:10:00.000Z", state: "pending",
    recordClientKey: "record-000000000001", exit: { exitAt: "2026-11-19T07:09:00.000Z", readings: [reading("tare", 15100, 3)] }, ...over,
  };
}

function printOp(over: Partial<OfflineOp> = {}): OfflineOp {
  return {
    clientKey: "print-0000000000001", kind: "print", seq: 5, userId: 9, userName: "Leyla Həsənova", occurredAt: "2026-11-19T07:11:00.000Z", state: "pending",
    recordClientKey: "record-000000000001", ...over,
  };
}

const saved = (id: number, over: Partial<TripRecord> = {}) =>
  ({ id, plateNumber: `90XX${id}`, operationType: "scale", grossKg: 30000, tareKg: null, netKg: null, exitAt: null, note: "Girişdə yazılıb", isOnSite: true, ...over }) as TripRecord;

describe("the server's spelling rules, mirrored", () => {
  test("a plate is upper-cased and loses spaces, dashes, dots", () => {
    assert.equal(normalizePlate("10-ab 123"), "10AB123");
    assert.equal(normalizePlate(" 99.zz_001 "), "99ZZ001");
    assert.equal(normalizePlate("77-İİ-777"), "77II777");
    assert.equal(normalizePlate("10/AB*123"), "10AB123");
  });

  test("a name loses stray spaces; an empty one is no name", () => {
    assert.equal(cleanName("  Qum   karxanası "), "Qum karxanası");
    assert.equal(cleanName("   "), null);
    assert.equal(cleanName(null), null);
    assert.equal(cleanName(undefined), null);
  });
});

describe("a record made here", () => {
  const r = localRecord(recordOp(), catalogs);

  test("keeps additional projects on the offline trip until sync", () => {
    const trip = localRecord(recordOp({ record: { ...input, additionalProjectNames: [" marina ", "Casino"] } }), catalogs);
    assert.deepEqual(trip.extraProjects, [{ id: 3, name: "Marina" }, { id: -2, name: "Royale Casino" }]);
    assert.equal(trip.projectName, "Yeni layihə");
  });

  test("has no server id yet, and carries its receipt number and its maker", () => {
    assert.equal(r.id, -3);
    assert.equal(r.receiptNo, "26-000501");
    assert.equal(r.clientKey, "record-000000000001");
    assert.equal(r.createdById, 4);
    assert.equal(r.createdByName, "Rəşad Əliyev");
    assert.equal(r.createdAt, "2026-11-19T06:00:30.000Z");
    assert.equal(r.operationType, "scale");
    assert.equal(r.direction, "in");
    assert.equal(r.status, "active");
    assert.equal(r.weightSource, "scale");
  });

  test("a name that is in the lists is spelled as the list spells it", () => {
    assert.equal(r.senderCompanyId, 7);
    assert.equal(r.senderCompanyName, "Azər Beton");
    assert.equal(r.driverId, 55);
    assert.equal(r.driverName, "Elçin Məmmədov");
    assert.equal(r.lines[0]!.productId, 21);
    assert.equal(r.lines[0]!.productName, "Qum (yuyulmuş)");
  });

  test("an id that was picked wins over the text next to it", () => {
    assert.equal(r.receiverCompanyId, 8);
    assert.equal(r.receiverCompanyName, "SeaBreeze Construction");
  });

  test("a name that is not in the lists stays as typed", () => {
    assert.equal(r.projectId, null);
    assert.equal(r.projectName, "Yeni layihə");
    assert.equal(r.lines[1]!.productId, null);
    assert.equal(r.lines[1]!.productName, "Çınqıl 5-20");
  });

  test("plate, make, note and lines are written the way the server stores them", () => {
    assert.equal(r.plateNumber, "10AB123");
    assert.equal(r.vehicleMake, "KamAZ");
    assert.equal(r.note, null);
    assert.deepEqual(r.lines.map((l) => [l.quantity, l.unit, l.sortOrder]), [[null, "kg", 0], [12, "ton", 1]]);
  });

  test("the later reading of a kind is the weight; Netto waits for both", () => {
    assert.equal(r.grossKg, 41250);
    assert.equal(r.tareKg, null);
    assert.equal(r.netKg, null);
    assert.equal(r.exitAt, null);
    assert.equal(r.isOnSite, true);
  });

  test("a record written with its exit time is not on site", () => {
    const done = localRecord(recordOp({ record: { ...input, exitAt: "2026-11-19T06:40:00.000Z", readings: [reading("gross", 41250, 1), reading("tare", 15100, 2)] } }), catalogs);
    assert.equal(done.isOnSite, false);
    assert.equal(done.netKg, 26150);
  });

  test("without the lists every name stays as typed", () => {
    const bare = localRecord(recordOp(), {});
    assert.equal(bare.senderCompanyId, null);
    assert.equal(bare.senderCompanyName, "azər beton");
    // The id that was picked is not known here: the text next to it is shown.
    assert.equal(bare.receiverCompanyName, "başqa yazılış");
  });
});

describe("an exit kept here", () => {
  test("closes the trip with the weight read on the way out", () => {
    const out = withExit(localRecord(recordOp(), catalogs), exitOp());
    assert.equal(out.exitAt, "2026-11-19T07:09:00.000Z");
    assert.equal(out.grossKg, 41250);
    assert.equal(out.tareKg, 15100);
    assert.equal(out.netKg, 26150);
    assert.equal(out.isOnSite, false);
  });

  test("a weight with decimals is not rounded to whole kilograms", () => {
    const out = withExit(saved(77), exitOp({ recordId: 77, recordClientKey: undefined, exit: { exitAt: "2026-11-19T07:09:00.000Z", readings: [reading("tare", 12000.5, 3)] } }));
    // 30 000 − 12 000,5 = 17 999,5
    assert.equal(out.netKg, 17999.5);
  });

  test("the note is replaced only when one is given", () => {
    const base = saved(77, { tareKg: 12000 });
    assert.equal(withExit(base, exitOp({ exit: { exitAt: "2026-11-19T07:09:00.000Z" } })).note, "Girişdə yazılıb");
    assert.equal(withExit(base, exitOp({ exit: { exitAt: "2026-11-19T07:09:00.000Z", note: null } })).note, "Girişdə yazılıb");
    assert.equal(withExit(base, exitOp({ exit: { exitAt: "2026-11-19T07:09:00.000Z", note: " Yük boşaldılıb " } })).note, "Yük boşaldılıb");
  });
});

describe("trips on this computer", () => {
  test("a record, its exit and its print are one trip", () => {
    const trips = buildTrips([printOp(), exitOp(), recordOp()], catalogs);
    assert.equal(trips.length, 1);
    const t = trips[0]!;
    assert.equal(t.key, "record-000000000001");
    assert.equal(t.state, "pending");
    assert.equal(t.record.netKg, 26150);
    assert.equal(t.record.exitAt, "2026-11-19T07:09:00.000Z");
    assert.equal(t.serverRecordId, null);
    assert.deepEqual(t.prints, [{ id: -5, printedAt: "2026-11-19T07:11:00.000Z", printedByName: "Leyla Həsənova" }]);
    assert.deepEqual(t.ops.map((o) => o.kind), ["record", "exit", "print"]);
  });

  test("an exit of a saved record is a trip opened by that exit", () => {
    const about = saved(77);
    const trips = buildTrips([exitOp({ recordId: 77, recordClientKey: undefined, about })], catalogs);
    assert.equal(trips.length, 1);
    assert.equal(trips[0]!.key, "exit-00000000000001");
    assert.equal(trips[0]!.serverRecordId, 77);
    assert.equal(trips[0]!.recordOp, null);
    // 30 000 − 15 100 = 14 900
    assert.equal(trips[0]!.record.netKg, 14900);
  });

  test("the state says what still needs somebody: sending first, then what the earlier check closed", () => {
    const state = (...ops: OfflineOp[]) => buildTrips(ops, catalogs)[0]!.state;
    assert.equal(state(recordOp({ state: "applied", serverRecordId: 910 }), exitOp({ state: "applied" })), "applied");
    assert.equal(state(recordOp({ state: "applied", serverRecordId: 910 }), exitOp()), "pending");
    assert.equal(state(recordOp({ state: "applied", serverRecordId: 910 }), exitOp({ state: "closed" })), "closed");
  });

  test("an exit Admin closed does not close the trip here", () => {
    const [t] = buildTrips([recordOp({ state: "applied", serverRecordId: 910 }), exitOp({ state: "closed" })], catalogs);
    assert.equal(t!.exitOp, null);
    assert.equal(t!.record.exitAt, null);
    assert.equal(t!.record.isOnSite, true);
    assert.equal(t!.serverRecordId, 910);
  });

  test("an exit whose record is no longer on this computer has nothing to be shown with", () => {
    assert.deepEqual(buildTrips([exitOp()], catalogs), []);
  });

  test("a trip is found by any of its operations", () => {
    const trips = buildTrips([recordOp(), exitOp(), printOp()], catalogs);
    assert.equal(findTrip(trips, "record-000000000001")?.key, "record-000000000001");
    assert.equal(findTrip(trips, "print-0000000000001")?.key, "record-000000000001");
    assert.equal(findTrip(trips, "nothing"), null);
  });
});

describe("the «on site» list", () => {
  const T0 = new Date("2026-11-19T08:00:00.000Z").getTime();
  const ids = (rows: { record: TripRecord }[]) => rows.map((r) => r.record.id);

  test("shell counts and pending owners are unchanged without catalog lookups", () => {
    const indicators = (ops: OfflineOp[], names: Catalogs) => {
      const trips = buildTrips(ops, names);
      return {
        onSite: ids(mergeOnSite([saved(5), saved(6)], T0, trips)),
        states: trips.map(t => t.state),
        pendingOwners: trips.flatMap(t => t.ops.filter(o => o.state === "pending").map(o => o.userId)),
      };
    };
    const scenarios = [
      [recordOp()],
      [recordOp(), printOp(), exitOp()],
      [recordOp({ state: "closed" })],
      [recordOp(), exitOp({ recordId: 5, recordClientKey: undefined, about: saved(5) })],
      [recordOp({ state: "applied", settledAt: "2026-11-19T07:59:00.000Z", serverRecordId: 5 })],
    ];
    for (const ops of scenarios) assert.deepEqual(indicators(ops, {}), indicators(ops, catalogs));
  });

  test("a truck whose exit is kept here is not on site any more", () => {
    const about = saved(5);
    const trips = buildTrips([exitOp({ recordId: 5, recordClientKey: undefined, about })], catalogs);
    assert.deepEqual(ids(mergeOnSite([saved(5), saved(6)], T0, trips)), [6]);
  });

  test("a truck whose record is kept here is on site", () => {
    const trips = buildTrips([recordOp()], catalogs);
    const rows = mergeOnSite([saved(6)], T0, trips);
    assert.deepEqual(ids(rows), [6, -3]);
    assert.equal(rows[0]!.local, null);
    assert.equal(rows[1]!.local?.key, "record-000000000001");
  });

  test("a record the server refused for now stays pending and is still on site here", () => {
    const trips = buildTrips([recordOp({ state: "pending", lastError: "İndikator bağlantısı yerində təsdiqlənməyib" })], catalogs);
    assert.deepEqual(ids(mergeOnSite([], T0, trips)), [-3]);
  });

  test("a record made and closed here never shows", () => {
    assert.deepEqual(ids(mergeOnSite([saved(6)], T0, buildTrips([recordOp(), exitOp()], catalogs))), [6]);
  });

  test("a record Admin closed does not show", () => {
    assert.deepEqual(ids(mergeOnSite([], T0, buildTrips([recordOp({ state: "closed" })], catalogs))), []);
  });

  test("once saved, the record is shown from here only until a newer list arrives — and never twice", () => {
    const op = recordOp({ state: "applied", serverRecordId: 910, settledAt: "2026-11-19T08:00:10.000Z" });
    const trips = buildTrips([op], catalogs);
    // The list is from 08:00:00, the record was saved at 08:00:10: the list cannot know it yet.
    assert.deepEqual(ids(mergeOnSite([saved(6)], T0, trips)), [6, -3]);
    // A list from 08:00:30 that has the record: one row, the server's.
    const fresh = [saved(6), saved(910, { clientKey: "record-000000000001" })];
    const rows = mergeOnSite(fresh, T0 + 30_000, trips);
    assert.deepEqual(ids(rows), [6, 910]);
    assert.equal(rows[1]!.local?.key, "record-000000000001");
    // The same list arriving while the answer about the record is still on its way: still one row.
    assert.deepEqual(ids(mergeOnSite(fresh, T0 + 30_000, buildTrips([recordOp()], catalogs))), [6, 910]);
    // A list from 08:00:30 without it (the truck has left by another computer): nothing is added.
    assert.deepEqual(ids(mergeOnSite([saved(6)], T0 + 30_000, trips)), [6]);
  });

  test("a saved record made here whose exit is kept here is hidden", () => {
    const trips = buildTrips([recordOp({ state: "applied", serverRecordId: 910, settledAt: "2026-11-19T07:00:00.000Z" }), exitOp()], catalogs);
    assert.deepEqual(ids(mergeOnSite([saved(6), saved(910, { clientKey: "record-000000000001" })], T0, trips)), [6]);
  });

  test("with no list from the server at all, what was made here still shows", () => {
    assert.deepEqual(ids(mergeOnSite(undefined, 0, buildTrips([recordOp()], catalogs))), [-3]);
  });
});

test("a pending scale receipt uses the same canonical name and ID as an online ticket", () => {
  const projects = [{ id: 17, name: "Casino" }, { id: 18, name: "Royale Casino" }];
  const op = recordOp({ record: { ...input, projectName: "Casino", projectId: 17 } });
  const trip = localRecord(op, { projects });
  assert.equal(trip.projectName, "Royale Casino");
  assert.equal(trip.projectId, 18);
  const pending = localRecord(op, { projects: projects.slice(0, 1) });
  assert.equal(pending.projectName, "Royale Casino");
  assert.equal(pending.projectId, null);
  assert.equal(op.record!.projectName, "Casino");
});
