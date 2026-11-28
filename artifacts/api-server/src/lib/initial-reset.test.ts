import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { captureXlsx } from "../test/xlsx";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "reset" });
process.env["LOG_LEVEL"] = "silent";
const {
  db, pool, usersTable, settingsTable, companiesTable, recordsTable,
  recordLinesTable, activityLogTable, importSessionsTable, importSheetsTable,
  importRowsTable, importFilesTable,
} = await import("@workspace/db");
const { count, eq } = await import("drizzle-orm");
const reset = await import("./initial-reset");
const { sha256 } = await import("./imports/workbook");

let recordId: number;
let sessionId: number;
let rowId: number;
let userId: number;
let file: Buffer;
const sourceCells = ["03.02.2026", "Akt", "10AA001", "Mənbədəki ad"];

before(async () => {
  const [user] = await db.insert(usersTable).values({ username: "reset_test", fullName: "Sınaq istifadəçisi", role: "super_admin", passwordHash: "not-a-password" }).returning();
  userId = user!.id;
  await db.insert(settingsTable).values({ id: 1, receiptCounter: 400 });
  await db.insert(companiesTable).values({ name: "Qorunan şirkət" });
  const [session] = await db.insert(importSessionsTable).values({ fileName: "ilkin.xlsx", uploadedById: userId, status: "uploaded" }).returning();
  sessionId = session!.id;
  const [sheet] = await db.insert(importSheetsTable).values({ sessionId, sheetNo: 1, name: "Fevral", headers: ["Tarix", "Növ", "NV", "Şirkət"], selected: false }).returning();
  const [row] = await db.insert(importRowsTable).values({ sessionId, sheetId: sheet!.id, rowNo: 2, cells: sourceCells, fixes: { "3": "Düzəliş" } }).returning();
  rowId = row!.id;
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Fevral").addRow(sourceCells);
  file = Buffer.from(await wb.xlsx.writeBuffer());
  await db.insert(importFilesTable).values({ sessionId, sha256: sha256(file), sizeBytes: file.length, data: file });
  const [record] = await db.insert(recordsTable).values({ operationType: "act", direction: "in", plateNumber: "10AA001", documentNo: "A-1", createdById: userId, entryAt: new Date("2026-02-03T06:00:00Z") }).returning();
  recordId = record!.id;
  await db.insert(recordLinesTable).values({ recordId, productName: "Qum", quantity: 2, unit: "ton" });
  await db.insert(activityLogTable).values({ actorName: "Əvvəlki operator", action: "record.create", entityType: "record", entityId: recordId, recordId, summary: "Qorunan jurnal" });
});

after(async () => { await pool.end(); });

describe("İlkin sıfırlama — yalnız ayrılmış test bazası", () => {
  test("requires the phrase, a restore-point confirmation and a downloaded export", async () => {
    await assert.rejects(reset.runInitialReset({ phrase: "wrong", restorePointConfirmed: true }), /SIFIRLA/);
    await assert.rejects(reset.runInitialReset({ phrase: reset.RESET_PHRASE, restorePointConfirmed: false }), /bərpa nöqtəsi/);
    await assert.rejects(reset.runInitialReset({ phrase: reset.RESET_PHRASE, restorePointConfirmed: true }), /ixrac/i);
    assert.equal((await db.select({ n: count() }).from(recordsTable))[0]!.n, 1);
    assert.equal((await reset.getInitialResetStatus()).done, false);
  });

  test("exports the actual record and makes only that snapshot eligible", async () => {
    const wb = await captureXlsx(reset.downloadResetExport);
    const sheet = wb.getWorksheet("Qeydlər");
    assert.ok(sheet);
    const all = JSON.stringify(sheet.getSheetValues());
    assert.ok(all.includes("10AA001"));
    assert.ok(all.includes("A-1"));
    const status = await reset.getInitialResetStatus();
    assert.equal(status.exportFresh, true);
    assert.equal(status.removes.find((x) => x.key === "panelRecords")?.count, 1);
  });

  test("a record changed after the export prevents deletion of anything", async () => {
    await db.update(recordsTable).set({ note: "İxracdan sonra dəyişib", updatedAt: new Date() }).where(eq(recordsTable.id, recordId));
    assert.equal((await reset.getInitialResetStatus()).exportFresh, false);
    await assert.rejects(reset.runInitialReset({ phrase: reset.RESET_PHRASE, restorePointConfirmed: true }), /ixrac/i);
    assert.equal((await db.select({ n: count() }).from(recordsTable))[0]!.n, 1);
    assert.equal((await db.select({ n: count() }).from(recordLinesTable))[0]!.n, 1);
    assert.equal((await reset.getInitialResetStatus()).done, false);
  });

  test("removes operations but preserves sources, corrections, accounts, catalogs, journal and the receipt counter", async () => {
    await captureXlsx(reset.downloadResetExport);
    const status = await reset.runInitialReset({ phrase: reset.RESET_PHRASE, restorePointConfirmed: true });
    assert.equal(status.done, true);
    assert.equal((await db.select({ n: count() }).from(recordsTable))[0]!.n, 0);
    assert.equal((await db.select({ n: count() }).from(recordLinesTable))[0]!.n, 0);
    assert.equal((await db.select({ n: count() }).from(usersTable))[0]!.n, 1);
    assert.equal((await db.select({ n: count() }).from(companiesTable))[0]!.n, 1);
    const [row] = await db.select().from(importRowsTable).where(eq(importRowsTable.id, rowId));
    assert.deepEqual(row!.cells, sourceCells);
    assert.deepEqual(row!.fixes, { "3": "Düzəliş" });
    const [original] = await db.select().from(importFilesTable).where(eq(importFilesTable.sessionId, sessionId));
    assert.deepEqual(original!.data, file);
    const [log] = await db.select().from(activityLogTable);
    assert.equal(log!.summary, "Qorunan jurnal");
    assert.equal(log!.recordId, null);
    const [settings] = await db.select().from(settingsTable);
    assert.equal(settings!.receiptCounter, 400);
    assert.ok(settings!.initialResetAt);
  });

  test("cannot be run or exported a second time", async () => {
    await assert.rejects(reset.runInitialReset({ phrase: reset.RESET_PHRASE, restorePointConfirmed: true }), /yalnız bir dəfə/);
    await assert.rejects(captureXlsx(reset.downloadResetExport), /artıq icra olunub/);
    assert.equal((await db.select({ n: count() }).from(activityLogTable))[0]!.n, 1);
  });
});
