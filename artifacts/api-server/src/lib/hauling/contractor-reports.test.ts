/**
 * Daşınma — «Podratçı hesabatları»: the four fixture workbooks from
 * `src/test/contractor-fixture.ts` (one per real-file layout) go through the
 * parser, the preview, the real import into a dedicated test database, and
 * then every figure the panel shows — row list with filters and paging,
 * summary groups, filter options, the two Excel files — is compared with the
 * totals worked out by hand in the fixture header. Deletion with cascade and
 * the validation errors are covered at the end.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { prepareTestDatabase } from "@workspace/db/testing";
import { captureXlsx, rowCells } from "../../test/xlsx";
import { FIXTURE_FILE_NAMES, formulaWorkbook, multiSheetWorkbook, sideBySideWorkbook, simpleWorkbook } from "../../test/contractor-fixture";

// `@workspace/db` opens its pool from DATABASE_URL when imported, so the test
// database must exist first; this file runs on its own `<db>_contractors_test`.
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "contractors" });
process.env["LOG_LEVEL"] ??= "silent";

const { db, pool, usersTable, contractorReportRowsTable } = await import("@workspace/db");
const { count, eq } = await import("drizzle-orm");
const parser = await import("./contractor-parser");
const reports = await import("./contractor-reports");
const excel = await import("./contractor-excel");
const { HaulingError } = await import("./sync");

type User = typeof usersTable.$inferSelect;
let admin: User;
const files = {} as Record<"simple" | "sideBySide" | "multiSheet" | "formula", Buffer>;
const imported = {} as Record<"simple" | "sideBySide" | "multiSheet" | "formula", number>;

before(async () => {
  const [u] = await db.insert(usersTable).values({ username: "cr-admin", fullName: "Test Admin", role: "admin", passwordHash: "test-only" }).returning();
  admin = u!;
  files.simple = await simpleWorkbook();
  files.sideBySide = await sideBySideWorkbook();
  files.multiSheet = await multiSheetWorkbook();
  files.formula = await formulaWorkbook();
});

after(async () => {
  await pool.end();
});

const HEADER = { companyName: "SeaBreeze Construction", title: "test", periodLabel: "bütün dövr", generatedBy: "Test Admin" };
const rejects = async (p: Promise<unknown>, status: number, fragment: string) => {
  await assert.rejects(p, (err: unknown) => {
    assert.ok(err instanceof HaulingError, `HaulingError gözlənilirdi, gələn: ${String(err)}`);
    assert.equal(err.status, status);
    assert.match(err.message, new RegExp(fragment));
    return true;
  });
};

// ---------------------------------------------------------------- parser

describe("parser — header keywords", () => {
  test("Azerbaijani headers incl. «İ», trailing spaces and «№» map to column keys", () => {
    assert.equal(parser.headerKey("TARİX"), "date");
    assert.equal(parser.headerKey("Tarix "), "date");
    assert.equal(parser.headerKey("REYS "), "trips");
    assert.equal(parser.headerKey("MAŞININ NÖMRƏSİ"), "plate");
    assert.equal(parser.headerKey("Maşın №"), "plate");
    assert.equal(parser.headerKey("KUB"), "volume");
    assert.equal(parser.headerKey("Həcm (m³)"), "volume");
    assert.equal(parser.headerKey("ŞİRKƏT"), "company");
    assert.equal(parser.headerKey("LAYİHƏ"), "project");
    assert.equal(parser.headerKey("Haradan"), "from");
    assert.equal(parser.headerKey("Haraya"), "to");
    assert.equal(parser.headerKey("№"), "seq");
    assert.equal(parser.headerKey("S/S"), "seq");
    assert.equal(parser.headerKey("Qeyd"), null);
  });

  test("dates: Date cell, «dd.mm.yyyy» text, Excel serial, garbage", () => {
    assert.equal(parser.cellDate(new Date(Date.UTC(2026, 0, 10))), "2026-01-10");
    assert.equal(parser.cellDate("25.12.2025"), "2025-12-25");
    assert.equal(parser.cellDate("2.1.26"), "2026-01-02");
    assert.equal(parser.cellDate(46032), "2026-01-10");
    assert.equal(parser.cellDate("31.02.2026"), null);
    assert.equal(parser.cellDate("1 KUB – 2.80 AZN"), null);
    assert.equal(parser.cellDate(12), null);
  });
});

describe("parser — fixture A (simple table, text dates)", () => {
  test("4 rows, totals and skipped total/note rows", async () => {
    const wb = await parser.parseContractorWorkbook(files.simple);
    assert.equal(wb.sheets.length, 1);
    const s = wb.sheets[0]!;
    assert.equal(s.name, "Лист1");
    assert.equal(s.recognized, true);
    assert.equal(s.tableCount, 1);
    assert.deepEqual(s.columns, ["seq", "date", "company", "project", "plate", "trips", "volume"]);
    assert.equal(s.hasTripsColumn, true);
    assert.equal(s.rowCount, 4);
    assert.equal(s.trips, 10);
    assert.equal(s.volume, 192.5);
    assert.equal(s.dateFrom, "2025-12-25");
    assert.equal(s.dateTo, "2026-01-02");
    assert.equal(s.skippedRows, 2);
    assert.deepEqual(s.skippedSamples.map((k) => k.rowNo), [12, 14]);
    assert.match(s.skippedSamples[0]!.text, /^CƏMİ/);
    assert.deepEqual(s.categories, []);
    assert.deepEqual(s.companyNames, [{ name: "Demir", rows: 4 }]);
    assert.deepEqual(
      s.rows.map((r) => [r.rowNo, r.tripDate, r.project, r.plateNumber, r.trips, r.volume, r.category]),
      [
        [8, "2025-12-25", "Layihə A", "10-AB-123", 3, 60, null],
        [9, "2025-12-26", "Layihə A", "10-AB-123", 2, 40, null],
        [10, "2025-12-26", "Layihə B", "90-ZZ-999", 1, 18.5, null],
        [11, "2026-01-02", "Layihə B", "90 ZZ 999", 4, 74, null],
      ],
    );
  });

  test("contractor name comes from the file name; the «Şirkət» value is an alternative", async () => {
    const wb = await parser.parseContractorWorkbook(files.simple);
    assert.deepEqual(parser.suggestContractorName(FIXTURE_FILE_NAMES.simple, wb.sheets), { suggested: "DemirYumruq", alternatives: ["Demir"] });
    // A generic file name falls back to the most frequent company value.
    assert.deepEqual(parser.suggestContractorName("Hesabat.xlsx", wb.sheets), { suggested: "Demir", alternatives: [] });
    assert.deepEqual(parser.suggestContractorName("Book1.xlsx", wb.sheets), { suggested: "Demir", alternatives: [] });
  });
});

describe("parser — fixture B (two tables side by side with category labels)", () => {
  test("5 rows across KATLAVAN / QAİMƏLİ, both total rows skipped", async () => {
    const wb = await parser.parseContractorWorkbook(files.sideBySide);
    const s = wb.sheets[0]!;
    assert.equal(s.recognized, true);
    assert.equal(s.tableCount, 2);
    assert.equal(s.rowCount, 5);
    assert.equal(s.trips, 16);
    assert.equal(s.volume, 305);
    assert.equal(s.dateFrom, "2026-03-01");
    assert.equal(s.dateTo, "2026-03-05");
    assert.equal(s.skippedRows, 2);
    assert.deepEqual(s.categories, ["KATLAVAN", "QAİMƏLİ"]);
    assert.deepEqual(s.companyNames, [{ name: "EL", rows: 5 }]);
    const byCat = (c: string) => s.rows.filter((r) => r.category === c);
    assert.deepEqual(
      byCat("KATLAVAN").map((r) => [r.rowNo, r.tripDate, r.project, r.plateNumber, r.trips, r.volume]),
      [
        [5, "2026-03-01", "Obyekt 1", "77-KL-001", 5, 100],
        [6, "2026-03-02", "Obyekt 1", "77-KL-002", 6, 120],
        [7, "2026-03-03", "Obyekt 2", "77-KL-001", 2, 40],
      ],
    );
    assert.deepEqual(
      byCat("QAİMƏLİ").map((r) => [r.rowNo, r.tripDate, r.project, r.plateNumber, r.trips, r.volume]),
      [
        [5, "2026-03-01", "Obyekt 1", "77-KL-003", 1, 15],
        [6, "2026-03-05", "Obyekt 2", "77-KL-003", 2, 30],
      ],
    );
    assert.deepEqual(parser.suggestContractorName(FIXTURE_FILE_NAMES.sideBySide, wb.sheets), { suggested: "EL-85", alternatives: ["EL"] });
  });
});

describe("parser — fixture C (month sheets, one row = one trip, serial dates)", () => {
  test("REYS column missing → trips = 1 per row; DEKABR keeps its REYS; «Qeyd» is not a table", async () => {
    const wb = await parser.parseContractorWorkbook(files.multiSheet);
    assert.deepEqual(wb.sheets.map((s) => s.name), ["YANVAR", "FEVRAL", "DEKABR", "Qeyd"]);
    const [yan, fev, dek, qeyd] = wb.sheets as [typeof wb.sheets[0], typeof wb.sheets[0], typeof wb.sheets[0], typeof wb.sheets[0]];

    assert.deepEqual(yan.columns, ["seq", "date", "plate", "from", "to", "volume"]);
    assert.equal(yan.hasTripsColumn, false);
    assert.deepEqual([yan.rowCount, yan.trips, yan.volume, yan.dateFrom, yan.dateTo, yan.skippedRows], [3, 3, 58, "2026-01-10", "2026-01-11", 1]);
    assert.deepEqual(yan.rows.map((r) => [r.tripDate, r.plateNumber, r.fromPlace, r.toPlace, r.trips, r.volume]), [
      ["2026-01-10", "55-EL-111", "Karxana", "Obyekt", 1, 20],
      ["2026-01-10", "55-EL-112", "Karxana", "Obyekt", 1, 20],
      ["2026-01-11", "55-EL-111", "Karxana", "Obyekt", 1, 18],
    ]);
    assert.deepEqual(yan.companyNames, []);

    assert.deepEqual([fev.rowCount, fev.trips, fev.volume, fev.dateFrom, fev.dateTo, fev.skippedRows], [2, 2, 46, "2026-02-03", "2026-02-04", 1]);

    assert.equal(dek.hasTripsColumn, true);
    assert.deepEqual([dek.rowCount, dek.trips, dek.volume, dek.dateFrom, dek.dateTo, dek.skippedRows], [1, 30, 600, "2025-12-15", "2025-12-15", 0]);

    assert.equal(qeyd.recognized, false);
    assert.deepEqual([qeyd.rowCount, qeyd.trips, qeyd.volume, qeyd.dateFrom], [0, 0, 0, null]);

    assert.deepEqual(parser.suggestContractorName(FIXTURE_FILE_NAMES.multiSheet, wb.sheets), { suggested: "Elelta", alternatives: [] });
  });
});

describe("parser — fixture D (formula Kub, Haradan/Haraya, repeated day sheet)", () => {
  test("formula results are read, Sheet1 overlaps «Hesabat» in the preview", async () => {
    const wb = await parser.parseContractorWorkbook(files.formula);
    const [hesabat, sheet1] = wb.sheets as [typeof wb.sheets[0], typeof wb.sheets[0]];
    assert.deepEqual(hesabat.columns, ["date", "from", "to", "plate", "trips", "volume"]);
    assert.deepEqual([hesabat.rowCount, hesabat.trips, hesabat.volume, hesabat.dateFrom, hesabat.dateTo, hesabat.skippedRows], [4, 10, 200, "2026-04-01", "2026-04-03", 0]);
    assert.deepEqual(hesabat.rows.map((r) => [r.rowNo, r.tripDate, r.fromPlace, r.toPlace, r.plateNumber, r.trips, r.volume]), [
      [4, "2026-04-01", "Karxana", "Sahə 1", "10-LX-100", 3, 60],
      [5, "2026-04-01", "Karxana", "Sahə 1", "10-LX-200", 2, 40],
      [6, "2026-04-02", "Karxana", "Sahə 2", "10-LX-100", 4, 80],
      [7, "2026-04-03", "Karxana", "Sahə 2", "10-LX-300", 1, 20],
    ]);
    assert.deepEqual([sheet1.rowCount, sheet1.trips, sheet1.volume, sheet1.dateFrom, sheet1.dateTo], [1, 4, 80, "2026-04-02", "2026-04-02"]);

    const preview = reports.buildPreview(FIXTURE_FILE_NAMES.formula, wb);
    assert.equal(preview.suggestedContractorName, "LuxOil");
    assert.deepEqual(preview.contractorAlternatives, []);
    assert.deepEqual(preview.sheets.map((s) => [s.name, s.overlapsWith]), [["Hesabat", null], ["Sheet1", "Hesabat"]]);
    assert.deepEqual(preview.totals, { sheets: 2, rowCount: 5, trips: 14, volume: 280, dateFrom: "2026-04-01", dateTo: "2026-04-03" });
    assert.ok(!("rows" in preview.sheets[0]!), "preview must not carry the parsed rows");
  });

  test("previewContractorReport: fixture C totals; a workbook without any trip table is rejected", async () => {
    const p = await reports.previewContractorReport(files.multiSheet, FIXTURE_FILE_NAMES.multiSheet);
    assert.deepEqual(p.totals, { sheets: 3, rowCount: 6, trips: 35, volume: 704, dateFrom: "2025-12-15", dateTo: "2026-02-04" });
    assert.deepEqual(p.sheets.map((s) => [s.name, s.recognized, s.overlapsWith]), [["YANVAR", true, null], ["FEVRAL", true, null], ["DEKABR", true, null], ["Qeyd", false, null]]);

    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Boş").getRow(1).values = ["Salam", "Dünya"];
    await rejects(reports.previewContractorReport(Buffer.from(await wb.xlsx.writeBuffer()), "bos.xlsx"), 400, "daşıntı cədvəli tapılmadı");
    await rejects(reports.previewContractorReport(Buffer.from("not an excel file"), "x.xlsx"), 400, "oxuna bilmədi");
  });
});

// ---------------------------------------------------------------- import

describe("import", () => {
  test("four files, selected sheets only; totals and sheet flags stored on the file", async () => {
    const a = await reports.importContractorReport({ buffer: files.simple, fileName: FIXTURE_FILE_NAMES.simple, contractorName: "DemirYumruq", sheets: ["Лист1"], user: admin });
    imported.simple = a.id;
    assert.deepEqual([a.contractorName, a.rowCount, a.trips, a.volume, a.dateFrom, a.dateTo, a.uploadedById, a.uploadedByName], ["DemirYumruq", 4, 10, 192.5, "2025-12-25", "2026-01-02", admin.id, "Test Admin"]);
    assert.deepEqual(a.sheets.map((s) => [s.name, s.selected, s.recognized, s.rowCount]), [["Лист1", true, true, 4]]);

    const b = await reports.importContractorReport({ buffer: files.sideBySide, fileName: FIXTURE_FILE_NAMES.sideBySide, contractorName: "EL-85", sheets: ["Daşıntı"], user: admin });
    imported.sideBySide = b.id;
    assert.deepEqual([b.rowCount, b.trips, b.volume, b.dateFrom, b.dateTo], [5, 16, 305, "2026-03-01", "2026-03-05"]);
    assert.deepEqual(b.sheets[0]!.categories, ["KATLAVAN", "QAİMƏLİ"]);

    const c = await reports.importContractorReport({ buffer: files.multiSheet, fileName: FIXTURE_FILE_NAMES.multiSheet, contractorName: "Elelta", sheets: ["YANVAR", "FEVRAL"], user: admin });
    imported.multiSheet = c.id;
    assert.deepEqual([c.rowCount, c.trips, c.volume, c.dateFrom, c.dateTo], [5, 5, 104, "2026-01-10", "2026-02-04"]);
    assert.deepEqual(c.sheets.map((s) => [s.name, s.selected, s.recognized]), [["YANVAR", true, true], ["FEVRAL", true, true], ["DEKABR", false, true], ["Qeyd", false, false]]);

    const d = await reports.importContractorReport({ buffer: files.formula, fileName: FIXTURE_FILE_NAMES.formula, contractorName: "LuxOil", sheets: ["Hesabat"], user: admin });
    imported.formula = d.id;
    assert.deepEqual([d.rowCount, d.trips, d.volume, d.dateFrom, d.dateTo], [4, 10, 200, "2026-04-01", "2026-04-03"]);
    assert.deepEqual(d.sheets.map((s) => [s.name, s.selected]), [["Hesabat", true], ["Sheet1", false]]);

    const [n] = await db.select({ n: count() }).from(contractorReportRowsTable);
    assert.equal(Number(n!.n), 18);
  });

  test("rows carry the confirmed contractor, the file's company, the normalised plate and the source position", async () => {
    const rows = await db.select().from(contractorReportRowsTable).where(eq(contractorReportRowsTable.fileId, imported.simple)).orderBy(contractorReportRowsTable.rowNo);
    assert.deepEqual(
      rows.map((r) => [r.rowNo, r.sheetName, r.contractorName, r.companyName, r.plateNumber, r.plateNormalized, r.trips, r.volume, r.category]),
      [
        [8, "Лист1", "DemirYumruq", "Demir", "10-AB-123", "10AB123", 3, 60, null],
        [9, "Лист1", "DemirYumruq", "Demir", "10-AB-123", "10AB123", 2, 40, null],
        [10, "Лист1", "DemirYumruq", "Demir", "90-ZZ-999", "90ZZ999", 1, 18.5, null],
        [11, "Лист1", "DemirYumruq", "Demir", "90 ZZ 999", "90ZZ999", 4, 74, null],
      ],
    );
  });

  test("the same file is refused under any name and leaves nothing behind", async () => {
    await rejects(
      reports.importContractorReport({ buffer: files.simple, fileName: "Demir (təkrar).xlsx", contractorName: "Demir Yumruq", sheets: ["Лист1"], user: admin }),
      409,
      `Bu fayl artıq idxal edilib \\(«${FIXTURE_FILE_NAMES.simple}» adı ilə\\)`,
    );
    assert.equal((await reports.listFiles()).length, 4);
    assert.equal((await reports.listRows({}, 1, 10)).total, 18);
  });

  test("contractor name is whitespace-normalised; deleting a file removes its rows too", async () => {
    // The same four rows in a corrected copy of the file (only its note line differs): another file, so it is taken.
    const corrected = await simpleWorkbook("Qeyd: düzəliş edilmiş nüsxə");
    const dup = await reports.importContractorReport({ buffer: corrected, fileName: "Demir (təkrar).xlsx", contractorName: "  Demir   Yumruq ", sheets: ["Лист1"], user: admin });
    assert.equal(dup.contractorName, "Demir Yumruq");
    assert.equal((await reports.listRows({}, 1, 10)).total, 22);
    assert.equal((await reports.listFiles()).length, 5);

    const removed = await reports.deleteFile(dup.id);
    assert.equal(removed.id, dup.id);
    assert.equal((await reports.listRows({}, 1, 10)).total, 18);
    assert.equal((await reports.listRows({ fileId: dup.id }, 1, 10)).total, 0);
    assert.equal(await reports.getFile(dup.id), null);
    await rejects(reports.deleteFile(dup.id), 404, "tapılmadı");
  });

  test("validation: unknown / unrecognised sheet, empty selection, empty name", async () => {
    await rejects(reports.importContractorReport({ buffer: files.multiSheet, fileName: "x.xlsx", contractorName: "Elelta", sheets: ["MART"], user: admin }), 400, "adlı vərəq yoxdur");
    await rejects(reports.importContractorReport({ buffer: files.multiSheet, fileName: "x.xlsx", contractorName: "Elelta", sheets: ["Qeyd"], user: admin }), 400, "daşıntı cədvəli tapılmadı");
    await rejects(reports.importContractorReport({ buffer: files.multiSheet, fileName: "x.xlsx", contractorName: "Elelta", sheets: [], user: admin }), 400, "Ən azı bir vərəq");
    await rejects(reports.importContractorReport({ buffer: files.simple, fileName: "x.xlsx", contractorName: "   ", sheets: ["Лист1"], user: admin }), 400, "boş ola bilməz");
    await rejects(reports.importContractorReport({ buffer: files.simple, fileName: "x.xlsx", contractorName: "x".repeat(121), sheets: ["Лист1"], user: admin }), 400, "çox uzundur");
    // Nothing of the failed attempts may stay behind.
    assert.equal((await reports.listFiles()).length, 4);
    assert.equal((await reports.listRows({}, 1, 10)).total, 18);
  });
});

// ---------------------------------------------------------------- rows

describe("rows list", () => {
  test("whole set: totals, newest first, paging", async () => {
    const all = await reports.listRows({}, 1, 50);
    assert.deepEqual([all.total, all.sumTrips, all.sumVolume, all.items.length, all.page, all.pageSize], [18, 41, 801.5, 18, 1, 50]);
    assert.deepEqual([all.items[0]!.tripDate, all.items[0]!.plateNumber], ["2026-04-03", "10-LX-300"]);
    assert.deepEqual([all.items[17]!.tripDate, all.items[17]!.plateNumber], ["2025-12-25", "10-AB-123"]);

    const p2 = await reports.listRows({}, 2, 5);
    assert.deepEqual([p2.total, p2.items.length, p2.page, p2.pageSize, p2.sumTrips, p2.sumVolume], [18, 5, 2, 5, 41, 801.5]);
    const p4 = await reports.listRows({}, 4, 5);
    assert.equal(p4.items.length, 3);
  });

  test("filters: contractor, category, normalised plate, period (also reversed), text search, file", async () => {
    const el = await reports.listRows({ contractor: "EL-85" }, 1, 50);
    assert.deepEqual([el.total, el.sumTrips, el.sumVolume], [5, 16, 305]);

    const separated = { dateFrom: "2025-12-01", dateTo: "2026-04-30", dateRanges: "2025-12-01:2025-12-31,2026-04-01:2026-04-30" };
    assert.equal((await reports.listRows(separated, 1, 50)).sumTrips, 16);
    assert.equal((await reports.summary(separated)).trips, 16);
    const contractors = { contractor: ["EL-85", "LuxOil", "EL-85"] };
    const combined = await reports.listRows(contractors, 1, 50);
    assert.deepEqual([combined.total, combined.sumTrips, combined.sumVolume], [9, 26, 505]);
    assert.equal((await reports.summary(contractors)).trips, combined.sumTrips);

    const qaimeli = await reports.listRows({ category: "QAİMƏLİ" }, 1, 50);
    assert.deepEqual([qaimeli.total, qaimeli.sumTrips, qaimeli.sumVolume], [2, 3, 45]);
    assert.deepEqual(qaimeli.items.map((r) => r.plateNumber), ["77-KL-003", "77-KL-003"]);

    const plate = await reports.listRows({ plate: "90zz 999" }, 1, 50);
    assert.deepEqual([plate.total, plate.sumTrips, plate.sumVolume], [2, 5, 92.5]);
    assert.deepEqual(plate.items.map((r) => r.plateNumber), ["90 ZZ 999", "90-ZZ-999"]);

    const jan = await reports.listRows({ dateFrom: "2026-01-01", dateTo: "2026-01-31" }, 1, 50);
    assert.deepEqual([jan.total, jan.sumTrips, jan.sumVolume], [4, 7, 132]);
    const janReversed = await reports.listRows({ dateFrom: "2026-01-31", dateTo: "2026-01-01" }, 1, 50);
    assert.deepEqual([janReversed.total, janReversed.sumTrips], [4, 7]);

    const obyekt2 = await reports.listRows({ q: "obyekt 2" }, 1, 50);
    assert.deepEqual([obyekt2.total, obyekt2.sumTrips, obyekt2.sumVolume], [2, 4, 70]);
    const sahe = await reports.listRows({ q: "Sahə" }, 1, 50);
    assert.deepEqual([sahe.total, sahe.sumTrips, sahe.sumVolume], [4, 10, 200]);

    const file = await reports.listRows({ fileId: imported.multiSheet }, 1, 50);
    assert.deepEqual([file.total, file.sumTrips, file.sumVolume], [5, 5, 104]);
    assert.ok(file.items.every((r) => r.contractorName === "Elelta" && r.trips === 1));

    const nothing = await reports.listRows({ contractor: "Yoxdur" }, 1, 50);
    assert.deepEqual([nothing.total, nothing.sumTrips, nothing.sumVolume, nothing.items], [0, 0, 0, []]);
  });

  test("filter options list the stored values as written", async () => {
    assert.deepEqual(await reports.filterOptions(), {
      contractors: ["DemirYumruq", "EL-85", "Elelta", "LuxOil"],
      projects: ["Layihə A", "Layihə B", "Obyekt 1", "Obyekt 2"],
      categories: ["KATLAVAN", "QAİMƏLİ"],
    });
  });
});

// ---------------------------------------------------------------- summary

describe("summary", () => {
  test("whole period: totals, by contractor / project / month, contractor × month", async () => {
    const s = await reports.summary({});
    assert.deepEqual([s.dateFrom, s.dateTo, s.rows, s.trips, s.volume, s.vehicles, s.files], ["2025-12-25", "2026-04-03", 18, 41, 801.5, 10, 4]);
    assert.deepEqual(s.byContractor, [
      { label: "EL-85", rows: 5, trips: 16, volume: 305, vehicles: 3 },
      { label: "LuxOil", rows: 4, trips: 10, volume: 200, vehicles: 3 },
      { label: "DemirYumruq", rows: 4, trips: 10, volume: 192.5, vehicles: 2 },
      { label: "Elelta", rows: 5, trips: 5, volume: 104, vehicles: 2 },
    ]);
    assert.deepEqual(s.byProject, [
      { label: null, rows: 9, trips: 15, volume: 304, vehicles: 5 },
      { label: "Obyekt 1", rows: 3, trips: 12, volume: 235, vehicles: 3 },
      { label: "Layihə A", rows: 2, trips: 5, volume: 100, vehicles: 1 },
      { label: "Layihə B", rows: 2, trips: 5, volume: 92.5, vehicles: 1 },
      { label: "Obyekt 2", rows: 2, trips: 4, volume: 70, vehicles: 2 },
    ]);
    assert.deepEqual(s.byMonth, [
      { month: "2025-12", rows: 3, trips: 6, volume: 118.5 },
      { month: "2026-01", rows: 4, trips: 7, volume: 132 },
      { month: "2026-02", rows: 2, trips: 2, volume: 46 },
      { month: "2026-03", rows: 5, trips: 16, volume: 305 },
      { month: "2026-04", rows: 4, trips: 10, volume: 200 },
    ]);
    assert.deepEqual(s.byContractorMonth, [
      { contractor: "DemirYumruq", month: "2025-12", rows: 3, trips: 6, volume: 118.5 },
      { contractor: "DemirYumruq", month: "2026-01", rows: 1, trips: 4, volume: 74 },
      { contractor: "EL-85", month: "2026-03", rows: 5, trips: 16, volume: 305 },
      { contractor: "Elelta", month: "2026-01", rows: 3, trips: 3, volume: 58 },
      { contractor: "Elelta", month: "2026-02", rows: 2, trips: 2, volume: 46 },
      { contractor: "LuxOil", month: "2026-04", rows: 4, trips: 10, volume: 200 },
    ]);
  });

  test("filtered: contractor + period, category", async () => {
    const s = await reports.summary({ contractor: "EL-85", dateFrom: "2026-03-02", dateTo: "2026-03-05" });
    assert.deepEqual([s.dateFrom, s.dateTo, s.rows, s.trips, s.volume, s.vehicles, s.files], ["2026-03-02", "2026-03-05", 3, 10, 190, 3, 1]);
    assert.deepEqual(s.byMonth, [{ month: "2026-03", rows: 3, trips: 10, volume: 190 }]);
    assert.deepEqual(s.byContractorMonth, [{ contractor: "EL-85", month: "2026-03", rows: 3, trips: 10, volume: 190 }]);
    assert.deepEqual(s.byProject, [
      { label: "Obyekt 1", rows: 1, trips: 6, volume: 120, vehicles: 1 },
      { label: "Obyekt 2", rows: 2, trips: 4, volume: 70, vehicles: 2 },
    ]);

    const kat = await reports.summary({ category: "KATLAVAN" });
    assert.deepEqual([kat.rows, kat.trips, kat.volume, kat.vehicles, kat.files], [3, 13, 260, 2, 1]);

    const empty = await reports.summary({ dateFrom: "2030-01-01", dateTo: "2030-12-31" });
    assert.deepEqual([empty.dateFrom, empty.dateTo, empty.rows, empty.trips, empty.volume, empty.vehicles, empty.files, empty.byContractor, empty.byMonth], [null, null, 0, 0, 0, 0, 0, [], []]);
    assert.deepEqual(empty.byProject, []);
    assert.deepEqual(empty.byContractorMonth, []);
    for (const filter of [
      { fileId: imported.multiSheet },
      { plate: "90zz 999" },
      { q: "obyekt 2" },
      { dateFrom: "2026-01-31", dateTo: "2026-01-01" },
    ]) {
      const rows = await reports.listRows(filter, 1, 50);
      const summary = await reports.summary(filter);
      assert.equal(summary.rows, rows.total);
      assert.equal(summary.trips, rows.sumTrips);
      assert.equal(summary.volume, rows.sumVolume);
    }
  });
});

// ---------------------------------------------------------------- Excel

describe("Excel exports", () => {
  test("rows export (EL-85): header, five rows oldest first, totals", async () => {
    const wb = await captureXlsx((res) => excel.streamContractorRowsXlsx(res, HEADER, "t.xlsx", (emit) => reports.iterateRows({ contractor: "EL-85" }, emit)));
    const ws = wb.getWorksheet("Sətirlər")!;
    assert.ok(ws, "«Sətirlər» vərəqi yoxdur");
    assert.deepEqual(rowCells(ws, 5, 13), ["Tarix", "Podratçı", "Şirkət (fayldakı)", "Layihə", "Haradan", "Haraya", "Maşın", "Reys", "Həcm (m³)", "Kateqoriya", "Vərəq", "Sətir", "Fayl №"]);
    const id = imported.sideBySide;
    assert.deepEqual(rowCells(ws, 6, 13), ["01.03.2026", "EL-85", "EL", "Obyekt 1", null, null, "77-KL-001", 5, 100, "KATLAVAN", "Daşıntı", 5, id]);
    assert.deepEqual(rowCells(ws, 7, 13), ["01.03.2026", "EL-85", "EL", "Obyekt 1", null, null, "77-KL-003", 1, 15, "QAİMƏLİ", "Daşıntı", 5, id]);
    assert.deepEqual(rowCells(ws, 8, 13), ["02.03.2026", "EL-85", "EL", "Obyekt 1", null, null, "77-KL-002", 6, 120, "KATLAVAN", "Daşıntı", 6, id]);
    assert.deepEqual(rowCells(ws, 9, 13), ["03.03.2026", "EL-85", "EL", "Obyekt 2", null, null, "77-KL-001", 2, 40, "KATLAVAN", "Daşıntı", 7, id]);
    assert.deepEqual(rowCells(ws, 10, 13), ["05.03.2026", "EL-85", "EL", "Obyekt 2", null, null, "77-KL-003", 2, 30, "QAİMƏLİ", "Daşıntı", 6, id]);
    assert.deepEqual(rowCells(ws, 11, 13), ["Cəmi", null, null, null, null, null, null, 16, 305, null, null, null, null]);
    assert.equal(ws.rowCount, 11);
  });

  test("summary export: three sheets with the hand-derived groups and the contractor × month pivot", async () => {
    const wb = await captureXlsx(async (res) => excel.streamContractorSummaryXlsx(res, HEADER, "t.xlsx", await reports.summary({})));
    assert.deepEqual(wb.worksheets.map((w) => w.name), ["Podratçılar", "Layihələr", "Aylar"]);

    const byContractor = wb.getWorksheet("Podratçılar")!;
    assert.deepEqual(rowCells(byContractor, 5, 5), ["Podratçı", "Sətir", "Reys", "Həcm (m³)", "Maşın sayı"]);
    assert.deepEqual(rowCells(byContractor, 6, 5), ["EL-85", 5, 16, 305, 3]);
    assert.deepEqual(rowCells(byContractor, 7, 5), ["LuxOil", 4, 10, 200, 3]);
    assert.deepEqual(rowCells(byContractor, 8, 5), ["DemirYumruq", 4, 10, 192.5, 2]);
    assert.deepEqual(rowCells(byContractor, 9, 5), ["Elelta", 5, 5, 104, 2]);
    assert.deepEqual(rowCells(byContractor, 10, 5), ["Cəmi", 18, 41, 801.5, 10]);

    const byProject = wb.getWorksheet("Layihələr")!;
    assert.deepEqual(rowCells(byProject, 6, 5), ["— (layihə göstərilməyib)", 9, 15, 304, 5]);
    assert.deepEqual(rowCells(byProject, 7, 5), ["Obyekt 1", 3, 12, 235, 3]);
    assert.deepEqual(rowCells(byProject, 10, 5), ["Obyekt 2", 2, 4, 70, 2]);
    assert.deepEqual(rowCells(byProject, 11, 5), ["Cəmi", 18, 41, 801.5, 10]);

    const pivot = wb.getWorksheet("Aylar")!;
    assert.deepEqual(rowCells(pivot, 5, 13), ["Podratçı", "12.2025 reys", "12.2025 m³", "01.2026 reys", "01.2026 m³", "02.2026 reys", "02.2026 m³", "03.2026 reys", "03.2026 m³", "04.2026 reys", "04.2026 m³", "Cəmi reys", "Cəmi m³"]);
    assert.deepEqual(rowCells(pivot, 6, 13), ["EL-85", 0, 0, 0, 0, 0, 0, 16, 305, 0, 0, 16, 305]);
    assert.deepEqual(rowCells(pivot, 8, 13), ["DemirYumruq", 6, 118.5, 4, 74, 0, 0, 0, 0, 0, 0, 10, 192.5]);
    assert.deepEqual(rowCells(pivot, 9, 13), ["Elelta", 0, 0, 3, 58, 2, 46, 0, 0, 0, 0, 5, 104]);
    assert.deepEqual(rowCells(pivot, 10, 13), ["Cəmi", 6, 118.5, 7, 132, 2, 46, 16, 305, 10, 200, 41, 801.5]);
  });
});

// ---------------------------------------------------------------- delete

describe("delete", () => {
  test("removing the Elelta file drops its five rows from every figure", async () => {
    await reports.deleteFile(imported.multiSheet);
    const [n] = await db.select({ n: count() }).from(contractorReportRowsTable).where(eq(contractorReportRowsTable.fileId, imported.multiSheet));
    assert.equal(Number(n!.n), 0);
    const s = await reports.summary({});
    assert.deepEqual([s.rows, s.trips, s.volume, s.vehicles, s.files], [13, 36, 697.5, 8, 3]);
    assert.deepEqual((await reports.listFiles()).map((f) => f.contractorName), ["LuxOil", "EL-85", "DemirYumruq"]);
    assert.deepEqual((await reports.filterOptions()).contractors, ["DemirYumruq", "EL-85", "LuxOil"]);
  });
});

// ---------------------------------------------------------------- summary reset

describe("summary reset", () => {
  test("figures start from zero, nothing is deleted, a workbook imported afterwards counts, and restoring brings everything back", async () => {
    const before = await reports.summary({});
    assert.equal(before.resetAt, null);
    assert.deepEqual([before.rows, before.trips, before.volume, before.files], [13, 36, 697.5, 3]);

    await reports.markSummaryReset(true);
    const zero = await reports.summary({});
    assert.ok(zero.resetAt);
    assert.deepEqual([zero.rows, zero.trips, zero.volume, zero.vehicles, zero.files, zero.byContractor.length, zero.byMonth.length], [0, 0, 0, 0, 0, 0, 0]);
    // The imported files and rows are all still there.
    assert.equal((await reports.listRows({}, 1, 50)).total, 13);
    assert.equal((await reports.listFiles()).length, 3);
    // The reset is kept in the database, so a new request (a page reload, a new sign-in) sees it too.
    assert.ok((await reports.summary({ contractor: "EL-85" })).resetAt);

    // A workbook imported after the reset is counted — and only that one.
    await new Promise((resolve) => setTimeout(resolve, 30));
    await reports.deleteFile(imported.simple);
    const again = await reports.importContractorReport({ buffer: files.simple, fileName: FIXTURE_FILE_NAMES.simple, contractorName: "DemirYumruq", sheets: ["Лист1"], user: admin });
    imported.simple = again.id;
    const fresh = await reports.summary({});
    assert.deepEqual([fresh.rows, fresh.trips, fresh.volume, fresh.files], [4, 10, 192.5, 1]);
    assert.deepEqual(fresh.byContractor.map((c) => c.label), ["DemirYumruq"]);

    await reports.markSummaryReset(false);
    const all = await reports.summary({});
    assert.equal(all.resetAt, null);
    assert.equal(all.rows, 13);
  });
});
