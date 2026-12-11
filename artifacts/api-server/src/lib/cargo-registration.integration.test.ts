import { after, before, test } from "node:test";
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
const { createRecordWithCargo, registerExit } = await import("./records");
const { getCargo, listCargo, recordCargo } = await import("./cargo");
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
      receiverCompanyName: "Mərkəzi Anbar", readings: [reading("automatic-cargo-offline-gross", "gross", 22000, entryAt)], lines: [{ productName: "Qum" }] },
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
