/**
 * «Tərəzi məlumatlarının silinməsi» on an isolated database. Expectations are worked out by hand:
 *
 * Before: 3 records (2 lines each = 6 lines), 2 vehicles, 2 drivers, 2 companies, 1 project, 2 products,
 * 1 weighbridge upload with 4 source rows + 1 Daşınma upload with 2 rows, 5 bot requests
 * (3 ordinary: 2 pending + 1 approved, 2 from an Anbar müdiri number: 1 pending + 1 cancelled),
 * 1 photo + 1 notice on an ordinary request, 1 Mərkəzi Anbar cargo, 2 hauling receipts, 1 journal entry on a record,
 * 4 users, 1 bot number.
 * After: records 0, lines 0, vehicles 0, drivers 0, catalogs 0, uploads (scale) 0 with rows 0, ordinary requests 0;
 * kept: users 4, bot numbers 1, Anbar requests 2 (same numbers and statuses), cargo 1, Daşınma upload 1 with 2 rows,
 * hauling receipts 2, the journal entry with no record link, settings (receipt counter 77).
 * Receipt blocks: device D1 held block 1–200 and spent 3 numbers by records made at the post (2 saved + 1 waiting for a check).
 * After the wipe 3 stay counted as spent.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "scalewipe" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const db_ = await import("@workspace/db");
const {
  db, pool, usersTable, settingsTable, recordsTable, recordLinesTable, vehiclesTable, driversTable, companiesTable,
  projectsTable, productsTable, importSessionsTable, importRowsTable, botRequestsTable, botMediaTable, botOutboxTable,
  botNumbersTable, botDocumentSeriesTable, warehouseCargoTable, haulingReceiptsTable, activityLogTable, receiptRangesTable, syncConflictsTable,
} = db_;
const { count, eq } = await import("drizzle-orm");
const { default: app } = await import("../app");
const { botServices } = await import("../lib/bot-intake");
const { madeBeforeWipe } = await import("../lib/scale-wipe");

const cookies: Record<string, string> = {};
let server: Server, base = "";
const removedPhotos: string[] = [];
const oldStorage = botServices.storage;
const PHOTO = `bot/${"a".repeat(64)}`;

async function api(path: string, as?: string, body?: unknown) {
  const response = await fetch(`${base}/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(as ? { cookie: cookies[as]! } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = response.headers.get("content-type")?.includes("application/json") ? await response.json() as any : null;
  return { status: response.status, json };
}
const total = async (table: Parameters<typeof db.select>[0] extends never ? never : any) => (await db.select({ n: count() }).from(table))[0]!.n;
const sender = { firstName: "Sınaq", lastName: "Göndərən", position: "Mühəndis", company: "SeaBreeze", phone: "+994500000010" };

before(async () => {
  botServices.storage = { configured: () => true, async put() {}, async get() { return Buffer.from(""); }, async remove(k) { removedPhotos.push(k); } };
  const password = randomBytes(12).toString("hex");
  const passwordHash = await bcrypt.hash(password, 4);
  const users: Record<string, number> = {};
  for (const [key, role] of [["admin", "admin"], ["scale", "op_1c"], ["root", "super_admin"], ["other", "chief_storekeeper"]] as const) {
    const [u] = await db.insert(usersTable).values({ username: `sw_${key}`, fullName: key, role, passwordHash }).returning();
    users[key] = u!.id;
  }
  await db.insert(settingsTable).values({ id: 1, receiptCounter: 77 });
  await db.insert(botNumbersTable).values({ phone: "+994500000010", firstName: "Sınaq", lastName: "Göndərən", position: "Mühəndis", company: "SeaBreeze", kind: "standard" });
  const [company] = await db.insert(companiesTable).values([{ name: "Şirkət A" }, { name: "Şirkət B" }]).returning();
  await db.insert(projectsTable).values({ name: "Layihə 1" });
  await db.insert(productsTable).values([{ name: "Qum" }, { name: "Çınqıl" }]);
  const [d1] = await db.insert(driversTable).values([{ fullName: "Sürücü 1" }, { fullName: "Sürücü 2" }]).returning();
  await db.insert(vehiclesTable).values([{ plateNumber: "10AA001" }, { plateNumber: "10AA002" }]);
  const recs = await db.insert(recordsTable).values([1, 2, 3].map((i) => ({
    operationType: "scale" as const, direction: "in" as const, plateNumber: `10AA00${i}`, createdById: users["scale"]!,
    entryAt: new Date(), companyId: company!.id, driverId: d1!.id, receiptNo: `26-00000${i}`, clientKey: i < 3 ? `ck-${i}` : null,
  }))).returning();
  for (const r of recs) await db.insert(recordLinesTable).values([{ recordId: r.id, productName: "Qum", quantity: 1, unit: "ton" }, { recordId: r.id, productName: "Çınqıl", quantity: 2, unit: "ton" }]);
  await db.insert(activityLogTable).values({ actorName: "Operator", action: "record.create", entityType: "record", entityId: recs[0]!.id, recordId: recs[0]!.id, summary: "Qorunan jurnal" });
  await db.insert(botDocumentSeriesTable).values({ requestType: "release_act", lastNumber: 12 });
  await db.insert(receiptRangesTable).values({ deviceKey: "D1", fromNo: 1, toNo: 200 });
  await db.insert(syncConflictsTable).values({
    deviceKey: "D1", clientKey: "held-1", kind: "record", status: "pending", userId: users["scale"]!, userName: "Operator", reason: "Yoxlama", occurredAt: new Date(), payload: {}, plateNumber: "10AA009", receiptNo: "26-000009",
  } as any);
  const [scale] = await db.insert(importSessionsTable).values({ fileName: "tarixi.xlsx", uploadedById: users["scale"]!, status: "done", department: "scale" }).returning();
  const [haul] = await db.insert(importSessionsTable).values({ fileName: "dasinma.xlsx", uploadedById: users["scale"]!, status: "done", department: "hauling" }).returning();
  await db.insert(importRowsTable).values([1, 2, 3, 4].map((n) => ({ sessionId: scale!.id, rowNo: n, cells: ["x"] })) as any);
  await db.insert(importRowsTable).values([1, 2].map((n) => ({ sessionId: haul!.id, rowNo: n, cells: ["y"] })) as any);
  const mk = (number: number, status: "pending" | "approved" | "cancelled", sourceKind: "standard" | "warehouse") => ({
    number, kind: "entry" as const, status, sourceKind, sender, rawText: "sınaq", plate: `10-WH-${number}`,
  });
  const reqs = await db.insert(botRequestsTable).values([
    mk(101, "pending", "standard"), mk(102, "pending", "standard"), mk(103, "approved", "standard"),
    mk(201, "pending", "warehouse"), mk(202, "cancelled", "warehouse"),
  ]).returning();
  await db.insert(botMediaTable).values({ messageId: "m1", objectKey: PHOTO, mimeType: "image/png", size: 5, sender, requestId: reqs[0]!.id });
  await db.insert(botOutboxTable).values({ requestId: reqs[0]!.id, kind: "manager_request" });
  await db.insert(warehouseCargoTable).values({ number: 1, origin: "panel", direction: "incoming", status: "pending" } as any);
  await db.insert(haulingReceiptsTable).values([{ extId: "r1", unloadedAt: new Date() }, { extId: "r2", unloadedAt: new Date() }] as any);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const key of ["admin", "root", "scale", "other"]) {
    const r = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: `sw_${key}`, password }) });
    assert.equal(r.status, 200);
    cookies[key] = r.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
  }
});
after(async () => {
  botServices.storage = oldStorage;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

describe("Tərəzi məlumatlarının silinməsi", () => {
  test("only Super Admin sees or runs it; the status counts what goes and what stays", async () => {
    // Texniki Admin (role admin) and Super Admin may; every other role may not.
    assert.equal((await api("/system/scale-wipe", "admin")).status, 200);
    for (const who of ["scale", "other"]) {
      assert.equal((await api("/system/scale-wipe", who)).status, 403, who);
      assert.equal((await api("/system/scale-wipe", who, { phrase: "SIL", restorePointConfirmed: true })).status, 403, who);
    }
    assert.equal(await total(recordsTable), 3);
    assert.equal((await api("/system/scale-wipe")).status, 401);
    const s = (await api("/system/scale-wipe", "root")).json;
    const n = (list: any[], key: string) => list.find((x) => x.key === key).count;
    assert.equal(s.lastWipedAt, null);
    for (const [key, want] of [["records", 3], ["recordLines", 6], ["vehicles", 2], ["drivers", 2], ["companies", 2], ["projects", 1], ["products", 2], ["importSessions", 1], ["importRows", 4], ["botRequests", 3], ["botMedia", 1], ["syncConflicts", 1]] as const)
      assert.equal(n(s.removes, key), want, key);
    for (const [key, want] of [["warehouseRequests", 2], ["cargo", 1], ["haulingImportSessions", 1], ["haulingReceipts", 2], ["botNumbers", 1], ["users", 4]] as const)
      assert.equal(n(s.keeps, key), want, key);
  });

  test("a wrong phrase or a missing restore-point confirmation deletes nothing", async () => {
    assert.equal((await api("/system/scale-wipe", "root", { phrase: "sil2", restorePointConfirmed: true })).status, 400);
    assert.equal((await api("/system/scale-wipe", "root", { phrase: "SIL", restorePointConfirmed: false })).status, 400);
    assert.equal(await total(recordsTable), 3);
    assert.equal(await total(botRequestsTable), 5);
  });

  test("the wipe removes the Tərəzi data for real and keeps everything else", async () => {
    const r = await api("/system/scale-wipe", "root", { phrase: "SIL", restorePointConfirmed: true });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.ok(r.json.lastWipedAt);
    for (const table of [recordsTable, recordLinesTable, vehiclesTable, driversTable, companiesTable, projectsTable, productsTable, syncConflictsTable, botMediaTable, botOutboxTable])
      assert.equal(await total(table), 0);
    const sessions = await db.select().from(importSessionsTable);
    assert.deepEqual(sessions.map((s) => s.department), ["hauling"]);
    const rows = await db.select().from(importRowsTable);
    assert.equal(rows.length, 2);
    assert.equal(rows.every((x) => x.sessionId === sessions[0]!.id), true);
    // Ordinary requests are gone, the Anbar müdiri's stay with their numbers and statuses.
    const left = await db.select().from(botRequestsTable).orderBy(botRequestsTable.number);
    assert.deepEqual(left.map((x) => [x.number, x.status, x.sourceKind]), [[201, "pending", "warehouse"], [202, "cancelled", "warehouse"]]);
    assert.equal(await total(usersTable), 4);
    assert.equal(await total(botNumbersTable), 1);
    assert.equal(await total(warehouseCargoTable), 1);
    // The document number series is not a Tərəzi record: a number of an act is never handed out twice.
    assert.equal((await db.select().from(botDocumentSeriesTable))[0]!.lastNumber, 12);
    assert.equal(await total(haulingReceiptsTable), 2);
    const [log] = await db.select().from(activityLogTable).where(eq(activityLogTable.action, "record.create"));
    assert.equal(log!.summary, "Qorunan jurnal");
    assert.equal(log!.recordId, null);
    const [settings] = await db.select().from(settingsTable);
    assert.equal(settings!.receiptCounter, 77);
    assert.ok(settings!.scaleWipedAt);
    assert.deepEqual(removedPhotos, [PHOTO]);
    // Receipt numbers already spent by the post computer are not given out again.
    const [block] = await db.select().from(receiptRangesTable);
    assert.equal(block!.usedBeforeReset, 3);
  });

  test("the figures read zero afterwards, in every place that counts records", async () => {
    const summary = (await api("/dashboard/summary", "root")).json;
    for (const key of ["recordsToday", "entriesToday", "exitsToday", "scaleNetKgToday", "documentNetKgToday", "historicalKgToday", "historicalRecordsToday"])
      assert.equal(summary[key], 0, key);
    assert.equal((await api("/records", "root")).json.total, 0);
    const daily = await api("/reports/daily?date=" + new Date().toISOString().slice(0, 10), "root");
    assert.equal(daily.status, 200);
    assert.equal(JSON.stringify(daily.json).includes("10AA00"), false);
    assert.equal((await api("/vehicles", "root")).json.total ?? (await api("/vehicles", "root")).json.length, 0);
  });

  test("one Müraciətlər list: ordinary requests are gone, Anbar ones show with the same number and status, filtered by type and direction", async () => {
    const all = (await api("/bot/requests?status=pending", "root")).json;
    assert.deepEqual(all.items.map((x: any) => x.number), [201]);
    assert.equal(all.items[0].sourceKind, "warehouse");
    const cancelled = (await api("/bot/requests?status=cancelled&requestType=warehouse", "root")).json;
    assert.deepEqual(cancelled.items.map((x: any) => [x.number, x.status]), [[202, "cancelled"]]);
    // Document type and source are independent. The only surviving regular request is the warehouse entry.
    const regular = (await api("/bot/requests?status=pending&requestType=regular", "root")).json;
    assert.deepEqual(regular.items.map((x: any) => [x.number, x.sourceKind]), [[201, "warehouse"]]);
    assert.equal((await api("/bot/requests?status=pending&kind=exit", "root")).json.total, 0);
    assert.equal((await api("/bot/requests?status=pending&kind=entry", "root")).json.total, 1);
    // The decision of the Departament Müdiri's side shows in both lists, one row, one status.
    const decided = await api("/bot/requests/" + all.items[0].id + "/decision", "admin", { status: "approved" });
    assert.equal(decided.status, 200);
    assert.deepEqual((await api("/bot/requests?status=approved&requestType=warehouse", "root")).json.items.map((x: any) => x.number), [201]);
    assert.equal((await api("/bot/requests?status=pending", "root")).json.total, 0);
  });

  test("an operation made before the wipe and kept on a post computer is closed, not applied; a later one is not blocked", async () => {
    const [{ id }] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.username, "sw_admin"));
    const before = new Date(Date.now() - 3_600_000);
    assert.equal(await madeBeforeWipe(before), true);
    assert.equal(await madeBeforeWipe(new Date(Date.now() + 60_000)), false);
    const op = {
      clientKey: "op-stale-1-0123456789abcdef", deviceKey: "post-computer-one-0001", kind: "record", occurredAt: before.toISOString(), onConflict: "store", userId: id, receiptNo: "26-000050",
      record: { operationType: "scale", direction: "in", entryAt: before.toISOString(), plateNumber: "10AA777", readings: [], lines: [{ productName: "Qum" }] },
    };
    const r = await api("/offline/operations", "admin", op);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.state, "closed");
    assert.match(r.json.reason, /silindiyi/);
    assert.equal(r.json.recordId, null);
    assert.equal(await total(recordsTable), 0);
    assert.equal(await total(vehiclesTable), 0);
    const again = await api("/offline/operations", "admin", op);
    assert.equal(again.json.state, "closed");
    assert.equal(await total(recordsTable), 0);
  });

  test("it can be run again and nothing comes back", async () => {
    const r = await api("/system/scale-wipe", "root", { phrase: "SIL", restorePointConfirmed: true });
    assert.equal(r.status, 200);
    assert.equal(await total(recordsTable), 0);
    assert.equal((await db.select().from(importSessionsTable)).length, 1);
    assert.equal(await total(botRequestsTable), 2);
  });

  test("Texniki Admin can run it too and it is journaled with the amounts; Super Admin's own runs left no entry", async () => {
    const entries = () => db.select().from(activityLogTable).where(eq(activityLogTable.action, "system.scale_wipe"));
    assert.equal((await entries()).length, 0, "the Super Admin runs above wrote nothing");
    // Fresh Tərəzi data for the Texniki Admin to remove.
    await db.insert(vehiclesTable).values([{ plateNumber: "10ZZ001" }, { plateNumber: "10ZZ002" }, { plateNumber: "10ZZ003" }]);
    // A wrong phrase is refused and leaves nothing in the journal.
    assert.equal((await api("/system/scale-wipe", "admin", { phrase: "yox", restorePointConfirmed: true })).status, 400);
    assert.equal((await entries()).length, 0);
    assert.equal(await total(vehiclesTable), 3);
    const r = await api("/system/scale-wipe", "admin", { phrase: "SIL", restorePointConfirmed: true });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(await total(vehiclesTable), 0);
    const [entry] = await entries();
    assert.equal((await entries()).length, 1);
    assert.deepEqual([entry!.actorName, entry!.actorRole, entry!.entityType], ["admin", "admin", "system"]);
    assert.equal((entry!.details as any).removed.vehicles, 3);
    assert.match(entry!.summary, /Tərəzi məlumatları silindi/);
    // Everything that was kept is still there.
    assert.equal(await total(usersTable), 4);
    assert.equal(await total(botNumbersTable), 1);
  });
});
