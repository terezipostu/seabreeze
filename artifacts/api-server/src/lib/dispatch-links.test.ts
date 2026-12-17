import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { User } from "@workspace/db";
import type { RecordInput } from "./records";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "dispatch_links" });
process.env["LOG_LEVEL"] = "silent";
const { db, pool, usersTable, botRequestsTable, recordsTable, warehouseCargoTable, warehouseCargoRecordsTable } = await import("@workspace/db");
const { eq } = await import("drizzle-orm");
const { createRecordWithCargo, cancelRecord, restoreRecord, updateRecord } = await import("./records");
const { linkRecord } = await import("./cargo");
const { openDispatches, waitingDispatches, dispatchesFor } = await import("./warehouse-dispatch");

let operator: User, admin: User;
before(async () => {
  const users = await db.insert(usersTable).values([
    { username: "dispatch_operator", fullName: "Operator", role: "op_excel", passwordHash: "test-only" },
    { username: "dispatch_admin", fullName: "Admin", role: "admin", passwordHash: "test-only" },
  ]).returning();
  operator = users[0]!;
  admin = users[1]!;
});
after(async () => { await pool.end(); });

async function load(number: number, requestType: "release_act" | "leadership_act", documentNumber: number) {
  const [request] = await db.insert(botRequestsTable).values({
    number, documentNumber, requestType, sourceKind: "warehouse", kind: "exit",
    status: "approved", approvalStage: "final", decidedAt: new Date(), rawText: "",
    sender: { firstName: "Test", lastName: "Anbar", company: "Mərkəzi Anbar", position: "Anbardar", phone: "" },
    document: { area: "Mərkəzi Anbar", plate: "10-AA-001", responsible: "Test",
      items: [], purposes: [], purposeOther: "", obligationAcceptedAt: null },
  }).returning();
  await db.transaction(tx => openDispatches(tx, request!));
  const [cargo] = await db.select().from(warehouseCargoTable).where(eq(warehouseCargoTable.dispatchRequestId, request!.id));
  return cargo!.id;
}

function form(cargoId: number, documentNo: string): RecordInput {
  return {
    operationType: "release_act", plateNumber: "10 aa 001", direction: "out", exitAt: new Date(),
    senderCompanyName: "Mərkəzi Anbar", driverName: "Test", documentNo, cargo: { cargoId },
    lines: [{ productName: "Armatur" }],
  };
}
const register = (input: RecordInput) => createRecordWithCargo(input, operator, undefined, { operatorForm: true });

test("the selected act wins over the sender and matching plates/document numbers", async () => {
  const normal = await load(1, "release_act", 1);
  const leadership = await load(2, "leadership_act", 1);
  const waiting = () => waitingDispatches({ plate: "10AA001" }).then(rows => rows.map(row => row.cargoId));
  assert.deepEqual(await waiting(), [leadership, normal]);
  const input = form(leadership, "1");
  await assert.rejects(register({ ...input, plateNumber: "10-AA-002" }), /nömrəsi/);
  await assert.rejects(register({ ...input, operationType: "act", direction: "in", entryAt: input.exitAt, exitAt: null }), /yalnız çıxış/);
  assert.equal((await db.select().from(recordsTable)).length, 0);
  const result = await register(input);
  assert.ok(result.cargo?.linked && !result.cargo.opened);
  assert.equal(result.cargo.cargo.id, leadership);
  assert.equal((await db.select().from(warehouseCargoTable)).length, 2);
  const links = await db.select().from(warehouseCargoRecordsTable);
  assert.deepEqual(links.map(row => row.cargoId), [leadership]);
  assert.deepEqual(await waiting(), [normal]);
  await assert.rejects(updateRecord(result.created.id, { version: result.created.version, plateNumber: "10-AA-002" }, admin), /nömrəsi/);
  await register(form(normal, "1"));
});

test("concurrent registrations consume one act once, cancellation allows a replacement and guards restore", async () => {
  const cargoId = await load(3, "release_act", 2);
  const input = form(cargoId, "2");
  const status = async () => (await dispatchesFor([cargoId])).get(cargoId)?.status;
  assert.equal(await status(), "waiting");
  const results = await Promise.allSettled([register(input), register(input)]);
  const success = results.find(r => r.status === "fulfilled");
  const failure = results.find(r => r.status === "rejected");
  assert.ok(success && failure);
  assert.match(failure.reason.message, /artıq qeydə alınıb/);
  const first = success.value.created.id;
  assert.equal(await status(), "departed");
  await cancelRecord(first, "Test", admin);
  assert.equal(await status(), "waiting");
  await restoreRecord(first, admin);
  assert.equal(await status(), "departed");
  await assert.rejects(register(input), /artıq qeydə alınıb/);
  await cancelRecord(first, "Test", admin);
  const replacement = await register(input);
  assert.equal(await status(), "departed");
  await assert.rejects(restoreRecord(first, admin), /artıq qeydə alınıb/);
  const [cancelled] = await db.select().from(recordsTable).where(eq(recordsTable.id, first));
  assert.equal(cancelled?.status, "cancelled");
  assert.ok(replacement.cargo?.linked);
  assert.equal(replacement.cargo.cargo.id, cargoId);
  const links = await db.select().from(warehouseCargoRecordsTable).where(eq(warehouseCargoRecordsTable.cargoId, cargoId));
  assert.equal(links.length, 2);
});

test("manual relinking validates the same act and rolls back a rejected move", async () => {
  const cargoId = await load(4, "leadership_act", 2);
  const original = await register({ ...form(cargoId, "2"), cargo: null, plateNumber: "90-AA-123" });
  assert.ok(original.cargo?.linked);
  await assert.rejects(linkRecord(original.created.id, { cargoId }, admin), /nömrəsi/);
  const [unchanged] = await db.select().from(warehouseCargoRecordsTable).where(eq(warehouseCargoRecordsTable.recordId, original.created.id));
  assert.equal(unchanged?.cargoId, original.cargo.cargo.id);
});

test("a stale cargo choice cannot bypass approval or warehouse staff eligibility", async () => {
  const cargoId = await load(9, "release_act", 9);
  const input = form(cargoId, "9");
  const request = eq(botRequestsTable.number, 9);
  await db.update(botRequestsTable).set({ status: "pending" }).where(request);
  await assert.rejects(register(input), /çıxış qeydiyyatı mümkün deyil/);
  await db.update(botRequestsTable).set({ status: "approved", sourceKind: "standard", centralRelated: true }).where(request);
  await assert.rejects(register(input), /çıxış qeydiyyatı mümkün deyil/);
  assert.deepEqual(await db.select().from(warehouseCargoRecordsTable).where(eq(warehouseCargoRecordsTable.cargoId, cargoId)), []);
});
