/**
 * «İlkin sıfırlama» on a small database counted by hand (`<db>_resetkeep_test`):
 * what goes, what stays, and what the kept source rows become afterwards.
 * The guards of the operation (phrase, export, one time only) are in
 * `initial-reset.test.ts`.
 *
 * Before the reset
 *
 *   Soraqçalar (S = one of the example names old installs were given by code)
 *     companies | «SeaBreeze Construction MMC» S | used by nothing                 | removed
 *               | «Azərinşaat MMC»             S | owner of vehicle 10AA001        | kept
 *               | «Qaradağ Sement ASC»         S | sender of panel record P1 only  | removed
 *               | «Qum Karxanası MMC»            | added by a person               | kept
 *     projects  | «Yol infrastrukturu»         S | project of historical record H1 | kept
 *               | «SeaBreeze Resort — Blok A»  S | used by nothing                 | removed
 *     products  | «Qum»                        S | line of H1 and H2               | kept
 *               | «Beton»                      S | line of panel record P1 only    | removed
 *               | «Kərpic»                     S | used by nothing                 | removed
 *               | «Daş»                          | added by a person               | kept
 *     → 5 example names go; 2 companies, 1 project, 2 products stay.
 *
 *   Records made in the panel (5)
 *     P1 | invoice, sender «Qaradağ Sement ASC», line «Beton»; one open correction request; one journal entry
 *     P2 | scale, made without connection on computer D1, receipt 26-000003 (D1's block 1–10)
 *     P3 | scale, made without connection on computer D1, receipt 26-000012 (D1's block 11–20)
 *     P4 | scale, made without connection on computer D2, receipt 26-000025 (D2's block 21–30)
 *     P5 | scale, made with connection, receipt 26-000041 (no block)
 *
 *   Operations waiting on «Yoxlama gözləyənlər» (4)
 *     D1 | new record | waiting       | its number is spent
 *     D1 | new record | closed        | its number is spent
 *     D1 | new record | accepted      | became a record — counted there, not here
 *     D1 | exit       | waiting       | an exit takes no number
 *     → numbers spent before the reset: D1 = P2 + P3 + 2 = 4, written on D1's latest block (11–20);
 *       D2 = P4 = 1, written on its only block.
 *
 *   An upload from before v2.6 — «Köhnə uçot.xlsx», header in row 1, every row an «arxiv» record
 *     row | Tarix      | Növ           | NV        | Sənəd | Mal | Miqdar | Vahid | Tara | Brutto | Netto | old record
 *       2 | 05.10.2026 | Tərəzi çəkisi | 10-AA-001 |       | Qum |        |       | 9500 | 24500  | 15000 | H1 (project «Yol infrastrukturu», line «Qum»)
 *       3 | 06.10.2026 | Qaimə         | 20-BB-010 | QM-1  | Qum | 40     | ton   |      |        |       | H2 (line «Qum»)
 *       4 | 07.10.2026 |               | 30-CC-020 | QM-2  | Qum | 5      | ton   |      |        |       | H3 (type not assigned)
 *       5 | 08.10.2026 | Tərəzi çəkisi | 10-AA-001 |       | Qum |        |       | 9500 | 24t    |       | H4; Brutto corrected to 24000 beside the cell
 *
 *   Daşınma: 2 unloading receipts, 1 shift, 1 card, 1 unloading point.
 *
 * After the reset the four source rows are processed again under the new rules
 *     row 2 → scale record 9500 / 24500 / 15000
 *     row 3 → invoice record, 40 «ton»
 *     row 4 → set aside: the type cell is empty (the old import had made a record of it)
 *     row 5 → scale record 9500 / 24000 / 14500 — the correction is used, Netto = 24000 − 9500
 *   → 3 records, 1 row waiting in «Xətalı sətirlər».
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import type { Response } from "express";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { User } from "@workspace/db";
import type { PgTable } from "drizzle-orm/pg-core";
import { captureXlsx } from "../test/xlsx";
import { TEST_USERS, baku, type UserKey } from "../test/records-fixture";

// `@workspace/db` opens its pool from DATABASE_URL the moment it is imported.
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "resetkeep" });
process.env["LOG_LEVEL"] ??= "silent";

const {
  db,
  pool,
  usersTable,
  settingsTable,
  companiesTable,
  projectsTable,
  productsTable,
  vehiclesTable,
  recordsTable,
  recordLinesTable,
  correctionRequestsTable,
  activityLogTable,
  syncConflictsTable,
  receiptRangesTable,
  haulingReceiptsTable,
  haulingShiftsTable,
  haulingPointsTable,
  importSessionsTable,
  importSheetsTable,
  importRowsTable,
} = await import("@workspace/db");
const { asc, count, eq } = await import("drizzle-orm");
const reset = await import("./initial-reset");
const imports = await import("./imports");
const { formatBakuDate } = await import("./time");

const D1 = "post-computer-one-0001";
const D2 = "post-computer-two-0002";

const HEADERS = ["Tarix", "Növ", "NV", "Sənəd", "Mal", "Miqdar", "Vahid", "Tara", "Brutto", "Netto"];
/** The column choices as the import before v2.6 kept them: by column name, the day under «entry time». */
const OLD_MAPPING: Record<string, string> = {
  Tarix: "entryAt",
  Növ: "operationTypeLabel",
  NV: "plateNumber",
  Sənəd: "documentNo",
  Mal: "productName",
  Miqdar: "quantity",
  Vahid: "unit",
  Tara: "tareKg",
  Brutto: "grossKg",
  Netto: "netKg",
};
const SOURCE: Record<number, string[]> = {
  2: ["05.10.2026", "Tərəzi çəkisi", "10-AA-001", "", "Qum", "", "", "9500", "24500", "15000"],
  3: ["06.10.2026", "Qaimə", "20-BB-010", "QM-1", "Qum", "40", "ton", "", "", ""],
  4: ["07.10.2026", "", "30-CC-020", "QM-2", "Qum", "5", "ton", "", "", ""],
  5: ["08.10.2026", "Tərəzi çəkisi", "10-AA-001", "", "Qum", "", "", "9500", "24t", ""],
};
/** Position 8 is «Brutto». */
const FIX = { "8": "24000" };

const users = {} as Record<UserKey, User>;
let sessionId: number;

async function total(table: PgTable): Promise<number> {
  const [row] = await db.select({ n: count() }).from(table);
  return Number(row!.n);
}

const names = async (table: typeof companiesTable | typeof projectsTable | typeof productsTable): Promise<string[]> =>
  (await db.select({ name: table.name }).from(table).orderBy(asc(table.id))).map((r) => r.name);

const pairs = (list: { key: string; count: number }[]): [string, number][] => list.map((x) => [x.key, x.count]);

before(async () => {
  const rows = await db
    .insert(usersTable)
    .values(TEST_USERS.map((u) => ({ username: u.username, fullName: u.fullName, role: u.role, passwordHash: "test-only" })))
    .returning();
  TEST_USERS.forEach((u, i) => {
    users[u.key] = rows[i]!;
  });
  await db.insert(settingsTable).values({ id: 1, receiptCounter: 41 });

  const company = Object.fromEntries(
    (
      await db
        .insert(companiesTable)
        .values([{ name: "SeaBreeze Construction MMC" }, { name: "Azərinşaat MMC" }, { name: "Qaradağ Sement ASC" }, { name: "Qum Karxanası MMC" }])
        .returning()
    ).map((c) => [c.name, c.id]),
  );
  const project = Object.fromEntries(
    (await db.insert(projectsTable).values([{ name: "Yol infrastrukturu" }, { name: "SeaBreeze Resort — Blok A" }]).returning()).map((p) => [p.name, p.id]),
  );
  const product = Object.fromEntries(
    (await db.insert(productsTable).values([{ name: "Qum" }, { name: "Beton" }, { name: "Kərpic" }, { name: "Daş" }]).returning()).map((p) => [p.name, p.id]),
  );
  await db.insert(vehiclesTable).values({ plateNumber: "10AA001", ownerCompanyId: company["Azərinşaat MMC"] });

  // --- records made in the panel
  const entryAt = baku("10.11.2026 09:00");
  const op = users.op1c.id;
  const scale = { operationType: "scale" as const, direction: "in" as const, entryAt, createdById: op, grossKg: 24000, weightSource: "scale" as const };
  const [p1] = await db
    .insert(recordsTable)
    .values([
      { operationType: "invoice", direction: "in", entryAt, createdById: op, plateNumber: "40DD030", documentNo: "QM-9", senderCompanyId: company["Qaradağ Sement ASC"], weightSource: "none" },
      { ...scale, plateNumber: "10AA001", receiptNo: "26-000003", clientKey: "made-offline-on-d1-first" },
      { ...scale, plateNumber: "10AA001", receiptNo: "26-000012", clientKey: "made-offline-on-d1-second" },
      { ...scale, plateNumber: "10AA001", receiptNo: "26-000025", clientKey: "made-offline-on-d2" },
      { ...scale, plateNumber: "10AA001", receiptNo: "26-000041" },
    ])
    .returning();
  await db.insert(recordLinesTable).values({ recordId: p1!.id, productId: product["Beton"], productName: "Beton", quantity: 8, unit: "m3" });
  await db.insert(correctionRequestsTable).values({ recordId: p1!.id, field: "documentNo", reason: "Nömrə səhv yazılıb", requestedById: op });
  await db.insert(activityLogTable).values({ actorName: "Elçin Operator", action: "record.create", entityType: "record", entityId: p1!.id, recordId: p1!.id, summary: "Qaimə yaradıldı" });

  // --- numbers given to the post computers and what waits for a check
  await db.insert(receiptRangesTable).values([
    { deviceKey: D1, fromNo: 1, toNo: 10 },
    { deviceKey: D1, fromNo: 11, toNo: 20 },
    { deviceKey: D2, fromNo: 21, toNo: 30 },
  ]);
  const parked = { deviceKey: D1, userName: "Elçin Operator", occurredAt: entryAt, reason: "Yoxlama tələb olunur", payload: {} };
  await db.insert(syncConflictsTable).values([
    { ...parked, clientKey: "parked-record-waiting", kind: "record", status: "pending_check" },
    { ...parked, clientKey: "parked-record-closed", kind: "record", status: "closed" },
    { ...parked, clientKey: "parked-record-accepted", kind: "record", status: "accepted" },
    { ...parked, clientKey: "parked-exit-waiting", kind: "exit", status: "pending_check" },
  ]);

  // --- the upload from before v2.6 and the «arxiv» records it made
  const [session] = await db
    .insert(importSessionsTable)
    .values({
      fileName: "Köhnə uçot.xlsx",
      uploadedById: users.admin.id,
      status: "done",
      progress: 100,
      totalRows: 4,
      headerRowNo: 1,
      headers: HEADERS,
      sampleRows: [2, 3, 4, 5].map((n) => SOURCE[n]!),
      mapping: OLD_MAPPING,
    })
    .returning();
  sessionId = session!.id;
  await db.insert(importRowsTable).values([
    { sessionId, rowNo: 2, cells: SOURCE[2]! },
    { sessionId, rowNo: 3, cells: SOURCE[3]! },
    { sessionId, rowNo: 4, cells: SOURCE[4]! },
    { sessionId, rowNo: 5, cells: SOURCE[5]!, fixes: FIX },
  ]);
  const old = { status: "archive_import" as const, importSessionId: sessionId, createdById: users.admin.id };
  const [h1, h2] = await db
    .insert(recordsTable)
    .values([
      { ...old, importRowNo: 2, operationType: "scale", plateNumber: "10AA001", entryAt: baku("05.10.2026 00:00"), tareKg: 9500, grossKg: 24500, netKg: 15000, weightSource: "onec", projectId: project["Yol infrastrukturu"] },
      { ...old, importRowNo: 3, operationType: "invoice", plateNumber: "20BB010", entryAt: baku("06.10.2026 00:00"), documentNo: "QM-1", weightSource: "none" },
      { ...old, importRowNo: 4, operationType: "unassigned", plateNumber: "30CC020", entryAt: baku("07.10.2026 00:00"), documentNo: "QM-2", weightSource: "none" },
      { ...old, importRowNo: 5, operationType: "scale", plateNumber: "10AA001", entryAt: baku("08.10.2026 00:00"), tareKg: 9500, weightSource: "onec" },
    ])
    .returning();
  await db.insert(recordLinesTable).values([
    { recordId: h1!.id, productId: product["Qum"], productName: "Qum" },
    { recordId: h2!.id, productId: product["Qum"], productName: "Qum", quantity: 40, unit: "ton" },
  ]);

  // --- Daşınma
  const unloadedAt = baku("09.11.2026 14:00");
  await db.insert(haulingReceiptsTable).values([
    { extId: "rc-1", receiptNo: "B-0001", unloadedAt, plateNumber: "50EE050", quantity: 18, unitName: "m³" },
    { extId: "rc-2", receiptNo: "B-0002", unloadedAt, plateNumber: "50EE051", quantity: 25, unitName: "m³" },
  ]);
  await db.insert(haulingShiftsTable).values({ extId: "sh-1", startedAt: unloadedAt, shiftNo: 9, totals: [{ unit: "m³", quantity: 43 }, { unit: "ton", quantity: 5 }] });
  await db.insert(haulingPointsTable).values({ extId: "pt-1", name: "Boşaltma məntəqəsi 1" });
});

after(async () => {
  await pool.end();
});

describe("İlkin sıfırlama — nə silinir, nə qalır, qorunmuş sətirlər nəyə çevrilir", () => {
  test("the screen counts what will go and what will stay before anything is done", async () => {
    const status = await reset.getInitialResetStatus();
    assert.deepEqual([status.done, status.exportFresh, status.importRunning, status.phrase], [false, false, false, "SIFIRLA"]);
    assert.deepEqual(pairs(status.removes), [
      ["panelRecords", 5],
      ["historicalRecords", 4],
      ["recordLines", 3],
      ["recordVersions", 0],
      ["correctionRequests", 1],
      ["scaleReadings", 0],
      ["receiptPrints", 0],
      ["syncConflicts", 4],
      ["haulingReceipts", 2],
      ["haulingShifts", 1],
      ["sampleCatalogNames", 5],
    ]);
    assert.deepEqual(pairs(status.keeps), [
      ["importSessions", 1],
      ["importRows", 4],
      ["vehicles", 1],
      ["drivers", 0],
      ["companies", 2],
      ["projects", 1],
      ["products", 2],
      ["users", 5],
      ["journal", 1],
      ["contractorReportFiles", 0],
      ["contractorReportRows", 0],
      ["receiptBlocks", 3],
      ["haulingCatalogs", 1],
    ]);
  });

  test("the export counts the moment its last byte has gone out", async () => {
    // The screen asks for the state as soon as the file has arrived, without waiting for anything else.
    const stream = new PassThrough();
    stream.resume();
    const arrived = new Promise<void>((resolve) => stream.once("end", resolve));
    const sending = reset.downloadResetExport(Object.assign(stream, { setHeader: () => stream }) as unknown as Response);
    await arrived;
    assert.equal((await reset.getInitialResetStatus()).exportFresh, true);
    await sending;

    // Anything that changes what would be removed makes the file out of date.
    const [parked] = await db.select().from(syncConflictsTable).where(eq(syncConflictsTable.clientKey, "parked-exit-waiting"));
    await db.update(syncConflictsTable).set({ reason: "Yoxlama tələb olunur (dəyişdirilib)" }).where(eq(syncConflictsTable.id, parked!.id));
    assert.equal((await reset.getInitialResetStatus()).exportFresh, false);
    await assert.rejects(reset.runInitialReset({ phrase: "SIFIRLA", restorePointConfirmed: true }), /İxracı yenidən yükləyin/);
    assert.equal(await total(recordsTable), 9);
  });

  test("the full export lists the same counts and names what it removes", async () => {
    const wb = await captureXlsx(reset.downloadResetExport);
    const summary = wb.getWorksheet("Xülasə");
    assert.ok(summary);
    const counted = new Map<string, unknown>();
    summary.eachRow((row) => {
      const [label, n] = (row.values as unknown[]).slice(1);
      if (typeof label === "string" && typeof n === "number") counted.set(label, n);
    });
    assert.equal(counted.get("Paneldə yaradılmış qeydlər"), 5);
    assert.equal(counted.get("Tarixi Excel idxalından yaranmış qeydlər"), 4);
    assert.equal(counted.get("Daşınma: boşaltma çekləri"), 2);
    assert.equal(counted.get("İstifadə olunmayan nümunə soraqça adları"), 5);
    assert.equal(counted.get("İdxal sətirləri (ilkin dəyərləri ilə)"), 4);
    assert.equal(counted.get("Şirkətlər"), 2);

    const text = (name: string) => {
      const sheet = wb.getWorksheet(name);
      assert.ok(sheet, `«${name}» vərəqi yoxdur`);
      return JSON.stringify(sheet.getSheetValues());
    };
    for (const no of ["26-000003", "26-000012", "26-000025", "26-000041", "QM-9", "QM-1", "QM-2"]) assert.ok(text("Qeydlər").includes(no), no);
    for (const no of ["B-0001", "B-0002", "rc-1", "rc-2"]) assert.ok(text("Daşınma çekləri").includes(no), no);
    // The shift is there with its own totals, each unit on its own line of text — never one sum.
    const shiftSheet = wb.getWorksheet("Daşınma növbələri");
    assert.ok(shiftSheet, "«Daşınma növbələri» vərəqi yoxdur");
    const shift = (shiftSheet.getRow(2).values as unknown[]).slice(1);
    assert.deepEqual([shift[0], shift[7], shift[10], shift[12]], [9, "Açıq", "43 m³; 5 ton", "sh-1"]);
    const samples = text("Nümunə soraqça adları");
    for (const name of ["SeaBreeze Construction MMC", "Qaradağ Sement ASC", "SeaBreeze Resort — Blok A", "Beton", "Kərpic"]) assert.ok(samples.includes(name), name);
    for (const name of ["Azərinşaat MMC", "Yol infrastrukturu", "Qum Karxanası MMC", "Daş"]) assert.ok(!samples.includes(name), name);

    assert.equal((await reset.getInitialResetStatus()).exportFresh, true);

    // The unloading data keeps arriving from its source while the file is being checked: that does not
    // make the file out of date (the receipts are read again after the reset).
    await db.update(haulingReceiptsTable).set({ printCount: 2 }).where(eq(haulingReceiptsTable.extId, "rc-1"));
    assert.equal((await reset.getInitialResetStatus()).exportFresh, true);
  });

  test("the reset removes the operations and keeps cards, accounts, journal, sources and corrections", async () => {
    const status = await reset.runInitialReset({ phrase: "SIFIRLA", restorePointConfirmed: true });
    assert.deepEqual([status.done, status.removes, status.keeps], [true, [], []]);
    await imports.whenIdle();

    for (const table of [correctionRequestsTable, syncConflictsTable, haulingReceiptsTable, haulingShiftsTable]) assert.equal(await total(table), 0);
    assert.equal(await total(haulingPointsTable), 1);
    assert.equal(await total(usersTable), 5);

    // Example names nothing needed are gone; names in use and names a person added stay.
    assert.deepEqual(await names(companiesTable), ["Azərinşaat MMC", "Qum Karxanası MMC"]);
    assert.deepEqual(await names(projectsTable), ["Yol infrastrukturu"]);
    assert.deepEqual(await names(productsTable), ["Qum", "Daş"]);
    const [card] = await db.select().from(vehiclesTable).where(eq(vehiclesTable.plateNumber, "10AA001"));
    const [owner] = await db.select().from(companiesTable).where(eq(companiesTable.name, "Azərinşaat MMC"));
    assert.equal(card!.ownerCompanyId, owner!.id);

    // The journal keeps its entry; it only no longer points at the record that is gone. The reset itself adds none.
    const journal = await db.select().from(activityLogTable);
    assert.deepEqual(journal.map((j) => [j.summary, j.entityId === null, j.recordId]), [["Qaimə yaradıldı", false, null]]);

    // Receipt numbers: the counter is not moved back, the blocks stay, and what each computer had spent is written down.
    assert.equal((await db.select().from(settingsTable))[0]!.receiptCounter, 41);
    const blocks = await db.select().from(receiptRangesTable).orderBy(asc(receiptRangesTable.id));
    assert.deepEqual(blocks.map((b) => [b.deviceKey, b.fromNo, b.toNo, b.usedBeforeReset]), [
      [D1, 1, 10, 0],
      [D1, 11, 20, 4],
      [D2, 21, 30, 1],
    ]);
  });

  test("the kept source rows are processed again under the new rules — nothing of the source is lost or changed", async () => {
    const [session] = await db.select().from(importSessionsTable).where(eq(importSessionsTable.id, sessionId));
    assert.deepEqual([session!.status, session!.progress, session!.error, session!.runById], ["done", 100, null, null]);
    assert.deepEqual([session!.result!.importedRows, session!.result!.skippedRows], [3, 1]);

    const [sheet, ...more] = await db.select().from(importSheetsTable).where(eq(importSheetsTable.sessionId, sessionId));
    assert.deepEqual(more, []);
    // The day column the old import kept under «entry time» is the day of the operation.
    assert.equal(sheet!.mapping["Tarix"], "operationDate");
    assert.deepEqual(sheet!.typeMapping, { "Tərəzi çəkisi": "scale", Qaimə: "invoice" });

    const rows = await db.select().from(importRowsTable).where(eq(importRowsTable.sessionId, sessionId)).orderBy(asc(importRowsTable.rowNo));
    assert.deepEqual(rows.map((r) => [r.rowNo, r.cells, r.fixes]), [
      [2, SOURCE[2], null],
      [3, SOURCE[3], null],
      [4, SOURCE[4], null],
      [5, SOURCE[5], FIX],
    ]);
    assert.deepEqual(rows.map((r) => [r.rowNo, r.outcome, r.reasonCode, r.reason]), [
      [2, "record", null, null],
      [3, "record", null, null],
      [4, "error", "type_empty", "Əməliyyat növü boşdur"],
      [5, "record", null, null],
    ]);
    assert.deepEqual(rows[3]!.warnings, [{ code: "netto_computed", message: "Netto mənbədə yoxdur — Brutto − Tara kimi hesablanıb" }]);

    // Only the three records made again exist: ordinary records of their type, under the uploader's account.
    const made = await db.select().from(recordsTable).orderBy(asc(recordsTable.id));
    assert.deepEqual(made.map((r) => r.id), [rows[0]!.recordId, rows[1]!.recordId, rows[3]!.recordId]);
    assert.deepEqual(
      made.map((r) => [r.operationType, r.status, r.origin, formatBakuDate(r.operationDate!), r.plateNumber, r.documentNo, r.tareKg, r.grossKg, r.netKg, r.receiptNo, r.exitAt, r.createdById]),
      [
        ["scale", "active", "historical_excel", "05.10.2026", "10AA001", null, 9500, 24500, 15000, null, null, users.admin.id],
        ["invoice", "active", "historical_excel", "06.10.2026", "20BB010", "QM-1", null, null, null, null, null, users.admin.id],
        ["scale", "active", "historical_excel", "08.10.2026", "10AA001", null, 9500, 24000, 14500, null, null, users.admin.id],
      ],
    );
    const lines = await db.select().from(recordLinesTable).orderBy(asc(recordLinesTable.id));
    assert.deepEqual(lines.map((l) => [l.recordId, l.productName, l.quantity, l.unitText]), [
      [made[0]!.id, "Qum", null, null],
      [made[1]!.id, "Qum", 40, "ton"],
      [made[2]!.id, "Qum", null, null],
    ]);
    // Processing the kept rows writes nothing to the journal and takes no receipt number.
    assert.equal(await total(activityLogTable), 1);
    assert.equal((await db.select().from(settingsTable))[0]!.receiptCounter, 41);
  });
});
