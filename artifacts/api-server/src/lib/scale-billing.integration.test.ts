import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { User } from "@workspace/db";
import { stableGrossHex } from "@workspace/scale/testing";
import { SubmitOfflineOperationBody } from "@workspace/api-zod";
import type { RecordInput } from "./records";

process.env.DATABASE_URL = await prepareTestDatabase({ label: "fee_auto" });
process.env.LOG_LEVEL = "silent";
const { db, pool, usersTable, companiesTable, projectsTable } = await import("@workspace/db");
const { ensureRecordProjects } = await import("./record-projects");
const { ensureScaleBilling } = await import("./scale-billing");
const { confirmConnection } = await import("./scale-connection");
const { createRecord, registerExit, updateRecord, logReceiptPrint, cancelRecord, restoreRecord, recycleRecord } =
  await import("./records");
const { issueReceiptRange, submitOperation } = await import("./offline");
const { bakuDateString } = await import("./time");

let admin: User, operator: User;
let seq = 0;
function reading(kind: "gross" | "tare", at: Date) {
  const kg = kind === "gross" ? 25500 : 11000;
  return { kind, readAt: at, weightKg: kg, rawHex: stableGrossHex(kg), clientKey: randomUUID() };
}
function trip(data: Partial<RecordInput> = {}): RecordInput {
  const entryAt = new Date();
  return {
    operationType: "scale", direction: "in", entryAt,
    plateNumber: "10AA" + (100 + seq++), driverName: "Sınaq sürücüsü",
    senderCompanyName: "A MMC", receiverCompanyName: "B MMC", projectName: "Layihə A",
    readings: [reading("gross", entryAt)], lines: [{ productName: "Qum" }], ...data,
  };
}
async function finish(id: number, version = 1) {
  const exitAt = new Date();
  return registerExit(id, { exitAt, version, readings: [reading("tare", exitAt)] }, operator);
}
async function addRule(company: string, project: string, rate: number, side = "sender") {
  const result = await pool.query<{ id: number }>(`
    insert into sb_registration.billing_rules(company_id,project_id,side,rate,created_by)
    select c.id,p.id,$3,$4,$5 from companies c cross join projects p where c.name=$1 and p.name=$2 returning id`,
    [company, project, side, rate, admin.id]);
  return result.rows[0]!.id;
}
async function charges(id: number) {
  return (await pool.query(`select amount::int as amount from sb_registration.billing_entries
    where record_id=$1 and voided_at is null order by amount`, [id])).rows.map(r => r.amount);
}
before(async () => {
  // prepareTestDatabase resets public only. Rebuild the private schema in this isolated test database too.
  await pool.query("drop schema if exists sb_registration cascade; create schema sb_registration");
  await ensureRecordProjects();
  [admin, operator] = (await db.insert(usersTable).values([
    { username: "root", fullName: "Admin", role: "super_admin", passwordHash: "test-only" },
    { username: "operator", fullName: "Operator", role: "op_1c", passwordHash: "test-only" },
  ]).returning()) as [User, User];
  await db.insert(companiesTable).values([{ name: "A MMC" }, { name: "B MMC" }]);
  await db.insert(projectsTable).values(["A","B","C","D","E","F"].map(letter => ({ name: "Layihə " + letter })));
  await confirmConnection({ rawHex: stableGrossHex(25500), weightKg: 25500 }, admin);
  const prior = await createRecord(trip(), operator);
  await ensureScaleBilling();
  await ensureScaleBilling();
  await addRule("A MMC", "Layihə A", 525);
  await finish(prior.id);
  assert.deepEqual(await charges(prior.id), [], "installing billing never backfills existing records");
});
after(async () => { await pool.end(); });

test("charge once on exit only, preserve the rate across edits, void and restore on cancellation and bin", async () => {
  const r = await createRecord(trip(), operator, undefined, { operatorForm: true });
  assert.deepEqual(await charges(r.id), []);
  await finish(r.id);
  assert.deepEqual(await charges(r.id), [525]);
  await assert.rejects(pool.query("update sb_registration.billing_entries set amount=2 where record_id=$1", [r.id]));
  await assert.rejects(pool.query("delete from sb_registration.billing_entries where record_id=$1", [r.id]));
  await logReceiptPrint(r.id, operator);
  await updateRecord(r.id, { version: 2, note: "Test" }, admin);
  assert.equal((await pool.query("select from sb_registration.billing_entries where record_id=$1", [r.id])).rowCount, 1);
  await cancelRecord(r.id, "Test", admin, 3);
  assert.deepEqual(await charges(r.id), []);
  await restoreRecord(r.id, admin, 4);
  assert.deepEqual(await charges(r.id), [525]);
  await recycleRecord(r.id, 5, admin, false);
  assert.deepEqual(await charges(r.id), []);
  await recycleRecord(r.id, 6, admin, true);
  assert.deepEqual(await charges(r.id), [525]);
  await updateRecord(r.id, { version: 7, projectName: "Layihə B" }, admin);
  assert.deepEqual(await charges(r.id), []);
  await updateRecord(r.id, { version: 8, projectName: "Layihə A" }, admin);
  assert.deepEqual(await charges(r.id), [525]);
});

test("same company on another project, wrong side, admin record and Excel import are free", async () => {
  for (const input of [trip({ projectName: "Layihə B" }),
    trip({ senderCompanyName: "B MMC", receiverCompanyName: "A MMC" })]) {
    const r = await createRecord(input, operator);
    await finish(r.id);
    assert.deepEqual(await charges(r.id), []);
  }
  const other = await createRecord(trip(), admin);
  await finish(other.id);
  assert.deepEqual(await charges(other.id), []);
  const imported = await pool.query(`insert into records(plate_number,operation_type,origin,created_by_id)
    values ('10AA888','scale','historical_excel',$1) returning id`, [operator.id]);
  assert.equal((await pool.query("select from sb_registration.billing_tickets where record_id=$1",
    [imported.rows[0].id])).rowCount, 0);
});

test("new tariff applies prospectively, even if re-priced between entry and exit", async () => {
  const data = { projectName: "Layihə C" };
  const prior = await createRecord(trip(data), operator);
  const old = await addRule("B MMC", "Layihə C", 650, "receiver");
  const beforeChange = await createRecord(trip(data), operator);
  await assert.rejects(pool.query("update sb_registration.billing_rules set rate=1 where id=$1", [old]));
  await pool.query("update sb_registration.billing_rules set ends_at=now(),closed_by=$1 where id=$2", [admin.id,old]);
  await addRule("B MMC", "Layihə C", 900, "receiver");
  const afterChange = await createRecord(trip(data), operator);
  for (const row of [prior, beforeChange, afterChange]) await finish(row.id);
  assert.deepEqual(await charges(prior.id), []);
  assert.deepEqual(await charges(beforeChange.id), [650]);
  assert.deepEqual(await charges(afterChange.id), [900]);
});

test("one operator weighing for two paid projects posts 500 + 700 qəpik, and a third project is free", async () => {
  const first = await addRule("A MMC", "Layihə F", 500);
  await addRule("A MMC", "Layihə D", 700);
  await assert.rejects(addRule("A MMC", "Layihə D", 999, "receiver"), { code: "23505" });
  const rec = await createRecord(trip({
    projectName: "Layihə F", additionalProjectNames: ["Layihə D", "Layihə B"],
  }), operator, undefined, { operatorForm: true });
  assert.deepEqual(await charges(rec.id), []);
  await finish(rec.id);
  const amounts = await charges(rec.id);
  assert.deepEqual(amounts, [500, 700]);
  assert.equal(amounts.reduce((a, b) => a + b, 0), 1200);
  const main = async () => (await pool.query(
    "select id from sb_registration.billing_entries where record_id=$1 and rule_id=$2 and voided_at is null",
    [rec.id, first])).rows[0].id;
  const originalId = await main();
  await updateRecord(rec.id, { version: 2, additionalProjectNames: ["Layihə B"] }, admin);
  assert.deepEqual(await charges(rec.id), [500]);
  assert.equal(await main(), originalId);
  await updateRecord(rec.id, { version: 3, additionalProjectNames: ["Layihə D"] }, admin);
  assert.deepEqual(await charges(rec.id), [500, 700]);
  assert.equal(await main(), originalId);
  await cancelRecord(rec.id, "Test", admin, 4);
  assert.deepEqual(await charges(rec.id), []);
  await restoreRecord(rec.id, admin, 5);
  assert.deepEqual(await charges(rec.id), [500, 700]);
});

test("offline replays preserve all fees at capture time even if the tariff closed before delivery", async () => {
  const chosen = await addRule("A MMC", "Layihə E", 370);
  const deviceKey = randomUUID();
  const range = await issueReceiptRange(deviceKey, randomUUID(), operator);
  const record = trip({ projectName: "Layihə E", additionalProjectNames: ["Layihə A"] });
  const common = { deviceKey, userId: operator.id, onConflict: "store" };
  const op = SubmitOfflineOperationBody.parse({
    ...common, clientKey: randomUUID(), kind: "record", occurredAt: record.entryAt, record,
    receiptNo: bakuDateString(new Date()).slice(2, 4) + "-" + String(range.from).padStart(6, "0"),
  });
  assert.deepEqual(op.record?.additionalProjectNames, ["Layihə A"]);
  await pool.query("update sb_registration.billing_rules set ends_at=now(),closed_by=$1 where id=$2", [admin.id,chosen]);
  const created = await submitOperation(op, operator);
  assert.equal(created.state, "applied");
  assert.equal((await submitOperation(op, operator)).duplicate, true);
  const exitAt = new Date();
  const close = SubmitOfflineOperationBody.parse({
    ...common, clientKey: randomUUID(), kind: "exit", occurredAt: exitAt, recordId: created.recordId,
    exit: { version: 1, exitAt, readings: [reading("tare", exitAt)] },
  });
  // The delivery route restores this field after schema parsing.
  Object.assign(close.exit!, { version: 1 });
  assert.equal((await submitOperation(close, operator)).state, "applied");
  assert.equal((await submitOperation(close, operator)).duplicate, true);
  assert.deepEqual(await charges(created.recordId!), [370, 525]);
});
