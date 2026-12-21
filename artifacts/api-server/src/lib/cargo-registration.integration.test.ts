import { after, before, test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { User, Direction, CargoDirection } from "@workspace/db";
import { stableGrossHex } from "@workspace/scale/testing";
import { SubmitOfflineOperationBody } from "@workspace/api-zod";
import type { RecordInput, ReadingInput } from "./records";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "automatic_cargo" });
process.env["LOG_LEVEL"] ??= "silent";
const { db, pool, usersTable, companiesTable, warehouseCargoTable, warehouseCargoRecordsTable } = await import("@workspace/db");
const { eq, count } = await import("drizzle-orm");
const { createRecordWithCargo, registerExit, registrationQuery } = await import("./records");
const { getCargo, listCargo, recordCargo, listWarehouseCargoOverview } = await import("./cargo");
const { confirmConnection } = await import("./scale-connection");
const { issueReceiptRange, submitOperation } = await import("./offline");
const { bakuDateString } = await import("./time");

const users = {} as Record<"doc" | "scale" | "admin" | "root" | "warehouse", User>;
let centralId: number;
before(async () => {
  for (const [key, role] of [["doc", "op_excel"], ["scale", "op_1c"], ["admin", "admin"], ["root", "super_admin"], ["warehouse", "chief_storekeeper"]] as const) {
    const [row] = await db.insert(usersTable).values({ username: "auto_cargo_" + key, fullName: key, role, passwordHash: "test-only" }).returning();
    users[key] = row!;
  }
  const [central] = await db.insert(companiesTable).values({ name: "Mərkəzi Anbar" }).returning();
  centralId = central!.id;
  await confirmConnection({ rawHex: stableGrossHex(25000), weightKg: 25000 }, users.admin);
});
after(async () => { await pool.end(); });

const totalCargo = async () => Number((await db.select({ n: count() }).from(warehouseCargoTable))[0]!.n);
function invoice(no: string, plate: string, direction: Direction = "in"): RecordInput {
  const now = new Date();
  return {
    operationType: "invoice", direction,
    entryAt: direction === "out" ? null : now,
    exitAt: direction === "out" ? now : null,
    plateNumber: plate, driverName: "Test Driver",
    senderCompanyName: "Example Supplier", receiverCompanyName: "Mərkəzi Anbar",
    projectName: "Example Project", documentNo: no,
    lines: [{ productName: "Qum" }],
  };
}
function reading(key: string, kind: "gross" | "tare", kg: number, at: Date): ReadingInput {
  return { kind, rawHex: stableGrossHex(kg), weightKg: kg, readAt: at, clientKey: key };
}
async function checkLink(recordId: number, direction: CargoDirection) {
  const linked = await recordCargo(recordId);
  assert.ok(linked);
  assert.equal(linked.direction, direction);
  assert.equal(linked.list, "panel");
  const detail = await getCargo(linked.id, users.warehouse);
  assert.deepEqual(detail.records.map(r => r.recordId), [recordId]);
  const list = await listCargo({ list: "panel", direction }, users.warehouse);
  assert.ok(list.items.some(c => c.id === linked.id));
  return linked.id;
}

test("all document-creating roles automatically open the right central cargo without a manual choice", async () => {
  const beforeCount = await totalCargo();
  const incoming = await createRecordWithCargo({ ...invoice("AUTO-1", "10-AA-101"), receiverCompanyName: null, receiverCompanyId: centralId }, users.doc, undefined, { operatorForm: true });
  const outgoing = await createRecordWithCargo({ ...invoice("AUTO-2", "10-AA-102", "out"), receiverCompanyName: "Merkezi anbar" }, users.admin, undefined, { operatorForm: true });
  const dispatch = await createRecordWithCargo({ ...invoice("AUTO-3", "10-AA-103"), direction: "internal", senderCompanyName: "MƏRKƏZİ ANBAR", receiverCompanyName: "Example Site" }, users.root, undefined, { operatorForm: true });
  const ids = [await checkLink(incoming.created.id, "incoming"), await checkLink(outgoing.created.id, "outgoing"), await checkLink(dispatch.created.id, "outgoing")];
  assert.equal(new Set(ids).size, 3, "unrelated loads are not guessed from a shared company name");
  assert.equal(await totalCargo(), beforeCount + 3);
});

test("unrelated registrations do not create cargo, and rejected registrations do not consume cargo numbers", async () => {
  const beforeCount = await totalCargo();
  const ordinary = await createRecordWithCargo({ ...invoice("AUTO-4", "10-AA-104"), receiverCompanyName: "Example Mərkəzi Anbar" }, users.doc, undefined, { operatorForm: true });
  assert.equal(await recordCargo(ordinary.created.id), null);
  await assert.rejects(createRecordWithCargo({ ...invoice("AUTO-5", "10-AA-105"), lines: [] }, users.doc, undefined, { operatorForm: true }));
  assert.equal(await totalCargo(), beforeCount);
});

test("weighbridge entry and later Tara/exit update one linked cargo, not two", async () => {
  const beforeCount = await totalCargo();
  const entryAt = new Date(Date.now() - 60000);
  const made = await createRecordWithCargo({
    operationType: "scale", direction: "in", entryAt,
    plateNumber: "10-AA-106", driverName: "Test Driver", receiverCompanyName: "Mərkəzi Anbar",
    readings: [reading("automatic-cargo-scale-gross", "gross", 25000, entryAt)], lines: [{ productName: "Qum" }],
  }, users.scale, undefined, { operatorForm: true });
  const cargoId = await checkLink(made.created.id, "incoming");
  const exitAt = new Date();
  await registerExit(made.created.id, { exitAt, readings: [reading("automatic-cargo-scale-tare", "tare", 10000, exitAt)] }, users.scale);
  assert.equal((await recordCargo(made.created.id))?.id, cargoId);
  const detail = await getCargo(cargoId, users.warehouse);
  assert.equal(detail.records[0]?.netKg, 15000);
  assert.equal(detail.records.length, 1);
  assert.equal(await totalCargo(), beforeCount + 1);
});

test("offline creation automatically links once, even if the operation is delivered twice", async () => {
  const beforeCount = await totalCargo();
  const deviceKey = "auto-cargo-offline-device-0001";
  const range = await issueReceiptRange(deviceKey, "auto-cargo-offline-range-0001", users.scale);
  const entryAt = new Date(Date.now() - 120000);
  const op = SubmitOfflineOperationBody.parse({
    clientKey: "auto-cargo-offline-record-0001", deviceKey, userId: users.scale.id, kind: "record",
    occurredAt: entryAt, onConflict: "store",
    receiptNo: bakuDateString(new Date()).slice(2, 4) + "-" + String(range.from).padStart(6, "0"),
    record: { operationType: "scale", direction: "out", entryAt, plateNumber: "10-AA-107", driverName: "Test Driver",
      receiverCompanyName: "Mərkəzi Anbar", readings: [reading("automatic-cargo-offline-tare", "tare", 10000, entryAt)], lines: [{ productName: "Qum" }] },
  });
  const first = await submitOperation(op, users.scale);
  assert.equal(first.state, "applied");
  assert.ok(first.recordId);
  const second = await submitOperation(op, users.scale);
  assert.equal(second.recordId, first.recordId);
  assert.equal(second.duplicate, true);
  await checkLink(first.recordId, "outgoing");
  const links = await db.select().from(warehouseCargoRecordsTable).where(eq(warehouseCargoRecordsTable.recordId, first.recordId));
  assert.equal(links.length, 1);
  assert.equal(await totalCargo(), beforeCount + 1);
});

test("warehouse overview counts the selected period, filters directions and preserves each linked document's data", async () => {
  const now = new Date();
  const today = bakuDateString(now);
  const doc = await createRecordWithCargo({
    ...invoice("OVERVIEW-RECEIPT", "10-AA-108"), operationType: "scale_receipt",
    documentWeightKg: 18000, lines: [{ productName: "Qum" }, { productName: "Torpaq" }],
  }, users.doc, undefined, { operatorForm: true });
  const link = await recordCargo(doc.created.id);
  assert.ok(link);
  const filters = { dateFrom: today, dateTo: today };
  const all = await listWarehouseCargoOverview(filters, users.warehouse);
  const incoming = await listWarehouseCargoOverview({ ...filters, direction: "incoming" }, users.warehouse);
  const outgoing = await listWarehouseCargoOverview({ ...filters, direction: "outgoing" }, users.warehouse);
  assert.deepEqual(incoming.summary, all.summary);
  assert.deepEqual(outgoing.summary, all.summary);
  assert.equal(all.total, all.summary.total);
  assert.equal(incoming.total, all.summary.incoming);
  assert.equal(outgoing.total, all.summary.outgoing);
  assert.equal(all.summary.total, all.summary.incoming + all.summary.outgoing);
  const found = incoming.items.find(row => row.id === link.id);
  assert.ok(found);
  assert.equal(found.records.length, 1);
  assert.equal(found.records[0]?.plateNumber, doc.created.plateNumber);
  assert.deepEqual(found.records[0]?.products, ["Qum", "Torpaq"]);
  assert.equal(found.records[0]?.weightKg, 18000);
  assert.equal(found.records[0]?.weightKind, "document");
  assert.ok(outgoing.items.every(row => row.direction === "outgoing"));
  const empty = await listWarehouseCargoOverview({ dateFrom: "2001-01-01", dateTo: "2001-01-01", page: 99 }, users.warehouse);
  assert.deepEqual(empty, { summary: { total: 0, incoming: 0, outgoing: 0 }, total: 0, page: 1, pageSize: 20, items: [] });
  await assert.rejects(listWarehouseCargoOverview(filters, users.doc), /icazəniz yoxdur/);
});

test("old cargo remains visible with its status, even when no weighbridge document was linked", async () => {
  const [old] = await db.insert(warehouseCargoTable).values({
    number: 90001, origin: "bot", status: "cancelled", direction: "outgoing",
    createdAt: new Date("2002-02-02T08:00:00Z"),
  }).returning();
  const result = await listWarehouseCargoOverview({ dateFrom: "2002-02-02", dateTo: "2002-02-02" }, users.warehouse);
  assert.deepEqual(result.summary, { total: 1, incoming: 0, outgoing: 1 });
  assert.equal(result.items[0]?.id, old!.id);
  assert.equal(result.items[0]?.list, "cancelled");
  assert.deepEqual(result.items[0]?.records, []);
});

test("rapid desk entries keep the invoice guard, one audit row and one numbered cargo per save", async () => {
  const beforeCount = await totalCargo();
  const save = (number: string, plate: string, actor: User) =>
    createRecordWithCargo(invoice(number, plate), actor, undefined, { operatorForm: true, journal: { late: "" } });
  const attempts = await Promise.allSettled([
    save("FAST-QUEUE-1", "10-AA-151", users.doc),
    save("fast-queue-1", "10-AA-152", users.admin),
    save("FAST-QUEUE-2", "10-AA-153", users.doc),
    save("FAST-QUEUE-3", "10-AA-154", users.admin),
  ]);
  const duplicates = attempts.filter(a => a.status === "rejected");
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0]!.reason.status, 409);
  assert.equal(await totalCargo(), beforeCount + 3);
  const numbers = new Set<number>();
  for (const attempt of attempts) {
    if (attempt.status !== "fulfilled") continue;
    const { created, cargo, lineRows } = attempt.value;
    assert.ok(cargo?.linked);
    numbers.add(cargo.cargo.number);
    assert.equal(lineRows[0]?.recordId, created.id);
    const { rows } = await pool.query(`select
      (select count(*)::int from activity_log where record_id = $1 and action = 'record.create') as journal,
      (select count(*)::int from activity_log where record_id = $1 and action = 'cargo.link' and entity_id = $2) as cargo_journal,
      (select count(*)::int from record_versions where record_id = $1 and version = 1) as versions,
      (select count(*)::int from warehouse_cargo_records where record_id = $1 and cargo_id = $2) as links`,
      [created.id, cargo.cargo.id]);
    assert.deepEqual(rows, [{ journal: 1, cargo_journal: 1, versions: 1, links: 1 }]);
  }
  assert.equal(numbers.size, 3);
});

test("a refused link rolls the whole registration back, including the creation log", async () => {
  const prior = await pool.query("select count(*)::int as count from activity_log");
  await assert.rejects(createRecordWithCargo({
    ...invoice("REJECTED-LINK", "10-AA-161"), cargo: { cargoId: 2147483647 },
  }, users.admin, undefined, { operatorForm: true, journal: { late: "" } }), /Yük tapılmadı/);
  assert.equal((await pool.query("select id from records where document_no = 'REJECTED-LINK'")).rowCount, 0);
  assert.deepEqual((await pool.query("select count(*)::int as count from activity_log")).rows, prior.rows);
});

test("private registration helper keeps fast and legacy writers in the same numbering order", async t => {
  const install = readFileSync(new URL("../../../../local/registration-guard.sql", import.meta.url), "utf8");
  // This database is disposable, but its private schema can survive a previous test run.
  await pool.query(install);
  await pool.query(install);
  const old = process.env.SEABREEZE_REGISTRATION_GUARD;
  t.after(async () => {
    if (old === undefined) delete process.env.SEABREEZE_REGISTRATION_GUARD;
    else process.env.SEABREEZE_REGISTRATION_GUARD = old;
    await pool.query("drop function sb_registration.reserve_v1(text,boolean); drop schema sb_registration");
  });
  const input = (i: number) => ({ ...invoice("PAR-" + i, "10-AA-170"), vehicleMake: "Test make" });
  process.env.SEABREEZE_REGISTRATION_GUARD = "0";
  const legacy = await registrationQuery(input(0)).run();
  assert.ok(!legacy.guard);
  process.env.SEABREEZE_REGISTRATION_GUARD = "1";
  const prepared = await Promise.all(Array.from({ length: 12 }, (_, i) => registrationQuery(input(i)).run()));
  assert.ok(prepared.every(read => read.guard && !read.known.vehicle));
  const max = async () => (await pool.query("select max(number) as n from warehouse_cargo")).rows[0].n ?? 0;
  const prior = await max();
  const saved = await Promise.all(prepared.map((read, i) => createRecordWithCargo(input(i),
    i % 2 ? users.admin : users.doc, undefined, {
      prepared: i === 0 ? legacy : read, journal: { late: "" }, operatorForm: true,
    })));
  const numbers = saved.map(r => {
    assert.ok(r.cargo?.linked);
    assert.equal(r.created.vehicleMake, "Test make");
    return r.cargo.cargo.number;
  });
  assert.deepEqual(numbers.sort((a, b) => a - b), prepared.map((_, i) => prior + i + 1));
  const vehicle = await pool.query("select id, last_driver_id from vehicles where plate_number='10AA170'");
  assert.equal(vehicle.rowCount, 1);
  assert.ok(saved.every(r => r.created.vehicleId === vehicle.rows[0].id && r.created.driverId === vehicle.rows[0].last_driver_id));
  const last = await max();

  // Both readers saw the same free number. The second check must run under the
  // lock even when no cargo is opened, and return the winning ID to the form.
  for (const warehouse of [false, true]) {
    const first = { ...input(warehouse ? 21 : 20), receiverCompanyName: warehouse ? "Mərkəzi Anbar" : "Other site" };
    const second = { ...first, documentNo: first.documentNo!.toLowerCase() };
    const [a, b] = await Promise.all([registrationQuery(first).run(), registrationQuery(second).run()]);
    const race = await Promise.allSettled([
      createRecordWithCargo(first, users.doc, undefined, { prepared: a }),
      createRecordWithCargo(second, users.admin, undefined, { prepared: b }),
    ]);
    const winner = race.find(r => r.status === "fulfilled");
    const loser = race.find(r => r.status === "rejected");
    assert.ok(winner && loser);
    assert.equal(loser.reason.status, 409);
    assert.equal(loser.reason.extra.existingRecordId, winner.value.created.id);
    assert.equal(await max(), last + Number(warehouse));
  }
  // Foreign key failure after reservation cannot leave a vehicle, record,
  // warehouse number, or partial audit behind.
  const bad = { ...input(30), plateNumber: "10-AA-171" };
  const stale = await registrationQuery(bad).run();
  stale.known.products[0] = { id: 2147483647, name: "Removed product" };
  await assert.rejects(createRecordWithCargo(bad, users.doc, undefined, { prepared: stale, journal: { late: "" } }),
    (error: unknown) => error instanceof Error && (error.cause as { code?: string })?.code === "23503");
  assert.equal(await max(), last + 1);
  assert.equal((await pool.query("select id from vehicles where plate_number='10AA171'")).rowCount, 0);
  assert.equal((await pool.query("select id from records where document_no='PAR-30'")).rowCount, 0);
  await pool.query("comment on function sb_registration.reserve_v1(text,boolean) is null");
  assert.equal((await registrationQuery(input(31)).run()).guard, false);
});

test("an exact project match alone routes a backdated admin ticket on its selected day", async () => {
  const at = new Date("2025-09-12T20:30:00.000Z");
  const made = await createRecordWithCargo({
    ...invoice("PROJECT-DAY", "10-AA-241"), receiverCompanyName: "City Site",
    projectName: "Mərkəzi Anbar", entryAt: at,
  }, users.admin, undefined, { operatorForm: true });
  assert.ok(made.cargo?.linked);
  assert.equal(made.cargo.cargo.direction, "incoming");
  const day = await listWarehouseCargoOverview({ dateFrom: "2025-09-13", dateTo: "2025-09-13" }, users.warehouse);
  assert.equal(day.total, 1);
  assert.equal(day.items[0]?.records[0]?.recordId, made.created.id);
  assert.equal(day.items[0]?.createdAt.toISOString(), at.toISOString());
});

test("one project edit or restore links an unassigned record once, without relinking a chosen load", async () => {
  const { updateRecord, cancelRecord, restoreRecord } = await import("./records");
  const start = await totalCargo();
  const input = { ...invoice("EDIT-WH", "10-AA-242"), receiverCompanyName: "City Site", note: "Mərkəzi anbar" };
  const { created } = await createRecordWithCargo(input, users.admin);
  assert.equal(await recordCargo(created.id), null);
  const { updated } = await updateRecord(created.id, { version: created.version, projectName: "Merkezi Anbar" }, users.admin);
  const cargo = await recordCargo(created.id);
  assert.ok(cargo);
  await updateRecord(created.id, { version: updated.version, receiverCompanyName: "Mərkəzi anbar" }, users.admin);
  await cancelRecord(created.id, "Sınaq", users.admin);
  await restoreRecord(created.id, users.admin);
  assert.equal((await recordCargo(created.id))?.id, cargo.id);
  assert.equal(await totalCargo(), start + 1);
});

test("Excel operations route to the warehouse only when imported, with original weights, date and party", async () => {
  const { default: Excel } = await import("exceljs");
  const imports = await import("./imports/index");
  const wb = new Excel.Workbook();
  const sheet = wb.addWorksheet("Sınaq");
  sheet.addRow(["Tarix", "Əməliyyat növü", "NV nömrəsi", "Sənəd №", "Malın adı", "Layihə", "Göndərən",
    "Qəbul edən", "Tara", "Brutto", "Netto", "Sənəd üzrə çəki"]);
  const central = "Mərkəzi anbar";
  sheet.addRow(["06.01.2025", "Qaimə", "10-AA-250", "XLS-1", "Qum", central, null, null, null, null, null, 3200]);
  sheet.addRow(["06.01.2025", "Tərəzi çəkisi", "10-AA-251", null, "Qum", null, "Merkezi Anbar", null, 8500, 23000, 14500]);
  sheet.addRow(["06.01.2025", "Qaimə", "10-AA-252", "XLS-3", "Qum", central, null, central, null, null, null, 2000]);
  sheet.addRow(["06.01.2025", "Qaimə", "10-AA-253", "XLS-4", central, "Mərkəzi anbar 2", null, null, null, null, null, 6200]);
  const start = await totalCargo();
  const session = await imports.createSession(Buffer.from(await wb.xlsx.writeBuffer()), "Sınaq.xlsx", users.admin);
  await imports.validateSession(session.id);
  assert.equal(await totalCargo(), start);
  await imports.startRun(session.id, users.admin, false);
  await imports.whenIdle();
  const result = await imports.loadSession(session.id);
  assert.equal(result?.result?.importedRows, 4);
  assert.equal(await totalCargo(), start + 3);
  const day = await listWarehouseCargoOverview({ dateFrom: "2025-01-06", dateTo: "2025-01-06" }, users.warehouse);
  assert.deepEqual(day.summary, { total: 3, incoming: 2, outgoing: 1 });
  assert.deepEqual(day.items.flatMap(c => c.records.map(r => r.weightKg)).sort((a, b) => a! - b!), [2000, 3200, 14500]);
  assert.equal(day.items.find(c => c.direction === "outgoing")?.records[0]?.weightKind, "net");
});

test("reconciliation is staging-only, respects prior links and rolls back partial batches", async (t) => {
  const { reconcileStagingWarehouse, linkCentralWarehouseBatch, unassignedWarehouseRows } = await import("./cargo-reconcile");
  const original = process.env.PUBLIC_APP_URL;
  t.after(() => {
    if (original === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = original;
  });
  const start = await totalCargo();
  const { recordsTable, warehouseCargoHistoryTable } = await import("@workspace/db");
  const [first, second, manual, cancelled] = await db.insert(recordsTable).values(
    ["Mərkəzi Anbar", "Merkezi anbar", "MƏRKƏZİ ANBAR", "Merkezi Anbar", "Mərkəzi Anbar 2", "Other"].map((projectName, i) => ({
      operationType: "act" as const, origin: "historical_excel" as const, plateNumber: "10AA27" + i,
      status: i === 3 ? "cancelled" as const : "active" as const,
      createdById: users.admin.id, projectName, operationDate: new Date("2025-05-14T11:00:00Z"),
    })),
  ).returning();
  const [prior] = await db.select().from(warehouseCargoTable).limit(1);
  await db.insert(warehouseCargoHistoryTable).values({ cargoId: prior!.id, action: "record_unlinked", recordId: manual!.id });
  process.env.PUBLIC_APP_URL = "https://example.invalid";
  assert.deepEqual(await reconcileStagingWarehouse(), { linked: 0 });
  process.env.PUBLIC_APP_URL = "https://test.sbconstruction.az";
  await assert.rejects(reconcileStagingWarehouse(), /STAGE_WAREHOUSE_DATABASE/);
  assert.equal(await totalCargo(), start);
  await assert.rejects(db.transaction(async tx => {
    assert.equal(await linkCentralWarehouseBatch(tx, await unassignedWarehouseRows(tx), null), 2);
    throw new Error("test rollback");
  }), /test rollback/);
  assert.equal(await totalCargo(), start);
  const apply = () => db.transaction(async tx => linkCentralWarehouseBatch(tx, await unassignedWarehouseRows(tx), null));
  assert.deepEqual((await Promise.all([apply(), apply()])).sort(), [0, 2]);
  assert.equal(await apply(), 0);
  assert.equal(await totalCargo(), start + 2);
  assert.ok(await recordCargo(first!.id));
  assert.ok(await recordCargo(second!.id));
  assert.equal(await recordCargo(manual!.id), null);
  assert.equal(await recordCargo(cancelled!.id), null);
});
