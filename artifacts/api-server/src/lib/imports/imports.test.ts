/**
 * The historical Excel import (v2.6 §4.3) on small workbooks whose every row
 * was sorted by hand, against a dedicated test database (`<db>_imports_test`).
 * The tests build on one another: they are one story told in order.
 *
 * File 1 — «Yanvar uçotu.xlsx», uploaded and processed by Admin.
 *
 *   Sheet «Yanvar» (one row — one operation; header in row 1)
 *
 *   row | what the row says                                       | what it becomes
 *   ----+---------------------------------------------------------+------------------------------------------
 *     2 | 05.01 08:15 Tərəzi çəkisi 10-AA-101 Qum 9000/24000/15000| record: scale
 *     3 | 05.01 09:40 Tərəzi çəkisi 10-BB-202 Çınqıl 11000/27500/–| record: scale, Netto 27500 − 11000 = 16500
 *     4 | 06.01 Qaimə 90-CC-303 QM-501 Sement 40 ton, 40000 kg    | record: invoice
 *     5 | 06.01 Qaimə 77-DD-404 QM-501 Sement 25 ton, 25000 kg    | record: invoice (same № — another vehicle)
 *     6 | 07.01 Akt 90-CC-303 AKT-17 Armatur 12 ton               | record: act
 *     7 | «Cəmi» 77 / 20000 / 51500 / 15000 / 65000               | total row
 *     8 | the header once more                                    | note (repeated header)
 *     9 | 12.01 10:05 Tərəzi çəkisi 10-AA-101 Qum 9000/23000/14000| record: scale
 *    10 | 12.01 «Daxili yerdəyişmə» 10-BB-202 Qum                 | error: the type is not decided
 *    11 | 13.01 11:20 Tərəzi çəkisi 10-BB-202 Çınqıl 11000/«26t»  | error: Brutto is not a number
 *    12 | «yanvarın 14-ü» Qaimə 90-CC-303 QM-502 Sement 10 ton    | error: the date cannot be read
 *    13 | only numbers: 10 / 20000 / 23000 / 14000 / 10000        | total row without a label
 *    14 | «Yanvarın ikinci yarısı» and nothing else               | note
 *    15 | 20.01 Texnika 77-DD-404 «Ekskavator gətirildi»          | record: machinery
 *    16 | 21.01 14:30 Tərəzi çəkisi 10-AA-101 Qum 9000/8000/–     | error: Brutto below Tara
 *    17 | 22.01 15:00 Tərəzi çəkisi 10-BB-202 Çınqıl, no weights  | error: a weighing without a weight
 *    18 | 23.01 (no type) 90-CC-303 QM-503 Sement 5 ton, 5000 kg  | error: the type cell is empty
 *
 *   17 rows: 7 records (scale 3, invoice 2, act 1, machinery 1), 6 errors, 2 totals, 2 notes.
 *   Netto of the records: 15000 + 16500 + 14000 = 45 500; document weight: 40000 + 25000 = 65 000.
 *
 *   Sheet «Dövr cəmləri» (totals of periods only; sheet unit set to «ton»)
 *
 *   row | Dövr        | Material | Cəm     | Vahid | what it becomes
 *   ----+-------------+----------+---------+-------+--------------------------------------------
 *     2 | Yanvar 2026 | Qum      | 1250.5  | ton   | period total, 01.01–31.01.2026
 *     3 | Yanvar 2026 | Çınqıl   | 830     | ton   | period total, 01.01–31.01.2026
 *     4 | Fevral 2026 | Qum      | 990     |       | period total, 01.02–28.02.2026, unit of the sheet
 *     5 | Cəmi        |          | 3070.5  | ton   | total row (1250.5 + 830 + 990)
 *     6 | I rüb       | Qum      | 3100    | ton   | period total kept by its label, no dates
 *     7 | Mart 2026   | Qum      | min ton | ton   | error: the total is not a number
 *     8 |             | Qum      | 55      | ton   | error: no period
 *
 *   7 rows: 5 totals (4 of them period totals), 2 errors — and no record.
 *
 * File 2 — the same two sheets saved again as another file.
 * File 3 — «Yanvar–Fevral uçotu.xlsx»: January once more next to February
 * (described where it is built).
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { ImportSessionRow, ImportSheetRow, User } from "@workspace/db";
import type { PgTable } from "drizzle-orm/pg-core";
import type { HttpError } from "../records";
import type { SheetInput } from "./sessions";
import { captureXlsx, rowCells, rowValues } from "../../test/xlsx";
import { LIVE_RECORDS, TEST_USERS, baku, type UserKey } from "../../test/records-fixture";

// `@workspace/db` opens its pool from DATABASE_URL the moment it is imported.
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "imports" });
process.env["LOG_LEVEL"] ??= "silent";

const {
  db,
  pool,
  usersTable,
  recordsTable,
  recordVersionsTable,
  scaleReadingsTable,
  importPeriodTotalsTable,
  vehiclesTable,
  productsTable,
  activityLogTable,
} = await import("@workspace/db");
const { asc, count, eq, sql } = await import("drizzle-orm");
const records = await import("../records");
const imports = await import("./index");
const { getSettings } = await import("../settings");
const { formatBakuDateTime } = await import("../time");

// ---------------------------------------------------------------- workbooks

type Cell = string | number | null;

const HEADERS = [
  "Tarix",
  "Giriş vaxtı",
  "Əməliyyat növü",
  "NV nömrəsi",
  "Sənəd №",
  "Malın adı",
  "Miqdar",
  "Vahid",
  "Tara",
  "Brutto",
  "Netto",
  "Sənəd üzrə çəki",
  "Qeyd",
];
/** Position (from 0) of a column of the detail sheets — corrections are given by position. */
const POS = { type: "2", brutto: "9" } as const;

const MAPPING: Record<string, string> = {
  Tarix: "operationDate",
  "Giriş vaxtı": "entryAt",
  "Əməliyyat növü": "operationTypeLabel",
  "NV nömrəsi": "plateNumber",
  "Sənəd №": "documentNo",
  "Malın adı": "productName",
  Miqdar: "quantity",
  Vahid: "unit",
  Tara: "tareKg",
  Brutto: "grossKg",
  Netto: "netKg",
  "Sənəd üzrə çəki": "documentWeightKg",
  Qeyd: "note",
};

const TOTAL_HEADERS = ["Dövr", "Material", "Cəm", "Vahid"];
const TOTAL_MAPPING: Record<string, string> = { Dövr: "periodLabel", Material: "totalLabel", Cəm: "totalValue", Vahid: "totalUnit" };

const SCALE = "Tərəzi çəkisi";

/** One row of a detail sheet; what is not named stays an empty cell. */
function line(v: {
  day?: string;
  time?: string;
  type?: string;
  plate?: string;
  doc?: string;
  product?: string;
  qty?: number;
  unit?: string;
  tara?: Cell;
  brutto?: Cell;
  netto?: Cell;
  docKg?: number;
  note?: string;
}): Cell[] {
  return [
    v.day ?? null,
    v.time ?? null,
    v.type ?? null,
    v.plate ?? null,
    v.doc ?? null,
    v.product ?? null,
    v.qty ?? null,
    v.unit ?? null,
    v.tara ?? null,
    v.brutto ?? null,
    v.netto ?? null,
    v.docKg ?? null,
    v.note ?? null,
  ];
}

/** Sheet «Yanvar» of file 1; index + 1 is the row number in the sheet. */
const JANUARY: Cell[][] = [
  HEADERS,
  /*  2 */ line({ day: "05.01.2026", time: "08:15", type: SCALE, plate: "10-AA-101", product: "Qum", tara: 9000, brutto: 24000, netto: 15000 }),
  /*  3 */ line({ day: "05.01.2026", time: "09:40", type: SCALE, plate: "10-BB-202", product: "Çınqıl", tara: 11000, brutto: 27500 }),
  /*  4 */ line({ day: "06.01.2026", type: "Qaimə", plate: "90-CC-303", doc: "QM-501", product: "Sement", qty: 40, unit: "ton", docKg: 40000 }),
  /*  5 */ line({ day: "06.01.2026", type: "Qaimə", plate: "77-DD-404", doc: "QM-501", product: "Sement", qty: 25, unit: "ton", docKg: 25000 }),
  /*  6 */ line({ day: "07.01.2026", type: "Akt", plate: "90-CC-303", doc: "AKT-17", product: "Armatur", qty: 12, unit: "ton", note: "Təhvil verildi" }),
  /*  7 */ line({ day: "Cəmi", qty: 77, tara: 20000, brutto: 51500, netto: 15000, docKg: 65000 }),
  /*  8 */ HEADERS,
  /*  9 */ line({ day: "12.01.2026", time: "10:05", type: SCALE, plate: "10-AA-101", product: "Qum", tara: 9000, brutto: 23000, netto: 14000 }),
  /* 10 */ line({ day: "12.01.2026", type: "Daxili yerdəyişmə", plate: "10-BB-202", product: "Qum" }),
  /* 11 */ line({ day: "13.01.2026", time: "11:20", type: SCALE, plate: "10-BB-202", product: "Çınqıl", tara: 11000, brutto: "26t" }),
  /* 12 */ line({ day: "yanvarın 14-ü", type: "Qaimə", plate: "90-CC-303", doc: "QM-502", product: "Sement", qty: 10, unit: "ton", docKg: 10000 }),
  /* 13 */ line({ qty: 10, tara: 20000, brutto: 23000, netto: 14000, docKg: 10000 }),
  /* 14 */ line({ day: "Yanvarın ikinci yarısı" }),
  /* 15 */ line({ day: "20.01.2026", type: "Texnika", plate: "77-DD-404", note: "Ekskavator gətirildi" }),
  /* 16 */ line({ day: "21.01.2026", time: "14:30", type: SCALE, plate: "10-AA-101", product: "Qum", tara: 9000, brutto: 8000 }),
  /* 17 */ line({ day: "22.01.2026", time: "15:00", type: SCALE, plate: "10-BB-202", product: "Çınqıl" }),
  /* 18 */ line({ day: "23.01.2026", plate: "90-CC-303", doc: "QM-503", product: "Sement", qty: 5, unit: "ton", docKg: 5000 }),
];

/** Sheet «Dövr cəmləri» of file 1. */
const JANUARY_TOTALS: Cell[][] = [
  TOTAL_HEADERS,
  /* 2 */ ["Yanvar 2026", "Qum", 1250.5, "ton"],
  /* 3 */ ["Yanvar 2026", "Çınqıl", 830, "ton"],
  /* 4 */ ["Fevral 2026", "Qum", 990, null],
  /* 5 */ ["Cəmi", null, 3070.5, "ton"],
  /* 6 */ ["I rüb", "Qum", 3100, "ton"],
  /* 7 */ ["Mart 2026", "Qum", "min ton", "ton"],
  /* 8 */ [null, "Qum", 55, "ton"],
];

/**
 * File 3, sheet «Yanvar-Fevral»: the January of file 1 once more — partly
 * the same, partly not — and the first days of February.
 *
 *   row | what the row says                                          | what it becomes
 *   ----+------------------------------------------------------------+---------------------------------------------
 *     2 | row 2 of file 1, cell for cell                             | repeat of that record — nothing added
 *     3 | row 4 of file 1 written as «qm-501», «SEMENT», «Ton»       | repeat — spelling does not make a new one
 *     4 | row 6 of file 1                                            | repeat of that record
 *     5 | row 6 of file 1 a second time in this sheet                | check: one record cannot be repeated twice
 *     6 | 06.01 Qaimə 77-DD-404 QM-501 Sement 26 ton, 26000 kg       | check: day, vehicle, № of row 5 — other values
 *     7 | 05.01 09:40 Tərəzi çəkisi 10-BB-202 Çınqıl 11000/27400/–   | check: day, vehicle, time of row 3 — other weight
 *     8 | 08.02 Qaimə 90-CC-303 QM-501 Sement 40 ton, 40000 kg       | record: the № of row 4 on another day
 *     9 | 06.01 Qaimə 10-AA-101 QM-501 Sement 40 ton, 40000 kg       | record: the № and day of row 4, another vehicle
 *    10 | 06.01 Qaimə (no vehicle) QM-501 Sement 40 ton, 40000 kg    | record: a № alone identifies nothing
 *    11 | 03.02 08:50 Tərəzi çəkisi 10-AA-101 Qum 9000/25000/16000   | record: scale
 *    12 | 10.02 Qaimə 20-BB-010 QM-1001 Armatur Ø12 2.5 ton, 2600 kg | check: a record made in the panel has this day, vehicle, №
 */
const FEBRUARY: Cell[][] = [
  HEADERS,
  /*  2 */ JANUARY[1]!,
  /*  3 */ line({ day: "06.01.2026", type: "Qaimə", plate: "90-CC-303", doc: "qm-501", product: "SEMENT", qty: 40, unit: "Ton", docKg: 40000 }),
  /*  4 */ JANUARY[5]!,
  /*  5 */ JANUARY[5]!,
  /*  6 */ line({ day: "06.01.2026", type: "Qaimə", plate: "77-DD-404", doc: "QM-501", product: "Sement", qty: 26, unit: "ton", docKg: 26000 }),
  /*  7 */ line({ day: "05.01.2026", time: "09:40", type: SCALE, plate: "10-BB-202", product: "Çınqıl", tara: 11000, brutto: 27400 }),
  /*  8 */ line({ day: "08.02.2026", type: "Qaimə", plate: "90-CC-303", doc: "QM-501", product: "Sement", qty: 40, unit: "ton", docKg: 40000 }),
  /*  9 */ line({ day: "06.01.2026", type: "Qaimə", plate: "10-AA-101", doc: "QM-501", product: "Sement", qty: 40, unit: "ton", docKg: 40000 }),
  /* 10 */ line({ day: "06.01.2026", type: "Qaimə", doc: "QM-501", product: "Sement", qty: 40, unit: "ton", docKg: 40000 }),
  /* 11 */ line({ day: "03.02.2026", time: "08:50", type: SCALE, plate: "10-AA-101", product: "Qum", tara: 9000, brutto: 25000, netto: 16000 }),
  /* 12 */ line({ day: "10.02.2026", type: "Qaimə", plate: "20-BB-010", doc: "QM-1001", product: "Armatur Ø12", qty: 2.5, unit: "ton", docKg: 2600 }),
];

/**
 * File 3, sheet «Fevral (ton)»: the same columns with the weights in tons
 * (the sheet is told so before the check).
 *
 *     2 | 03.02 08:50 Tərəzi çəkisi 10-AA-101 Qum 9 / 25 / 16        | repeat of row 11 of the first sheet (9000/25000/16000 kg)
 *     3 | 14.02 09:10 Tərəzi çəkisi 10-BB-202 Çınqıl 11 / 27.5 / 16.5| record: 11000 / 27500 / 16500 kg
 *     4 | 15.02 Qaimə 90-CC-303 QM-777 Sement 40 ton, weight 40      | record: 40 000 kg by document; the quantity stays 40
 */
const FEBRUARY_TONS: Cell[][] = [
  HEADERS,
  /* 2 */ line({ day: "03.02.2026", time: "08:50", type: SCALE, plate: "10-AA-101", product: "Qum", tara: 9, brutto: 25, netto: 16 }),
  /* 3 */ line({ day: "14.02.2026", time: "09:10", type: SCALE, plate: "10-BB-202", product: "Çınqıl", tara: 11, brutto: 27.5, netto: 16.5 }),
  /* 4 */ line({ day: "15.02.2026", type: "Qaimə", plate: "90-CC-303", doc: "QM-777", product: "Sement", qty: 40, unit: "ton", docKg: 40 }),
];

/**
 * File 3, sheet «Dövr cəmləri» (no unit set for the sheet — every row names its own).
 *
 *     2 | Yanvar 2026 | Qum    | 1250.5 | ton | already kept from file 1 — not kept twice
 *     3 | Fevral 2026 | Qum    | 990    | ton | already kept from file 1 (there the unit came from the sheet)
 *     4 | Fevral 2026 | Çınqıl | 610    | ton | new period total
 *     5 | Yanvar 2026 | Qum    | 1300   | ton | another total for a period already there — kept next to it
 */
const FEBRUARY_TOTALS: Cell[][] = [
  TOTAL_HEADERS,
  /* 2 */ ["Yanvar 2026", "Qum", 1250.5, "ton"],
  /* 3 */ ["Fevral 2026", "Qum", 990, "ton"],
  /* 4 */ ["Fevral 2026", "Çınqıl", 610, "ton"],
  /* 5 */ ["Yanvar 2026", "Qum", 1300, "ton"],
];

const F1_NAME = "Yanvar uçotu.xlsx";
const F2_NAME = "Yanvar uçotu — surət.xlsx";
const F3_NAME = "Yanvar–Fevral uçotu.xlsx";

/** A workbook saved at a given moment — two savings of the same sheets are two different files. */
async function workbook(sheets: { name: string; rows: Cell[][] }[], savedAt: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date(savedAt);
  wb.modified = new Date(savedAt);
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    for (const cells of s.rows) ws.addRow(cells);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const januaryBook = (savedAt: string) =>
  workbook(
    [
      { name: "Yanvar", rows: JANUARY },
      { name: "Dövr cəmləri", rows: JANUARY_TOTALS },
    ],
    savedAt,
  );

/** A cell as the import keeps it: text, an empty cell — "". */
const stored = (cells: Cell[]): string[] => cells.map((c) => (c === null ? "" : String(c)));

// ---------------------------------------------------------------- expected results

type Outcome = [rowNo: number, outcome: string | null, code: string | null, reason: string | null];

const NETTO_COMPUTED = "Netto mənbədə yoxdur — Brutto − Tara kimi hesablanıb";
const SAME_VALUES = "Eyni əməliyyat artıq sistemdədir";
const SAME_TOTAL = "Eyni dövr cəmi artıq saxlanılıb";
const NOT_FIXABLE = "düzəldilə bilməz: yalnız xətalı, cəm və qeyd sətirləri düzəldilir";

/** Sheet «Yanvar» after the first run. */
const JANUARY_OUTCOMES: Outcome[] = [
  [2, "record", null, null],
  [3, "record", null, null],
  [4, "record", null, null],
  [5, "record", null, null],
  [6, "record", null, null],
  [7, "total", "total_row", "Cəm sətri"],
  [8, "note", "header_repeat", "Təkrarlanan başlıq sətri"],
  [9, "record", null, null],
  [10, "error", "type_unknown", "Əməliyyat növü təyin edilməyib: «Daxili yerdəyişmə»"],
  [11, "error", "number_unreadable", "Brutto: «26t» rəqəm deyil"],
  [12, "error", "date_unreadable", "Tarix oxunmadı: «yanvarın 14-ü»"],
  [13, "total", "total_unlabelled", "Adsız cəm sətri (yalnız rəqəmlər)"],
  [14, "note", "note_row", "Qeyd sətri (əməliyyat deyil)"],
  [15, "record", null, null],
  [16, "error", "weight_negative", "Brutto Taradan kiçikdir"],
  [17, "error", "scale_no_weight", "Tərəzi çəkisində Tara, Brutto və Netto yoxdur"],
  [18, "error", "type_empty", "Əməliyyat növü boşdur"],
];

/** Sheet «Dövr cəmləri» of file 1 after the first run. */
const JANUARY_TOTALS_OUTCOMES: Outcome[] = [
  [2, "total", "period_total", "Dövr cəmi"],
  [3, "total", "period_total", "Dövr cəmi"],
  [4, "total", "period_total", "Dövr cəmi"],
  [5, "total", "total_row", "Cəm sətri"],
  [6, "total", "period_total", "Dövr cəmi"],
  [7, "error", "number_unreadable", "Cəm: «min ton» rəqəm deyil"],
  [8, "error", "period_missing", "Dövr göstərilməyib"],
];

/** The dry run of file 1: 17 + 7 rows. Reasons by count; equal counts by the kind of result, then by code. */
const F1_PREVIEW = {
  rows: 24,
  records: 7,
  errors: 8,
  review: 0,
  duplicates: 0,
  totals: 7,
  notes: 2,
  periodTotals: 4,
  byType: { scale: 3, invoice: 2, act: 1, machinery: 1 },
  reasons: [
    { outcome: "total", code: "period_total", count: 4 },
    { outcome: "error", code: "number_unreadable", count: 2 },
    { outcome: "total", code: "total_row", count: 2 },
    { outcome: "error", code: "date_unreadable", count: 1 },
    { outcome: "error", code: "period_missing", count: 1 },
    { outcome: "error", code: "scale_no_weight", count: 1 },
    { outcome: "error", code: "type_empty", count: 1 },
    { outcome: "error", code: "type_unknown", count: 1 },
    { outcome: "error", code: "weight_negative", count: 1 },
    { outcome: "total", code: "total_unlabelled", count: 1 },
    { outcome: "note", code: "header_repeat", count: 1 },
    { outcome: "note", code: "note_row", count: 1 },
  ],
  warnings: [{ code: "netto_computed", count: 1 }],
};

/**
 * The dry run of file 2 (the sheets of file 1 as they were first written):
 * the 7 rows file 1 made records from and its 4 period totals are repeats,
 * the rows that were set aside there are set aside here too — no record.
 */
const F2_PREVIEW = {
  rows: 24,
  records: 0,
  errors: 8,
  review: 0,
  duplicates: 11,
  totals: 3,
  notes: 2,
  periodTotals: 0,
  byType: {},
  reasons: [
    { outcome: "duplicate", code: "same_values", count: 7 },
    { outcome: "duplicate", code: "same_total", count: 4 },
    { outcome: "error", code: "number_unreadable", count: 2 },
    { outcome: "total", code: "total_row", count: 2 },
    { outcome: "error", code: "date_unreadable", count: 1 },
    { outcome: "error", code: "period_missing", count: 1 },
    { outcome: "error", code: "scale_no_weight", count: 1 },
    { outcome: "error", code: "type_empty", count: 1 },
    { outcome: "error", code: "type_unknown", count: 1 },
    { outcome: "error", code: "weight_negative", count: 1 },
    { outcome: "total", code: "total_unlabelled", count: 1 },
    { outcome: "note", code: "header_repeat", count: 1 },
    { outcome: "note", code: "note_row", count: 1 },
  ],
  // a warning is counted for what will be made or asked about, not for a repeat
  warnings: [],
};

/** The dry run of file 3: 11 + 3 + 4 rows. */
const F3_PREVIEW = {
  rows: 18,
  records: 6,
  errors: 0,
  review: 4,
  duplicates: 6,
  totals: 2,
  notes: 0,
  periodTotals: 2,
  byType: { invoice: 4, scale: 2 },
  reasons: [
    { outcome: "duplicate", code: "same_values", count: 4 },
    { outcome: "review", code: "same_identity", count: 2 },
    { outcome: "duplicate", code: "same_total", count: 2 },
    { outcome: "total", code: "period_total", count: 2 },
    { outcome: "review", code: "panel_record", count: 1 },
    { outcome: "review", code: "same_values_extra", count: 1 },
  ],
  warnings: [{ code: "netto_computed", count: 1 }],
};

// ---------------------------------------------------------------- helpers

type Listed = Awaited<ReturnType<typeof imports.listRows>>["items"][number];
type Counts = Awaited<ReturnType<typeof imports.sessionCounts>>;

const users = {} as Record<UserKey, User>;
const fmt = (d: Date | null) => (d ? formatBakuDateTime(d) : null);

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

/** Asserts that `p` fails with an `HttpError` of the given status whose message matches `re`; returns the error. */
async function expectHttpError(p: Promise<unknown>, status: number, re: RegExp): Promise<HttpError> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof records.HttpError, `HttpError gözlənilirdi, alındı: ${String(err)}`);
    assert.equal(err.status, status, err.message);
    assert.match(err.message, re);
    return err;
  }
  assert.fail(`${status} xətası gözlənilirdi (${re}), əməliyyat uğurlu oldu`);
}

async function total(table: PgTable): Promise<number> {
  const [row] = await db.select({ n: count() }).from(table);
  return Number(row!.n);
}

const counts = (c: Partial<Counts>): Counts => ({
  rows: 0,
  pending: 0,
  records: 0,
  errors: 0,
  review: 0,
  duplicates: 0,
  totals: 0,
  notes: 0,
  ...c,
});

/** The settings of a sheet as the screen sends them back, with what is changed. */
const settingsOf = (s: ImportSheetRow, change: Partial<SheetInput> = {}): SheetInput => ({
  selected: s.selected,
  kind: s.kind,
  headerRowNo: s.headerRowNo,
  mapping: s.mapping,
  typeMapping: s.typeMapping,
  defaultType: s.defaultType,
  weightUnit: s.weightUnit,
  totalUnit: s.totalUnit,
  ...change,
});

/** The rows of every sheet of a session under its header: sheet name → rows in sheet order. */
async function rowsOf(sessionId: number): Promise<Record<string, Listed[]>> {
  const sheets = await imports.loadSheets(sessionId);
  const list = await imports.listRows({ sessionId, page: 1, pageSize: 200 });
  const out: Record<string, Listed[]> = {};
  for (const s of sheets) out[s.name!] = list.items.filter((r) => r.sheetId === s.id);
  return out;
}

/** One source row by sheet name and row number. */
async function rowAt(sessionId: number, sheet: string, rowNo: number): Promise<Listed> {
  const row = (await rowsOf(sessionId))[sheet]?.find((r) => r.rowNo === rowNo);
  assert.ok(row, `«${sheet}» vərəqində ${rowNo}-ci sətir tapılmadı`);
  return row;
}

const outcomes = (rows: Listed[]): Outcome[] => rows.map((r) => [r.rowNo, r.outcome, r.reasonCode, r.reason]);

/** Waits for the background processing and answers the session as it is then. */
async function finished(sessionId: number): Promise<ImportSessionRow> {
  await imports.whenIdle();
  const session = await imports.loadSession(sessionId);
  assert.ok(session);
  assert.deepEqual([session.status, session.progress, session.error], ["done", 100, null]);
  return session;
}

type Kept = {
  type: string;
  day: string | null;
  entry: string | null;
  plate: string;
  doc: string | null;
  /** Tara, Brutto, Netto. */
  weights: (number | null)[];
  docKg: number | null;
  source: string;
  note: string | null;
  /** Product, quantity, the unit as read, the unit as written. */
  lines: unknown[][];
};

/**
 * What the record made from a source row keeps. What holds for every record
 * of an import is checked here: an ordinary active record marked as taken
 * from the historical Excel, without direction, exit, receipt number or
 * indicator reading — the source has none of them.
 */
async function kept(recordId: number | null): Promise<Kept> {
  assert.ok(recordId, "sətirdən qeyd yaranmayıb");
  const r = await records.getRecordRow(recordId);
  assert.ok(r, `Qeyd №${recordId} tapılmadı`);
  assert.deepEqual(
    [r.status, r.origin, r.version, r.direction, r.exitAt, r.receiptNo, r.originalReceiptNo, r.grossReadingId, r.tareReadingId],
    ["active", "historical_excel", 1, null, null, null, null, null, null],
    `Qeyd №${recordId}`,
  );
  const full = await records.serializeRecordById(recordId);
  return {
    type: r.operationType,
    day: fmt(r.operationDate),
    entry: fmt(r.entryAt),
    plate: r.plateNumber,
    doc: r.documentNo,
    weights: [r.tareKg, r.grossKg, r.netKg],
    docKg: r.documentWeightKg,
    source: r.weightSource,
    note: r.note,
    lines: full!.lines.map((l) => [l.productName, l.quantity, l.unit, l.unitText]),
  };
}

const NO_WEIGHTS = [null, null, null];

/** Journal summaries of one kind of action, oldest first. */
async function journal(action: string): Promise<string[]> {
  const rows = await db
    .select({ summary: activityLogTable.summary })
    .from(activityLogTable)
    .where(eq(activityLogTable.action, action))
    .orderBy(asc(activityLogTable.id));
  return rows.map((r) => r.summary);
}

/** Stored period totals of a list as `[file, row №, period, first day, last day, of what, total, unit]`. */
const totalsList = (list: Awaited<ReturnType<typeof imports.listPeriodTotals>>) =>
  list.map((t) => [t.fileName, t.rowNo, t.periodLabel, t.periodFrom, t.periodTo, t.label, t.value, t.unitText]);

const REPORT_LEAD = ["Sətir №", "Nəticə", "Səbəb", "Xəbərdarlıqlar", "Yaranan qeyd №", "Uyğun gələn qeyd №", "Düzəlişlər"];
const REPORT_TIME = /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/;

// ---------------------------------------------------------------- file 1

describe("Tarixi Excel idxalı — kiçik fayllarla", () => {
  let f1: Buffer;
  let s1: ImportSessionRow;
  let s2: ImportSessionRow;
  let s3: ImportSessionRow;
  /** Record ids of file 1 by the row of sheet «Yanvar» they were made from. */
  const jan: Record<number, number> = {};

  test("every sheet of the workbook gets a suggestion: its kind, header row, columns and type labels", async () => {
    f1 = await januaryBook("2026-02-02T08:00:00Z");
    s1 = await imports.createSession(f1, F1_NAME, users.admin);
    assert.deepEqual([s1.status, s1.totalRows, s1.uploadedById], ["uploaded", 24, users.admin.id]);

    const [detail, totals, ...rest] = await imports.loadSheets(s1.id);
    assert.deepEqual(rest, []);
    assert.ok(detail && totals);
    assert.deepEqual(
      [detail.sheetNo, detail.name, detail.kind, detail.selected, detail.headerRowNo, detail.totalRows],
      [1, "Yanvar", "detail", true, 1, 17],
    );
    assert.deepEqual([detail.defaultType, detail.weightUnit, detail.totalUnit], [null, "kg", null]);
    assert.deepEqual(detail.headers, HEADERS);
    assert.deepEqual(detail.mapping, MAPPING);
    // Every different type cell is listed, as written; a wording that names no type is left for a person to decide.
    assert.deepEqual(detail.typeMapping, {
      "Tərəzi çəkisi": "scale",
      Qaimə: "invoice",
      Akt: "act",
      Texnika: "machinery",
      "Daxili yerdəyişmə": "",
      // the header repeated in row 8
      "Əməliyyat növü": "",
    });
    assert.equal(detail.sampleRows.length, 8);
    assert.deepEqual(detail.sampleRows[0], stored(JANUARY[1]!), "numbers are kept as the text of the cell until they are read");

    assert.deepEqual(
      [totals.sheetNo, totals.name, totals.kind, totals.selected, totals.headerRowNo, totals.totalRows],
      [2, "Dövr cəmləri", "period_totals", true, 1, 7],
    );
    assert.deepEqual(totals.headers, TOTAL_HEADERS);
    assert.deepEqual(totals.mapping, TOTAL_MAPPING);
    assert.deepEqual(totals.typeMapping, {});
    assert.deepEqual(totals.sampleRows, JANUARY_TOTALS.slice(1).map(stored));

    // Row 4 of the totals names no unit: the sheet is told that its totals are in tons.
    await imports.updateSheet(s1, totals.id, settingsOf(totals, { totalUnit: "ton" }));
    assert.equal((await imports.loadSheets(s1.id))[1]!.totalUnit, "ton");

    // Nothing is made before somebody has seen what the rows would become.
    await expectHttpError(imports.startRun(s1.id, users.admin, false), 400, /^Əvvəlcə yoxlama aparılmalıdır$/);
  });

  test("the dry run tells what every row would become and saves nothing", async () => {
    s1 = await imports.validateSession(s1.id);
    assert.equal(s1.status, "validated");
    assert.deepEqual(s1.preview, F1_PREVIEW);
    assert.equal(await total(recordsTable), 0);
    assert.equal(await total(importPeriodTotalsTable), 0);
    assert.deepEqual(await imports.sessionCounts(s1.id), counts({ rows: 24, pending: 24 }));
  });

  test("the run sorts the rows: operations become records, totals and notes do not, the unclear ones wait with the reason", async () => {
    await imports.startRun(s1.id, users.admin, false);
    s1 = await finished(s1.id);
    assert.deepEqual([s1.result!.importedRows, s1.result!.skippedRows], [7, 17]);
    assert.deepEqual(await imports.sessionCounts(s1.id), counts({ rows: 24, records: 7, errors: 8, totals: 7, notes: 2 }));

    const rows = await rowsOf(s1.id);
    assert.deepEqual(outcomes(rows["Yanvar"]!), JANUARY_OUTCOMES);
    assert.deepEqual(outcomes(rows["Dövr cəmləri"]!), JANUARY_TOTALS_OUTCOMES);
    for (const r of rows["Yanvar"]!) if (r.outcome === "record") jan[r.rowNo] = r.recordId!;
    // a row that made no record points at none
    assert.deepEqual(
      [...rows["Yanvar"]!, ...rows["Dövr cəmləri"]!].filter((r) => r.outcome !== "record" && r.recordId !== null),
      [],
    );
    assert.deepEqual(
      rows["Yanvar"]!.filter((r) => r.warnings.length).map((r) => [r.rowNo, r.warnings]),
      [[3, [{ code: "netto_computed", message: NETTO_COMPUTED }]]],
    );

    // Exactly the seven operation rows made a record — one each; the sheet of period totals made none.
    const made = await db
      .select({ id: recordsTable.id, rowNo: recordsTable.importRowNo, sessionId: recordsTable.importSessionId, by: recordsTable.createdById })
      .from(recordsTable)
      .orderBy(asc(recordsTable.importRowNo));
    assert.deepEqual(
      made,
      [2, 3, 4, 5, 6, 9, 15].map((rowNo) => ({ id: jan[rowNo]!, rowNo, sessionId: s1.id, by: users.admin.id })),
    );
    for (const r of made) {
      const source = await imports.loadRecordSource((await records.getRecordRow(r.id))!);
      assert.equal(source!.sheetName, "Yanvar");
    }

    // Each record has one entry in its history: where it came from.
    const versions = await db
      .select({ changeType: recordVersionsTable.changeType, version: recordVersionsTable.version, reason: recordVersionsTable.reason, by: recordVersionsTable.changedByName })
      .from(recordVersionsTable)
      .where(eq(recordVersionsTable.recordId, jan[2]!));
    assert.deepEqual(versions, [{ changeType: "import", version: 1, reason: `İdxal #${s1.id} (${F1_NAME})`, by: "Admin İstifadəçi" }]);
    assert.equal(await total(recordVersionsTable), 7);

    // No indicator reading is made up and no receipt number of the panel is taken.
    assert.equal(await total(scaleReadingsTable), 0);
    assert.equal((await getSettings()).receiptCounter, 0);

    // The vehicles and products the rows name get their cards — once each, however often they are named.
    const plates = await db.select({ plate: vehiclesTable.plateNumber }).from(vehiclesTable).orderBy(asc(vehiclesTable.plateNumber));
    assert.deepEqual(plates.map((v) => v.plate), ["10AA101", "10BB202", "77DD404", "90CC303"]);
    const products = await db.select({ name: productsTable.name }).from(productsTable).orderBy(asc(productsTable.id));
    assert.deepEqual(products.map((p) => p.name), ["Qum", "Çınqıl", "Sement", "Armatur"]);

    assert.deepEqual(await journal("import.run"), [`İdxal emal edildi: ${F1_NAME} — 7 qeyd yarandı (xətalı 8, yoxlama 0, təkrar 0)`]);
  });

  test("a record keeps what its row says — and nothing the row does not say", async () => {
    assert.deepEqual(await kept(jan[2]!), {
      type: "scale",
      day: "05.01.2026 00:00",
      entry: "05.01.2026 08:15",
      plate: "10AA101",
      doc: null,
      weights: [9000, 24000, 15000],
      docKg: null,
      // a weight written into a sheet — never an indicator reading
      source: "onec",
      note: null,
      lines: [["Qum", null, null, null]],
    });
    assert.deepEqual(await kept(jan[3]!), {
      type: "scale",
      day: "05.01.2026 00:00",
      entry: "05.01.2026 09:40",
      plate: "10BB202",
      doc: null,
      weights: [11000, 27500, 16500],
      docKg: null,
      source: "onec",
      note: null,
      lines: [["Çınqıl", null, null, null]],
    });
    assert.deepEqual(await kept(jan[4]!), {
      type: "invoice",
      day: "06.01.2026 00:00",
      // the source gives the day only: no time is invented
      entry: null,
      plate: "90CC303",
      doc: "QM-501",
      weights: NO_WEIGHTS,
      docKg: 40000,
      source: "document",
      note: null,
      lines: [["Sement", 40, "ton", "ton"]],
    });
    assert.deepEqual(await kept(jan[6]!), {
      type: "act",
      day: "07.01.2026 00:00",
      entry: null,
      plate: "90CC303",
      doc: "AKT-17",
      weights: NO_WEIGHTS,
      docKg: null,
      source: "none",
      note: "Təhvil verildi",
      lines: [["Armatur", 12, "ton", "ton"]],
    });
    assert.deepEqual(await kept(jan[15]!), {
      type: "machinery",
      day: "20.01.2026 00:00",
      entry: null,
      plate: "77DD404",
      doc: null,
      weights: NO_WEIGHTS,
      docKg: null,
      source: "none",
      note: "Ekskavator gətirildi",
      lines: [],
    });

    // A historical weighing has no exit time — that does not put the vehicle «on site».
    const [onSite] = await db.select({ n: count() }).from(recordsTable).where(records.onSiteCondition);
    assert.equal(Number(onSite!.n), 0);
  });

  test("an invoice number alone does not merge two rows; a total row is not added on top of the detail", async () => {
    // Rows 4 and 5: the same day and the same № on two vehicles — two operations.
    const [a, b] = [await kept(jan[4]!), await kept(jan[5]!)];
    assert.notEqual(jan[4], jan[5]);
    assert.deepEqual([a.doc, a.plate, a.docKg], ["QM-501", "90CC303", 40000]);
    assert.deepEqual([b.doc, b.plate, b.docKg, b.lines], ["QM-501", "77DD404", 25000, [["Sement", 25, "ton", "ton"]]]);

    // What the records carry is the detail alone: the «Cəmi» row (15000 / 65000) and the unlabelled one are not in it.
    const [sum] = await db
      .select({
        n: count(),
        netKg: sql<number>`coalesce(sum(${recordsTable.netKg}), 0)::float`,
        documentKg: sql<number>`coalesce(sum(${recordsTable.documentWeightKg}), 0)::float`,
      })
      .from(recordsTable);
    assert.deepEqual([Number(sum!.n), sum!.netKg, sum!.documentKg], [7, 45500, 65000]);
  });

  test("a sheet of period totals makes no trip: each total is kept with its period and unit", async () => {
    assert.deepEqual(totalsList(await imports.listPeriodTotals(s1.id)), [
      [F1_NAME, 2, "Yanvar 2026", "2026-01-01", "2026-01-31", "Qum", 1250.5, "ton"],
      [F1_NAME, 3, "Yanvar 2026", "2026-01-01", "2026-01-31", "Çınqıl", 830, "ton"],
      // the cell names no unit: the one set for the sheet
      [F1_NAME, 4, "Fevral 2026", "2026-02-01", "2026-02-28", "Qum", 990, "ton"],
      // «I rüb» is no date: the total is kept by its label and belongs to no day
      [F1_NAME, 6, "I rüb", null, null, "Qum", 3100, "ton"],
    ]);
    assert.deepEqual((await imports.listPeriodTotals(s1.id)).map((t) => t.sheetName), Array(4).fill("Dövr cəmləri"));

    // A period is found by any day inside it.
    const rowsIn = async (from: string, to: string) => (await imports.listPeriodTotalsOverlapping(from, to)).map((t) => t.rowNo);
    assert.deepEqual(await rowsIn("2026-01-15", "2026-01-20"), [2, 3]);
    assert.deepEqual(await rowsIn("2026-01-31", "2026-02-01"), [2, 3, 4]);
    assert.deepEqual(await rowsIn("2026-03-01", "2026-03-31"), []);
  });

  // ---------------------------------------------------------------- corrections

  test("a corrected value is kept next to the cell; only the corrected row is processed again", async () => {
    const r16 = await rowAt(s1.id, "Yanvar", 16);
    assert.deepEqual([r16.cells[9], r16.fixes], ["8000", null]);

    // 8500 is still below the Tara of 9000: the row stays set aside, the correction stays with it.
    let done = await imports.fixRows(s1.id, [r16.id], { [POS.brutto]: "8500" }, users.admin);
    assert.deepEqual(
      done.rows.map((r) => [r.rowNo, r.outcome, r.reasonCode, r.reason, r.fixes, r.recordId]),
      [[16, "error", "weight_negative", "Brutto Taradan kiçikdir", { "9": "8500" }, null]],
    );
    assert.deepEqual(done.counts, counts({ rows: 24, records: 7, errors: 8, totals: 7, notes: 2 }));

    // Taken back: the row is as the file wrote it.
    done = await imports.fixRows(s1.id, [r16.id], { [POS.brutto]: null }, users.admin);
    assert.deepEqual(
      done.rows.map((r) => [r.rowNo, r.outcome, r.reasonCode, r.fixes]),
      [[16, "error", "weight_negative", null]],
    );

    // 28000: the operation is added — that one alone.
    done = await imports.fixRows(s1.id, [r16.id], { [POS.brutto]: "28000" }, users.admin);
    assert.deepEqual(done.counts, counts({ rows: 24, records: 8, errors: 7, totals: 7, notes: 2 }));
    const fixed = done.rows[0]!;
    assert.deepEqual([fixed.rowNo, fixed.outcome, fixed.reasonCode, fixed.reason], [16, "record", null, null]);
    assert.deepEqual([fixed.cells[9], fixed.fixes], ["8000", { "9": "28000" }], "the cell read from the file is not overwritten");
    assert.deepEqual(fixed.warnings, [{ code: "netto_computed", message: NETTO_COMPUTED }]);
    jan[16] = fixed.recordId!;
    assert.deepEqual(await kept(jan[16]), {
      type: "scale",
      day: "21.01.2026 00:00",
      entry: "21.01.2026 14:30",
      plate: "10AA101",
      doc: null,
      weights: [9000, 28000, 19000],
      docKg: null,
      source: "onec",
      note: null,
      lines: [["Qum", null, null, null]],
    });
    assert.equal(await total(recordsTable), 8);
    assert.deepEqual(outcomes((await rowsOf(s1.id))["Yanvar"]!), JANUARY_OUTCOMES.map((o) => (o[0] === 16 ? [16, "record", null, null] : o)));

    assert.deepEqual(await journal("import.fix"), [
      `İdxal sətirləri düzəldildi: ${F1_NAME} — 1 sətir, 0 qeyd yarandı`,
      `İdxal sətirləri düzəldildi: ${F1_NAME} — 1 sətir, 0 qeyd yarandı`,
      `İdxal sətirləri düzəldildi: ${F1_NAME} — 1 sətir, 1 qeyd yarandı`,
    ]);
  });

  test("the row of a record made after a correction shows both: what the file says and what was corrected", async () => {
    const r11 = await rowAt(s1.id, "Yanvar", 11);
    const done = await imports.fixRows(s1.id, [r11.id], { [POS.brutto]: "26000" }, users.admin);
    assert.deepEqual(done.counts, counts({ rows: 24, records: 9, errors: 6, totals: 7, notes: 2 }));
    jan[11] = done.rows[0]!.recordId!;
    assert.deepEqual(await kept(jan[11]), {
      type: "scale",
      day: "13.01.2026 00:00",
      entry: "13.01.2026 11:20",
      plate: "10BB202",
      doc: null,
      weights: [11000, 26000, 15000],
      docKg: null,
      source: "onec",
      note: null,
      lines: [["Çınqıl", null, null, null]],
    });

    const source = await imports.loadRecordSource((await records.getRecordRow(jan[11]))!);
    assert.ok(source);
    assert.deepEqual(
      [source.sessionId, source.fileName, source.hasFile, source.sheetName, source.rowNo],
      [s1.id, F1_NAME, true, "Yanvar", 11],
    );
    assert.deepEqual(source.headers, HEADERS);
    assert.deepEqual(source.cells, stored(JANUARY[10]!));
    assert.deepEqual(source.fixes, { "9": "26000" });

    // A row a record was made from is not corrected again: one row — one record.
    await expectHttpError(
      imports.fixRows(s1.id, [r11.id], { [POS.brutto]: "26500" }, users.admin),
      400,
      new RegExp(`^11-ci sətir ${NOT_FIXABLE}$`),
    );
    const [fromRow] = await db.select({ n: count() }).from(recordsTable).where(eq(recordsTable.importRowId, r11.id));
    assert.equal(Number(fromRow!.n), 1);
    assert.equal(await total(recordsTable), 9);
  });

  test("a correction is refused for a row that needs none, without a value, or for a column the sheet does not have", async () => {
    const r2 = await rowAt(s1.id, "Yanvar", 2);
    const r17 = await rowAt(s1.id, "Yanvar", 17);
    await expectHttpError(imports.fixRows(s1.id, [r2.id], { [POS.brutto]: "24500" }, users.admin), 400, new RegExp(`^2-ci sətir ${NOT_FIXABLE}$`));
    await expectHttpError(imports.fixRows(s1.id, [r17.id], {}, users.admin), 400, /^Düzəliş verilməyib$/);
    await expectHttpError(imports.fixRows(s1.id, [r17.id], { "13": "1" }, users.admin), 400, /^Düzəliş edilən sütun bu vərəqdə yoxdur$/);
    await expectHttpError(imports.fixRows(s1.id, [r17.id, 999999], { [POS.brutto]: "1" }, users.admin), 404, /^Sətir tapılmadı$/);
    assert.deepEqual(await imports.sessionCounts(s1.id), counts({ rows: 24, records: 9, errors: 6, totals: 7, notes: 2 }));
    assert.equal((await rowAt(s1.id, "Yanvar", 17)).fixes, null);
  });

  test("a corrected total of a period is kept as a period total", async () => {
    const t7 = await rowAt(s1.id, "Dövr cəmləri", 7);
    const done = await imports.fixRows(s1.id, [t7.id], { "2": "1000" }, users.admin);
    assert.deepEqual(
      done.rows.map((r) => [r.rowNo, r.outcome, r.reasonCode, r.reason, r.cells[2], r.fixes, r.recordId]),
      [[7, "total", "period_total", "Dövr cəmi", "min ton", { "2": "1000" }, null]],
    );
    assert.deepEqual(done.counts, counts({ rows: 24, records: 9, errors: 5, totals: 8, notes: 2 }));
    assert.deepEqual(totalsList(await imports.listPeriodTotalsOverlapping("2026-03-10", "2026-03-10")), [
      [F1_NAME, 7, "Mart 2026", "2026-03-01", "2026-03-31", "Qum", 1000, "ton"],
    ]);
    assert.equal(await total(importPeriodTotalsTable), 5);
    assert.equal(await total(recordsTable), 9);
  });

  test("once records are made the settings they were made with are closed; what was left undecided can still be decided", async () => {
    const [detail] = await imports.loadSheets(s1.id);
    assert.ok(detail);
    await expectHttpError(
      imports.updateSheet(s1, detail.id, settingsOf(detail, { weightUnit: "ton" })),
      400,
      /^Bu vərəqdən artıq qeydlər yaranıb: vərəqin növü, başlıq sətri, sütun uyğunluğu və çəki vahidi dəyişdirilə bilməz$/,
    );
    await expectHttpError(
      imports.updateSheet(s1, detail.id, settingsOf(detail, { mapping: { ...detail.mapping, Qeyd: "" } })),
      400,
      /^Bu vərəqdən artıq qeydlər yaranıb: /,
    );
    await expectHttpError(
      imports.updateSheet(s1, detail.id, settingsOf(detail, { typeMapping: { ...detail.typeMapping, Qaimə: "act" } })),
      400,
      /^«Qaimə» üçün seçim artıq yaranmış qeydlərdə işlənib və dəyişdirilə bilməz$/,
    );

    // «Daxili yerdəyişmə» is decided to be machinery; a row without a type cell is to be read as an invoice.
    await imports.updateSheet(
      s1,
      detail.id,
      settingsOf(detail, { typeMapping: { ...detail.typeMapping, "Daxili yerdəyişmə": "machinery" }, defaultType: "invoice" }),
    );
    // Deciding it does not process anything by itself.
    assert.deepEqual(await imports.sessionCounts(s1.id), counts({ rows: 24, records: 9, errors: 5, totals: 8, notes: 2 }));

    // The rows set aside are tried again: rows 10 and 18 become records, the three others stay with their reasons.
    await imports.startRun(s1.id, users.admin, true);
    s1 = await finished(s1.id);
    assert.deepEqual([s1.result!.importedRows, s1.result!.skippedRows], [2, 3]);
    assert.deepEqual(await imports.sessionCounts(s1.id), counts({ rows: 24, records: 11, errors: 3, totals: 8, notes: 2 }));

    jan[10] = (await rowAt(s1.id, "Yanvar", 10)).recordId!;
    jan[18] = (await rowAt(s1.id, "Yanvar", 18)).recordId!;
    assert.deepEqual(await kept(jan[10]), {
      type: "machinery",
      day: "12.01.2026 00:00",
      entry: null,
      plate: "10BB202",
      doc: null,
      weights: NO_WEIGHTS,
      docKg: null,
      source: "none",
      note: null,
      lines: [["Qum", null, null, null]],
    });
    assert.deepEqual(await kept(jan[18]), {
      type: "invoice",
      day: "23.01.2026 00:00",
      entry: null,
      plate: "90CC303",
      doc: "QM-503",
      weights: NO_WEIGHTS,
      docKg: 5000,
      source: "document",
      note: null,
      lines: [["Sement", 5, "ton", "ton"]],
    });
    assert.equal(await total(recordsTable), 11);

    const errors = await imports.listRows({ sessionId: s1.id, outcome: "error", page: 1, pageSize: 50 });
    assert.equal(errors.total, 3);
    assert.deepEqual(
      errors.items.map((r) => [r.rowNo, r.reasonCode, r.reason]),
      [
        [12, "date_unreadable", "Tarix oxunmadı: «yanvarın 14-ü»"],
        [17, "scale_no_weight", "Tərəzi çəkisində Tara, Brutto və Netto yoxdur"],
        [8, "period_missing", "Dövr göstərilməyib"],
      ],
    );
    // The rows that had a record already were not touched: the same seven ids.
    const rows = (await rowsOf(s1.id))["Yanvar"]!;
    for (const rowNo of [2, 3, 4, 5, 6, 9, 15]) assert.equal(rows.find((r) => r.rowNo === rowNo)!.recordId, jan[rowNo], `sətir ${rowNo}`);

    assert.deepEqual(await journal("import.run"), [
      `İdxal emal edildi: ${F1_NAME} — 7 qeyd yarandı (xətalı 8, yoxlama 0, təkrar 0)`,
      `İdxal emal edildi: ${F1_NAME} — 2 qeyd yarandı (xətalı 3, yoxlama 0, təkrar 0)`,
    ]);
  });

  // ---------------------------------------------------------------- the same file again

  test("the same file is refused; the same sheets saved as another file add no record and no total", async () => {
    const again = await expectHttpError(
      imports.createSession(f1, "yanvar (2).xlsx", users.admin),
      409,
      /^Bu fayl artıq yüklənib — eyni fayl ikinci dəfə götürülmür$/,
    );
    assert.equal(again.extra["existingSessionId"], s1.id);
    assert.equal((await imports.listSessions()).length, 1);

    // Saved again a week later: the sheets are the same, the file is not.
    const f2 = await januaryBook("2026-02-09T10:30:00Z");
    assert.equal(f2.equals(f1), false);
    s2 = await imports.createSession(f2, F2_NAME, users.admin);
    const [, totals] = await imports.loadSheets(s2.id);
    await imports.updateSheet(s2, totals!.id, settingsOf(totals!, { totalUnit: "ton" }));

    s2 = await imports.validateSession(s2.id);
    assert.deepEqual(s2.preview, F2_PREVIEW);
    await imports.startRun(s2.id, users.admin, false);
    s2 = await finished(s2.id);
    assert.deepEqual([s2.result!.importedRows, s2.result!.skippedRows], [0, 24]);
    assert.deepEqual(await imports.sessionCounts(s2.id), counts({ rows: 24, errors: 8, duplicates: 11, totals: 3, notes: 2 }));
    assert.equal(await total(recordsTable), 11);
    assert.equal(await total(importPeriodTotalsTable), 5);

    // Every repeated row is linked to the record the first file made from the same row.
    const rows = await rowsOf(s2.id);
    assert.deepEqual(
      rows["Yanvar"]!.filter((r) => r.outcome === "duplicate").map((r) => [r.rowNo, r.reasonCode, r.reason, r.recordId]),
      [2, 3, 4, 5, 6, 9, 15].map((rowNo) => [rowNo, "same_values", SAME_VALUES, jan[rowNo]]),
    );
    const match = rows["Yanvar"]!.find((r) => r.rowNo === 4)!.match;
    assert.ok(match);
    assert.deepEqual(
      [match.id, match.origin, match.operationType, match.status, match.plateNumber, match.documentNo, match.documentWeightKg, match.fileName, match.sheetName, match.rowNo],
      [jan[4], "historical_excel", "invoice", "active", "90CC303", "QM-501", 40000, F1_NAME, "Yanvar", 4],
    );
    assert.deepEqual(
      outcomes(rows["Dövr cəmləri"]!),
      [
        [2, "duplicate", "same_total", SAME_TOTAL],
        [3, "duplicate", "same_total", SAME_TOTAL],
        [4, "duplicate", "same_total", SAME_TOTAL],
        [5, "total", "total_row", "Cəm sətri"],
        [6, "duplicate", "same_total", SAME_TOTAL],
        [7, "error", "number_unreadable", "Cəm: «min ton» rəqəm deyil"],
        [8, "error", "period_missing", "Dövr göstərilməyib"],
      ],
    );

    // Row 11 corrected here the way it was corrected in the first file: the same operation, not a second record.
    const r11 = rows["Yanvar"]!.find((r) => r.rowNo === 11)!;
    const done = await imports.fixRows(s2.id, [r11.id], { [POS.brutto]: "26000" }, users.admin);
    assert.deepEqual(
      done.rows.map((r) => [r.rowNo, r.outcome, r.reasonCode, r.recordId]),
      [[11, "duplicate", "same_values", jan[11]]],
    );
    assert.deepEqual(done.counts, counts({ rows: 24, errors: 7, duplicates: 12, totals: 3, notes: 2 }));
    assert.equal(await total(recordsTable), 11);
  });

  // ---------------------------------------------------------------- an overlapping period

  let panelRecordId = 0;
  /** Record ids of file 3: `A` — sheet «Yanvar-Fevral», `B` — sheet «Fevral (ton)», by row. */
  const feb: Record<string, number> = {};

  test("a file that covers a period already imported adds only what is new; doubtful rows wait for a decision", async () => {
    // An invoice made in the panel by an operator, on 10.02.2026.
    const r9 = LIVE_RECORDS.find((r) => r.key === "R9")!.input;
    const panel = await records.createRecord({ ...r9, entryAt: baku("10.02.2026 09:00") }, users.opx);
    panelRecordId = panel.id;
    assert.equal(await total(recordsTable), 12);

    const f3 = await workbook(
      [
        { name: "Yanvar-Fevral", rows: FEBRUARY },
        { name: "Fevral (ton)", rows: FEBRUARY_TONS },
        { name: "Dövr cəmləri", rows: FEBRUARY_TOTALS },
      ],
      "2026-03-02T09:00:00Z",
    );
    s3 = await imports.createSession(f3, F3_NAME, users.admin);
    assert.equal(s3.totalRows, 18);
    const sheets = await imports.loadSheets(s3.id);
    assert.deepEqual(
      sheets.map((s) => [s.sheetNo, s.name, s.kind, s.selected, s.totalRows]),
      [
        [1, "Yanvar-Fevral", "detail", true, 11],
        [2, "Fevral (ton)", "detail", true, 3],
        [3, "Dövr cəmləri", "period_totals", true, 4],
      ],
    );
    await imports.updateSheet(s3, sheets[1]!.id, settingsOf(sheets[1]!, { weightUnit: "ton" }));

    s3 = await imports.validateSession(s3.id);
    assert.deepEqual(s3.preview, F3_PREVIEW);
    assert.equal(await total(recordsTable), 12);

    // Started by Super Admin: the records are made under the account that uploaded the file and the journal gets no entry.
    const runsBefore = (await journal("import.run")).length;
    await imports.startRun(s3.id, users.super, false);
    s3 = await finished(s3.id);
    assert.deepEqual([s3.result!.importedRows, s3.result!.skippedRows], [6, 12]);
    assert.deepEqual(await imports.sessionCounts(s3.id), counts({ rows: 18, records: 6, review: 4, duplicates: 6, totals: 2 }));
    assert.equal(await total(recordsTable), 18);
    assert.equal((await journal("import.run")).length, runsBefore);

    const rows = await rowsOf(s3.id);
    const A = rows["Yanvar-Fevral"]!;
    const B = rows["Fevral (ton)"]!;
    for (const r of A) if (r.outcome === "record") feb[`A${r.rowNo}`] = r.recordId!;
    for (const r of B) if (r.outcome === "record") feb[`B${r.rowNo}`] = r.recordId!;
    assert.deepEqual(Object.keys(feb).sort(), ["A10", "A11", "A8", "A9", "B3", "B4"]);
    const made = await db.select({ by: recordsTable.createdById }).from(recordsTable).where(eq(recordsTable.importSessionId, s3.id));
    assert.deepEqual(made.map((r) => r.by), Array(6).fill(users.admin.id));

    assert.deepEqual(
      A.map((r) => [r.rowNo, r.outcome, r.reasonCode, r.reason, r.outcome === "record" ? null : r.recordId]),
      [
        [2, "duplicate", "same_values", SAME_VALUES, jan[2]],
        [3, "duplicate", "same_values", SAME_VALUES, jan[4]],
        [4, "duplicate", "same_values", SAME_VALUES, jan[6]],
        [5, "review", "same_values_extra", "Eyni dəyərli əməliyyat artıq sistemdədir — bu vərəqdə ondan çox dəfə təkrarlanır", jan[6]],
        [6, "review", "same_identity", "Eyni tarix, NV və sənəd nömrəsi üzrə fərqli dəyərli əməliyyat artıq sistemdədir", jan[5]],
        [7, "review", "same_identity", "Eyni tarix, NV və giriş vaxtı üzrə fərqli dəyərli əməliyyat artıq sistemdədir", jan[3]],
        [8, "record", null, null, null],
        [9, "record", null, null, null],
        [10, "record", null, null, null],
        [11, "record", null, null, null],
        [12, "review", "panel_record", "Paneldə eyni tarix, NV və sənəd üzrə qeyd var", panelRecordId],
      ],
    );
    assert.deepEqual(
      A.filter((r) => r.warnings.length).map((r) => [r.rowNo, r.warnings.map((w) => w.code)]),
      [[7, ["netto_computed"]]],
    );
    // What a doubtful row is compared with is shown next to it.
    const against = A.find((r) => r.rowNo === 12)!.match;
    assert.ok(against);
    assert.deepEqual(
      [against.id, against.origin, against.operationType, against.plateNumber, against.documentNo, against.documentWeightKg, against.fileName, against.rowNo],
      [panelRecordId, "panel", "invoice", "20BB010", "QM-1001", 2600, null, null],
    );

    // The sheet in tons: its first row is the weighing the first sheet has already brought — in kilograms.
    assert.deepEqual(
      B.map((r) => [r.rowNo, r.outcome, r.reasonCode, r.outcome === "record" ? null : r.recordId]),
      [
        [2, "duplicate", "same_values", feb["A11"]],
        [3, "record", null, null],
        [4, "record", null, null],
      ],
    );
    assert.deepEqual(
      outcomes(rows["Dövr cəmləri"]!),
      [
        [2, "duplicate", "same_total", SAME_TOTAL],
        [3, "duplicate", "same_total", SAME_TOTAL],
        [4, "total", "period_total", "Dövr cəmi"],
        [5, "total", "period_total", "Dövr cəmi"],
      ],
    );
  });

  test("the new records of the overlapping file: weights in tons are stored in kilograms, the row keeps what was written", async () => {
    assert.deepEqual(await kept(feb["A11"]!), {
      type: "scale",
      day: "03.02.2026 00:00",
      entry: "03.02.2026 08:50",
      plate: "10AA101",
      doc: null,
      weights: [9000, 25000, 16000],
      docKg: null,
      source: "onec",
      note: null,
      lines: [["Qum", null, null, null]],
    });
    assert.deepEqual(await kept(feb["B3"]!), {
      type: "scale",
      day: "14.02.2026 00:00",
      entry: "14.02.2026 09:10",
      plate: "10BB202",
      doc: null,
      weights: [11000, 27500, 16500],
      docKg: null,
      source: "onec",
      note: null,
      lines: [["Çınqıl", null, null, null]],
    });
    assert.deepEqual(await kept(feb["B4"]!), {
      type: "invoice",
      day: "15.02.2026 00:00",
      entry: null,
      plate: "90CC303",
      doc: "QM-777",
      weights: NO_WEIGHTS,
      // 40 in a sheet of tons; the quantity is a quantity, not a weight, and stays 40
      docKg: 40000,
      source: "document",
      note: null,
      lines: [["Sement", 40, "ton", "ton"]],
    });
    const source = await imports.loadRecordSource((await records.getRecordRow(feb["B3"]!))!);
    assert.deepEqual([source!.fileName, source!.sheetName, source!.rowNo], [F3_NAME, "Fevral (ton)", 3]);
    assert.deepEqual(source!.cells, stored(FEBRUARY_TONS[2]!), "the source row shows 11 / 27.5 / 16.5 as the file wrote them");

    // Rows 8–10 carry the № of an invoice that is there already; none of them was merged with it or with one another.
    assert.deepEqual(
      [await kept(feb["A8"]!), await kept(feb["A9"]!), await kept(feb["A10"]!)].map((r) => [r.day, r.plate, r.doc, r.docKg]),
      [
        ["08.02.2026 00:00", "90CC303", "QM-501", 40000],
        ["06.01.2026 00:00", "10AA101", "QM-501", 40000],
        // the source names no vehicle: none is invented
        ["06.01.2026 00:00", "", "QM-501", 40000],
      ],
    );
    const [sameNo] = await db.select({ n: count() }).from(recordsTable).where(sql`lower(${recordsTable.documentNo}) = 'qm-501'`);
    assert.equal(Number(sameNo!.n), 5, "rows 4 and 5 of file 1 and rows 8, 9, 10 of file 3");
  });

  test("two totals for the same period are kept side by side, each with its file", async () => {
    assert.deepEqual(totalsList(await imports.listPeriodTotals(s3.id)), [
      [F3_NAME, 4, "Fevral 2026", "2026-02-01", "2026-02-28", "Çınqıl", 610, "ton"],
      [F3_NAME, 5, "Yanvar 2026", "2026-01-01", "2026-01-31", "Qum", 1300, "ton"],
    ]);
    assert.deepEqual(totalsList(await imports.listPeriodTotalsOverlapping("2026-01-01", "2026-01-31")), [
      [F1_NAME, 2, "Yanvar 2026", "2026-01-01", "2026-01-31", "Qum", 1250.5, "ton"],
      [F1_NAME, 3, "Yanvar 2026", "2026-01-01", "2026-01-31", "Çınqıl", 830, "ton"],
      [F3_NAME, 5, "Yanvar 2026", "2026-01-01", "2026-01-31", "Qum", 1300, "ton"],
    ]);
    assert.deepEqual(totalsList(await imports.listPeriodTotalsOverlapping("2026-02-14", "2026-02-14")), [
      [F1_NAME, 4, "Fevral 2026", "2026-02-01", "2026-02-28", "Qum", 990, "ton"],
      [F3_NAME, 4, "Fevral 2026", "2026-02-01", "2026-02-28", "Çınqıl", 610, "ton"],
    ]);
    assert.equal(await total(importPeriodTotalsTable), 7);
  });

  // ---------------------------------------------------------------- decisions

  test("«the same operation» adds nothing, «a separate operation» adds that record; the others keep waiting", async () => {
    const A = (await rowsOf(s3.id))["Yanvar-Fevral"]!;
    const at = (rowNo: number) => A.find((r) => r.rowNo === rowNo)!;

    let done = await imports.decideRows(s3.id, [at(5).id], "same", users.admin);
    assert.deepEqual(
      done.rows.map((r) => [r.rowNo, r.outcome, r.reasonCode, r.reason, r.recordId, r.decision]),
      [[5, "duplicate", "decided_same", "Yoxlamada eyni əməliyyat sayıldı", jan[6], "same"]],
    );
    assert.deepEqual(done.counts, counts({ rows: 18, records: 6, review: 3, duplicates: 7, totals: 2 }));
    assert.equal(await total(recordsTable), 18);

    done = await imports.decideRows(s3.id, [at(6).id, at(12).id], "separate", users.admin);
    assert.deepEqual(
      done.rows.map((r) => [r.rowNo, r.outcome, r.reasonCode, r.decision]),
      [
        [6, "record", null, "separate"],
        [12, "record", null, "separate"],
      ],
    );
    assert.deepEqual(done.counts, counts({ rows: 18, records: 8, review: 1, duplicates: 7, totals: 2 }));
    assert.equal(await total(recordsTable), 20);
    feb["A6"] = done.rows[0]!.recordId!;
    feb["A12"] = done.rows[1]!.recordId!;
    assert.deepEqual(await kept(feb["A6"]), {
      type: "invoice",
      day: "06.01.2026 00:00",
      entry: null,
      plate: "77DD404",
      doc: "QM-501",
      weights: NO_WEIGHTS,
      docKg: 26000,
      source: "document",
      note: null,
      lines: [["Sement", 26, "ton", "ton"]],
    });
    assert.deepEqual(await kept(feb["A12"]), {
      type: "invoice",
      day: "10.02.2026 00:00",
      entry: null,
      plate: "20BB010",
      doc: "QM-1001",
      weights: NO_WEIGHTS,
      docKg: 2600,
      source: "document",
      note: null,
      lines: [["Armatur Ø12", 2.5, "ton", "ton"]],
    });
    // The record of the panel it was compared with is as it was.
    const panel = await records.getRecordRow(panelRecordId);
    assert.deepEqual([panel!.origin, panel!.status, panel!.version, panel!.documentNo], ["panel", "active", 1, "QM-1001"]);

    // A row that waits for no decision takes none.
    await expectHttpError(imports.decideRows(s3.id, [at(5).id], "separate", users.admin), 400, /^5-ci sətir yoxlama gözləmir$/);
    await expectHttpError(imports.decideRows(s3.id, [at(8).id], "same", users.admin), 400, /^8-ci sətir yoxlama gözləmir$/);

    // Row 7 was not decided: it stays in the list with the record it is compared with.
    const waiting = await imports.listRows({ sessionId: s3.id, outcome: "review", page: 1, pageSize: 50 });
    assert.deepEqual(
      waiting.items.map((r) => [r.rowNo, r.reasonCode, r.recordId, r.match?.netKg, r.match?.rowNo]),
      [[7, "same_identity", jan[3], 16500, 3]],
    );

    assert.deepEqual(await journal("import.decision"), [
      `İdxal yoxlaması: ${F3_NAME} — 1 sətir «eyni əməliyyat» sayıldı`,
      `İdxal yoxlaması: ${F3_NAME} — 2 sətir «ayrı əməliyyat» sayıldı, 2 qeyd yarandı`,
    ]);
  });

  test("processing a finished file once more makes nothing: every row already has its result", async () => {
    const before = await total(recordsTable);
    await imports.startRun(s3.id, users.admin, false);
    s3 = await finished(s3.id);
    assert.deepEqual([s3.result!.importedRows, s3.result!.skippedRows], [0, 0]);
    await imports.startRun(s1.id, users.admin, false);
    s1 = await finished(s1.id);
    assert.deepEqual([s1.result!.importedRows, s1.result!.skippedRows], [0, 0]);
    assert.equal(await total(recordsTable), before);
    assert.equal(await total(importPeriodTotalsTable), 7);
    assert.deepEqual(await imports.sessionCounts(s3.id), counts({ rows: 18, records: 8, review: 1, duplicates: 7, totals: 2 }));
    assert.deepEqual(await imports.sessionCounts(s1.id), counts({ rows: 24, records: 11, errors: 3, totals: 8, notes: 2 }));
  });

  // ---------------------------------------------------------------- report and files

  test("the report of a file: the counts by sheet, type and reason, and every source row with what became of it", async () => {
    const wb = await captureXlsx((res) => imports.streamImportReport(res, s1));
    assert.deepEqual(
      wb.worksheets.map((w) => w.name),
      ["Xülasə", "1. Yanvar", "2. Dövr cəmləri", "Dövr cəmləri"],
    );

    const width = 12;
    const expected: (string | number | null)[][] = [
      ["İdxal hesabatı"],
      ["Fayl", F1_NAME],
      ["Yüklənib", "<vaxt> · Admin İstifadəçi"],
      ["Vəziyyət", "Emal edilib"],
      ["Orijinal fayl saxlanılıb", "Bəli"],
      ["Hesabat hazırlanıb", "<vaxt>"],
      [],
      ["Vərəq", "İdxala daxil edilib", "Vərəqin növü", "Başlıq sətri", "Sətir", "Qeyd yarandı", "Xətalı sətir", "Yoxlama gözləyir", "Təkrar — əlavə edilmədi", "Cəm sətri", "Qeyd sətri", "Emal edilməyib"],
      // 17 rows: 7 + rows 10, 11, 16, 18 = 11 records; rows 12 and 17 still set aside
      ["Yanvar", "Bəli", "Əməliyyat sətirləri", 1, 17, 11, 2, 0, 0, 2, 2, 0],
      // 7 rows: 4 + the corrected row 7 = 5 period totals and the «Cəmi» row; row 8 still set aside
      ["Dövr cəmləri", "Bəli", "Dövr cəmləri", 1, 7, 0, 1, 0, 0, 6, 0, 0],
      ["İdxala daxil edilən vərəqlər üzrə", null, null, null, 24, 11, 3, 0, 0, 8, 2, 0],
      [],
      ["Yaranan qeydlər — əməliyyat növü üzrə", "Say"],
      ["Tərəzi çəkisi", 5], // rows 2, 3, 9, 11, 16
      ["Qaimə", 3], // rows 4, 5, 18
      ["Texnika", 2], // rows 10, 15
      ["Akt", 1], // row 6
      [],
      ["Qeyd yaranmayan sətirlər — səbəb üzrə", "Nəticə", "Sətir sayı"],
      ["Dövr cəmi", "Cəm sətri", 5],
      ["Cəm sətri", "Cəm sətri", 2],
      ["Tarix oxunmadı", "Xətalı sətir", 1],
      ["Dövr göstərilməyib", "Xətalı sətir", 1],
      ["Tərəzi çəkisində Tara, Brutto və Netto yoxdur", "Xətalı sətir", 1],
      ["Adsız cəm sətri (yalnız rəqəmlər)", "Cəm sətri", 1],
      ["Təkrarlanan başlıq sətri", "Qeyd sətri", 1],
      ["Qeyd sətri (əməliyyat deyil)", "Qeyd sətri", 1],
      [],
      ["Saxlanılan dövr cəmləri", 5],
    ];
    const summary = wb.worksheets[0]!;
    assert.equal(summary.rowCount, expected.length);
    const got = expected.map((_, i) => rowCells(summary, i + 1, width));
    // Rows 3 and 6 carry the moments of the upload and of the report: their shape is checked, the rest is compared exactly.
    assert.match(String(got[2]![1]), /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2} · Admin İstifadəçi$/);
    assert.match(String(got[5]![1]), REPORT_TIME);
    got[2]![1] = "<vaxt> · Admin İstifadəçi";
    got[5]![1] = "<vaxt>";
    assert.deepEqual(
      got,
      expected.map((cells) => [...cells, ...Array.from({ length: width - cells.length }, () => null)]),
    );

    // Every row of the sheet, in the order of the sheet, as the file wrote it — with the result in front.
    const rows = wb.worksheets[1]!;
    assert.deepEqual(rowValues(rows, 1), [...REPORT_LEAD, ...HEADERS]);
    assert.equal(rows.rowCount, 18);
    const lead = (rowNo: number): (string | number | null)[] => {
      const made = jan[rowNo];
      if (made !== undefined) {
        const computed = [3, 11, 16].includes(rowNo) ? NETTO_COMPUTED : null;
        const fix = rowNo === 11 ? "Brutto: «26000»" : rowNo === 16 ? "Brutto: «28000»" : null;
        return [rowNo, "Qeyd yarandı", null, computed, made, null, fix];
      }
      const o = JANUARY_OUTCOMES.find((x) => x[0] === rowNo)!;
      const label = o[1] === "error" ? "Xətalı sətir" : o[1] === "total" ? "Cəm sətri" : "Qeyd sətri";
      return [rowNo, label, o[3], null, null, null, null];
    };
    for (let rowNo = 2; rowNo <= 18; rowNo++) {
      assert.deepEqual(
        rowCells(rows, rowNo, REPORT_LEAD.length + HEADERS.length),
        [...lead(rowNo), ...stored(JANUARY[rowNo - 1]!).map((c) => (c === "" ? null : c))],
        `sətir ${rowNo}`,
      );
    }

    const source = wb.worksheets[2]!;
    assert.deepEqual(rowValues(source, 1), [...REPORT_LEAD, ...TOTAL_HEADERS]);
    assert.deepEqual(rowCells(source, 7, 11), [7, "Cəm sətri", "Dövr cəmi", null, null, null, "Cəm: «1000»", "Mart 2026", "Qum", "min ton", "ton"]);
    assert.deepEqual(rowCells(source, 8, 11), [8, "Xətalı sətir", "Dövr göstərilməyib", null, null, null, null, null, "Qum", "55", "ton"]);

    const totals = wb.worksheets[3]!;
    assert.deepEqual(rowValues(totals, 1), ["Vərəq", "Sətir №", "Dövr", "Başlanğıc", "Son", "Nəyin cəmi", "Cəm", "Vahid"]);
    assert.deepEqual(
      [2, 3, 4, 5, 6].map((n) => rowCells(totals, n, 8)),
      [
        ["Dövr cəmləri", 2, "Yanvar 2026", "01.01.2026", "31.01.2026", "Qum", 1250.5, "ton"],
        ["Dövr cəmləri", 3, "Yanvar 2026", "01.01.2026", "31.01.2026", "Çınqıl", 830, "ton"],
        ["Dövr cəmləri", 4, "Fevral 2026", "01.02.2026", "28.02.2026", "Qum", 990, "ton"],
        ["Dövr cəmləri", 6, "I rüb", null, null, "Qum", 3100, "ton"],
        ["Dövr cəmləri", 7, "Mart 2026", "01.03.2026", "31.03.2026", "Qum", 1000, "ton"],
      ],
    );
    assert.equal(totals.rowCount, 6);
  });

  test("the report shows a repeat and a doubtful row with the record they were compared with", async () => {
    const wb = await captureXlsx((res) => imports.streamImportReport(res, s3));
    assert.deepEqual(
      wb.worksheets.map((w) => w.name),
      ["Xülasə", "1. Yanvar-Fevral", "2. Fevral (ton)", "3. Dövr cəmləri", "Dövr cəmləri"],
    );
    const rows = wb.worksheets[1]!;
    const leadOf = (rowNo: number) => rowCells(rows, rowNo, REPORT_LEAD.length);
    assert.deepEqual(leadOf(2), [2, "Təkrar — əlavə edilmədi", SAME_VALUES, null, null, jan[2], null]);
    assert.deepEqual(leadOf(5), [5, "Təkrar — əlavə edilmədi", "Yoxlamada eyni əməliyyat sayıldı", null, null, jan[6], null]);
    assert.deepEqual(leadOf(6), [6, "Qeyd yarandı", null, null, feb["A6"], null, null]);
    assert.deepEqual(leadOf(7), [
      7,
      "Yoxlama gözləyir",
      "Eyni tarix, NV və giriş vaxtı üzrə fərqli dəyərli əməliyyat artıq sistemdədir",
      NETTO_COMPUTED,
      null,
      jan[3],
      null,
    ]);
    const summary = wb.worksheets[0]!;
    assert.deepEqual(rowCells(summary, 9, 12), ["Yanvar-Fevral", "Bəli", "Əməliyyat sətirləri", 1, 11, 6, 0, 1, 4, 0, 0, 0]);
    assert.deepEqual(rowCells(summary, 10, 12), ["Fevral (ton)", "Bəli", "Əməliyyat sətirləri", 1, 3, 2, 0, 0, 1, 0, 0, 0]);
    assert.deepEqual(rowCells(summary, 11, 12), ["Dövr cəmləri", "Bəli", "Dövr cəmləri", 1, 4, 0, 0, 0, 2, 2, 0, 0]);
    assert.deepEqual(rowCells(summary, 12, 12), ["İdxala daxil edilən vərəqlər üzrə", null, null, null, 18, 8, 0, 1, 7, 2, 0, 0]);
  });

  test("the file itself is kept byte for byte; a file records were made from cannot be removed, one that made none can", async () => {
    const kept1 = await imports.loadFile(s1.id);
    assert.ok(kept1);
    assert.equal(kept1.sizeBytes, f1.length);
    assert.ok(kept1.data.equals(f1));

    await expectHttpError(imports.deleteSession(s1), 409, /^Bu fayldan artıq qeydlər yaranıb — silinə bilməz$/);
    await expectHttpError(imports.deleteSession(s3), 409, /^Bu fayldan artıq qeydlər yaranıb — silinə bilməz$/);
    const before = [await total(recordsTable), await total(importPeriodTotalsTable)];
    await imports.deleteSession(s2);
    assert.deepEqual(
      (await imports.listSessions()).map((s) => s.fileName).sort(),
      [F1_NAME, F3_NAME].sort(),
    );
    assert.deepEqual([await total(recordsTable), await total(importPeriodTotalsTable)], before);
  });
});
