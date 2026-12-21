/**
 * End-to-end check of the weighbridge records module against a fixed dataset
 * (see `src/test/records-fixture.ts`): 15 live records are created through the
 * real functions (entry, exit, edit, correction, cancel, restore) and a
 * 12-row workbook of the old bookkeeping goes through the real historical
 * import, in a dedicated test database. Then the required-field matrix, the
 * version history, the operators' visibility scope, the import report and
 * every cell of the 22-column Excel export are compared with values worked
 * out by hand in the fixture header.
 *
 * Weights come only from the indicator: every Brutto / Tara in the dataset is
 * a reading (raw frame + the number decoded from it). The file also checks
 * what makes a frame an official weight, that every reading is kept, how the
 * final pair is chosen, the receipt number and the print list, and that
 * nothing is weighed while the connection is not confirmed.
 *
 * Each database-backed test file runs in its own process on its own
 * `<db>_<label>_test` database. The tests build on each other and run in file
 * order.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { ImportSessionRow, OperationType, ReadingKind, User } from "@workspace/db";
import { bytesToHex } from "@workspace/scale";
import { and18Frame, cas10Frame, cas22Frame, stableGrossHex } from "@workspace/scale/testing";
import type { SQL } from "drizzle-orm";
import type { HttpError, ReadingInput, RecordInput } from "./records";
import type { FieldRule, RecordFieldKey } from "./meta";
import { captureXlsx, rowCells, rowValues } from "../test/xlsx";
import {
  ARCHIVE_FILE_NAME,
  ARCHIVE_RECORD_COUNT,
  ARCHIVE_RECORD_KEYS,
  ARCHIVE_ROWS,
  ARCHIVE_ROW_COUNT,
  ARCHIVE_TITLE_ROW,
  EXPECTED_ERROR_ROWS,
  EXPECTED_EXPORT,
  EXPECTED_EXPORT_ROWS,
  EXPECTED_PREVIEW,
  EXPECTED_READING_COUNT,
  EXPECTED_REPORT_SUMMARY,
  EXPECTED_SCOPE,
  EXPECTED_WARNING_ROWS,
  LIVE_RECORDS,
  REPORT_TIME,
  TEST_USERS,
  archiveCellText,
  archiveRowNo,
  baku,
  reading,
  receiptNo,
  type LiveKey,
  type UserKey,
} from "../test/records-fixture";

// `@workspace/db` opens its pool from DATABASE_URL the moment it is imported,
// so the test database has to be ready before any record module is loaded.
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "records" });
process.env["LOG_LEVEL"] ??= "silent";

const {
  db,
  pool,
  usersTable,
  recordsTable,
  recordLinesTable,
  recordVersionsTable,
  scaleReadingsTable,
  correctionRequestsTable,
} = await import("@workspace/db");
const { and, asc, count, eq } = await import("drizzle-orm");
const records = await import("./records");
const { normalizePlate } = await import("./catalogs");
const readingsLib = await import("./readings");
const connection = await import("./scale-connection");
const corrections = await import("./corrections");
const excel = await import("./excel");
const imports = await import("./imports");
const fleet = await import("./fleet");
const meta = await import("./meta");
const { getSettings } = await import("./settings");
const { formatBakuDateTime } = await import("./time");

type LiveType = Exclude<OperationType, "unassigned">;

const users = {} as Record<UserKey, User>;
/** Record ids by fixture key (R1…R15 after creation; A1…A12 after the import, without the rows it set aside). */
const id = {} as Record<LiveKey | `A${number}`, number>;
const live = (key: LiveKey): RecordInput => LIVE_RECORDS.find((r) => r.key === key)!.input;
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

async function countRecords(where?: SQL): Promise<number> {
  const [row] = await db.select({ n: count() }).from(recordsTable).where(where);
  return Number(row!.n);
}

async function countReadings(): Promise<number> {
  const [row] = await db.select({ n: count() }).from(scaleReadingsTable);
  return Number(row!.n);
}

async function record(recordId: number) {
  const row = await records.getRecordRow(recordId);
  assert.ok(row, `Qeyd №${recordId} tapılmadı`);
  return row;
}

/** Brutto, Tara, Netto as stored on the record. */
async function weights(recordId: number): Promise<(number | null)[]> {
  const r = await record(recordId);
  return [r.grossKg, r.tareKg, r.netKg];
}

/** The readings of a record in the order taken: kind, weight, first of its kind?, used in the calculation? */
async function readingList(recordId: number): Promise<unknown[][]> {
  const list = await readingsLib.serializeReadings(await record(recordId), false);
  return list.map((r) => [r.kind, r.weightKg, r.isInitial, r.isFinal]);
}

/**
 * Indicator lines that must never become a weight. Each shows 24 500 on the
 * display; what differs is the one thing its name says.
 */
const FRAME = {
  unstable: bytesToHex(cas22Frame({ status: "US", data: "24500" })),
  net: bytesToHex(cas22Frame({ mode: "NT", data: "24500", tare: true })),
  held: bytesToHex(cas22Frame({ data: "24500", hold: true })),
  overload: bytesToHex(cas22Frame({ status: "OL", data: "" })),
  zero: stableGrossHex(0),
  /** The 10-byte layout: a number without stability or unit. */
  diagnostic: bytesToHex(cas10Frame("24500")),
  /** A good frame that lost its CR LF. */
  cut: stableGrossHex(24500).slice(0, -4),
};

/** A reading with an arbitrary frame and claimed weight, as a tampered or broken client could send it. */
function sent(kind: ReadingKind, rawHex: string, weightKg: number): ReadingInput {
  return { kind, rawHex, weightKg, readAt: baku("16.03.2026 08:10"), clientKey: `sent/${kind}/${weightKg}/${rawHex}` };
}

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

// ---------------------------------------------------------------- matrix (pure)

/** Required (M) fields per type, copied by hand from the matrix in meta.ts. */
const REQUIRED: Record<LiveType, RecordFieldKey[]> = {
  scale: ["direction", "entryAt", "plateNumber", "driverName", "senderCompany", "project", "productName"],
  invoice: ["direction", "entryAt", "plateNumber", "driverName", "senderCompany", "receiverCompany", "project", "documentNo", "productName"],
  scale_receipt: ["direction", "entryAt", "plateNumber", "driverName", "senderCompany", "receiverCompany", "project", "documentNo", "productName"],
  act: ["direction", "entryAt", "plateNumber", "senderCompany", "documentNo", "productName"],
  machinery: ["direction", "entryAt", "plateNumber", "driverName", "senderCompany", "productName"],
  customs: ["direction", "entryAt", "plateNumber", "driverName", "senderCompany", "receiverCompany", "project", "documentNo", "productName"],
  entry_decl: ["entryAt", "plateNumber", "driverName", "senderCompany", "receiverCompany", "project", "documentNo", "productName"],
  release_act: ["exitAt", "plateNumber", "driverName", "senderCompany", "documentNo", "productName"],
};

/** Fields that must stay empty (X) per type. */
const DOCUMENT_ABSENT: RecordFieldKey[] = ["driverPhone", "tareKg", "grossKg", "netKg", "receivedBy"];
const ABSENT: Record<LiveType, RecordFieldKey[]> = {
  scale: ["driverPhone", "documentNo", "documentWeightKg", "receivedBy"],
  invoice: DOCUMENT_ABSENT,
  scale_receipt: DOCUMENT_ABSENT,
  act: DOCUMENT_ABSENT,
  machinery: ["driverPhone", "documentNo", "tareKg", "grossKg", "netKg", "documentWeightKg", "receivedBy"],
  customs: DOCUMENT_ABSENT,
  entry_decl: DOCUMENT_ABSENT,
  release_act: DOCUMENT_ABSENT,
};
const LIVE_TYPES = Object.keys(REQUIRED) as LiveType[];

/** A valid input per type, direction "in" where the type allows it. */
const BASE: Record<LiveType, RecordInput> = {
  scale: live("R1"),
  invoice: live("R10"),
  scale_receipt: { ...live("R10"), operationType: "scale_receipt", documentWeightKg: 1000 },
  act: { ...live("R11"), direction: "in", entryAt: baku("17.03.2026 10:00"), exitAt: null },
  machinery: live("R12"),
  customs: live("R13"),
  entry_decl: live("R14"),
  release_act: live("R15"),
};

/** Required fields that a form can actually leave empty (direction always defaults to "in"). */
const BLANKABLE: RecordFieldKey[] = ["entryAt", "exitAt", "plateNumber", "driverName", "senderCompany", "receiverCompany", "project", "documentNo", "productName"];

function without(input: RecordInput, key: RecordFieldKey): RecordInput {
  const c: RecordInput = { ...input, lines: input.lines.map((l) => ({ ...l })) };
  switch (key) {
    case "entryAt": c.entryAt = null; break;
    case "exitAt": c.exitAt = null; break;
    case "plateNumber": c.plateNumber = "  "; break;
    case "driverName": c.driverName = null; c.driverId = null; break;
    case "senderCompany": c.senderCompanyName = null; c.senderCompanyId = null; break;
    case "receiverCompany": c.receiverCompanyName = null; c.receiverCompanyId = null; break;
    case "project": c.projectName = null; c.projectId = null; break;
    case "documentNo": c.documentNo = ""; break;
    case "productName": c.lines[0]!.productName = ""; break;
    default: throw new Error(`${key} boşaldıla bilməz`);
  }
  return c;
}

function missingMessage(key: RecordFieldKey): RegExp {
  if (key === "productName") return /^1-ci sətir: Malın adı məcburidir$/;
  return new RegExp(`^${meta.RECORD_FIELD_LABELS[key]} məcburidir$`);
}

describe("Məcburi sahə matrisi (meta.ts)", () => {
  test("required and absent fields per type match the approved matrix", () => {
    for (const type of LIVE_TYPES) {
      const rules = meta.FIELD_RULES[type];
      const keys = (rule: FieldRule) => meta.RECORD_FIELD_KEYS.filter((k) => rules[k] === rule);
      assert.deepEqual(keys("required"), REQUIRED[type], `${type}: məcburi sahələr`);
      assert.deepEqual(keys("absent"), ABSENT[type], `${type}: doldurulmayan sahələr`);
    }
    const unassigned = meta.FIELD_RULES.unassigned;
    assert.deepEqual(meta.RECORD_FIELD_KEYS.filter((k) => unassigned[k] === "required"), ["plateNumber"]);
    assert.deepEqual(meta.RECORD_FIELD_KEYS.filter((k) => unassigned[k] === "absent"), []);
    // A weight is never asked to be corrected: it only comes from the indicator.
    assert.deepEqual(meta.CORRECTABLE_FIELDS.filter((f) => ["tareKg", "grossKg", "netKg"].includes(f)), []);
  });

  test("the base inputs are valid and every blanked required field is reported", () => {
    for (const type of LIVE_TYPES) {
      assert.deepEqual(records.validateRecordInput(BASE[type]), [], `${type}: əsas nümunə`);
      for (const key of REQUIRED[type].filter((k) => BLANKABLE.includes(k))) {
        const errors = records.validateRecordInput(without(BASE[type], key));
        assert.equal(errors.length, 1, `${type} − ${key}: ${errors.join(" | ")}`);
        assert.match(errors[0]!, missingMessage(key), `${type} − ${key}`);
      }
    }
    // Optional fields may be blank (act: driver and project are O).
    assert.deepEqual(records.validateRecordInput(without(without(BASE.act, "driverName"), "project")), []);
  });

  test("operator registration rules: optional parties, optional invoice number, document receipt only, direction-specific dates", () => {
    const rules = (type: OperationType, role: User["role"], direction: "in" | "out") => meta.operatorRegistrationRules(type, role, direction);
    const invoice = without(without(without(without(BASE.invoice, "senderCompany"), "receiverCompany"), "project"), "documentNo");
    assert.deepEqual(records.validateRecordInput({ ...invoice, documentWeightKg: null }, undefined, rules("invoice", "op_excel", "in")), []);
    assert.ok(records.validateRecordInput({ ...invoice, documentWeightKg: 5 }, undefined, rules("invoice", "op_excel", "in")).some(e => e.includes("Sənəd üzrə çəki")));
    const out = { ...invoice, direction: "out" as const, entryAt: null, exitAt: baku("17.03.2026 15:00"), documentWeightKg: null };
    assert.deepEqual(records.validateRecordInput(out, undefined, rules("invoice", "op_excel", "out")), []);
    assert.ok(records.validateRecordInput({ ...out, entryAt: BASE.invoice.entryAt }, undefined, rules("invoice", "op_excel", "out")).some(e => e.includes("Giriş vaxtı")));
    const scale = without(without(without(BASE.scale, "senderCompany"), "receiverCompany"), "project");
    assert.deepEqual(records.validateRecordInput(scale, undefined, rules("scale", "op_1c", "in")), []);
    assert.ok(records.validateRecordInput({ ...scale, documentWeightKg: 500 }, undefined, rules("scale", "op_1c", "in")).length);
    const receiptBase = without(without(without(BASE.scale_receipt, "senderCompany"), "receiverCompany"), "project");
    const receipt = { ...receiptBase, lines: receiptBase.lines.map(l => ({ ...l, quantity: null, unit: null })) };
    const receiptRules = rules("scale_receipt", "op_excel", "in");
    assert.deepEqual(records.validateRecordInput(receipt, undefined, receiptRules), []);
    assert.equal(receiptRules.quantity, "absent");
    assert.equal(receiptRules.unit, "absent");
    assert.equal(receiptRules.documentWeightKg, "optional");
    assert.equal(receiptRules.productName, "required");
    assert.deepEqual(records.validateRecordInput({ ...receipt, lines: [{ productName: "Qum", quantity: 0, unit: "kg" }] }, undefined, receiptRules), [
      "Miqdar bu əməliyyat növündə doldurulmur",
      "Vahid bu əməliyyat növündə doldurulmur",
    ]);
    assert.deepEqual(records.validateRecordInput({ ...receipt, documentWeightKg: 18000, lines: [{ productName: "Qum" }] }, undefined, receiptRules), []);
    assert.ok(records.validateRecordInput({ ...receipt, readings: [reading("M", "gross", 100, "16.03.2026 15:20")] }, undefined, receiptRules).length);
    assert.equal(rules("invoice", "op_excel", "in").quantity, "optional");
    assert.equal(rules("invoice", "op_excel", "in").unit, "optional");
    assert.equal(rules("scale", "op_1c", "in").unit, "auto");
    assert.equal(rules("scale_receipt", "admin", "in").quantity, "optional");
    for (const invalid of [new Date(NaN), new Date("1999-12-20T09:00:00Z"), new Date(Date.now() + 48 * 3600_000)]) {
      assert.ok(records.validateRecordInput({ ...out, exitAt: invalid }, undefined, rules("invoice", "op_excel", "out")).some(e => e.includes("Çıxış vaxtı")));
      assert.ok(records.validateRecordInput({ ...scale, entryAt: invalid }, undefined, rules("scale", "op_1c", "in")).some(e => e.includes("Giriş vaxtı")));
    }
    assert.equal(records.registrationDateProblem(out, { role: "op_excel" }, new Date("2026-03-16T20:00:00Z")), null);
    assert.ok(records.registrationDateProblem(out, { role: "op_excel" }, new Date("2026-03-17T20:00:00Z")));
    assert.ok(records.registrationDateProblem(scale, { role: "op_1c" }, new Date("2026-12-11T00:00:00Z")));
    assert.equal(records.registrationDateProblem(scale, { role: "op_1c" }, scale.entryAt!), null);
    for (const role of ["admin", "super_admin"] as const) {
      assert.equal(records.registrationDateProblem(scale, { role }), null);
      assert.equal(records.registrationDateProblem(out, { role }), null);
    }
    assert.equal(rules("invoice", "admin", "in").documentNo, "required");
    assert.equal(rules("scale", "admin", "in").senderCompany, "required");
  });

  test("both operator forms keep the capture date across Baku midnight; only admins can backdate", () => {
    const before = baku("15.03.2026 23:58");
    const after = baku("16.03.2026 00:02");
    for (const [role, input] of [
      ["op_excel", { ...BASE.invoice, entryAt: before }],
      ["op_excel", { ...live("R11"), exitAt: before }],
      ["op_1c", { ...BASE.scale, entryAt: before }],
      ["op_1c", { ...live("R2"), entryAt: before }],
    ] as const) {
      assert.equal(records.registrationDateProblem(input, { role }, before), null);
      assert.equal(records.registrationDateProblem(input, { role }, after), "Qeydiyyat tarixi cari Bakı tarixi olmalıdır");
      for (const admin of ["admin", "super_admin"] as const) {
        assert.equal(records.registrationDateProblem(input, { role: admin }, after), null);
      }
    }
  });

  test("absent fields, weights and lines are checked too", () => {
    const v = records.validateRecordInput;
    assert.deepEqual(v({ ...BASE.scale, documentNo: "X-1" }), ["Sənəd № bu əməliyyat növündə doldurulmur"]);
    // Only a weighbridge record may carry an indicator reading.
    assert.deepEqual(v({ ...BASE.invoice, readings: [reading("M", "tare", 100, "16.03.2026 15:20")] }), ["Tara (kq) bu əməliyyat növündə doldurulmur"]);
    assert.deepEqual(v({ ...BASE.machinery, readings: [reading("M", "gross", 100, "17.03.2026 13:30")] }), ["Brutto (kq) bu əməliyyat növündə doldurulmur"]);
    assert.deepEqual(v({ ...BASE.machinery, documentWeightKg: 500 }), ["Sənəd üzrə çəki (kq) bu əməliyyat növündə doldurulmur"]);
    // How many readings a trip needs is checked where they are stored (createRecord / registerExit), not here.
    assert.deepEqual(v({ ...BASE.scale, readings: [] }), []);
    assert.deepEqual(v({ ...BASE.scale, exitAt: baku("16.03.2026 08:00") }), ["Çıxış vaxtı giriş vaxtından əvvəl ola bilməz"]);
    assert.deepEqual(v({ ...BASE.scale, lines: [] }), ["Ən azı bir mal sətri olmalıdır"]);
    assert.deepEqual(v({ ...BASE.machinery, lines: [{ productName: "A" }, { productName: "B" }] }), ["Texnika qeydində yalnız bir sətir ola bilər"]);
    assert.deepEqual(v({ ...BASE.invoice, lines: [{ productName: "Kabel", quantity: -1 }] }), ["1-ci sətir: Miqdar mənfi ola bilməz"]);
    // Document records registered on the way out need the exit time instead of the entry time.
    assert.deepEqual(v({ ...BASE.act, direction: "out", entryAt: null, exitAt: null }), ["Çıxış vaxtı məcburidir"]);
  });
});

// ---------------------------------------------------------------- what is an official weight (pure)

describe("İndikator sətrinin yoxlanması (readings.ts)", () => {
  test("only a recognised, stable, gross, positive frame is a weight", () => {
    const decode = readingsLib.decodeOfficialFrame;
    assert.deepEqual(decode(stableGrossHex(24500)), { ok: true, kg: 24500, rawHex: stableGrossHex(24500) });
    // the 18-byte layout and a display in tonnes are the same weight
    assert.deepEqual(decode(bytesToHex(and18Frame({ data: "24500" }))), { ok: true, kg: 24500, rawHex: bytesToHex(and18Frame({ data: "24500" })) });
    const tonnes = bytesToHex(cas22Frame({ data: "24.500", unit: " t" }));
    assert.deepEqual(decode(tonnes), { ok: true, kg: 24500, rawHex: tonnes });
    // stored form: lower-case hex, whatever the client sent
    assert.deepEqual(decode(`  ${stableGrossHex(24500).toUpperCase()} `), { ok: true, kg: 24500, rawHex: stableGrossHex(24500) });

    const refused: [string, string][] = [
      [FRAME.unstable, "çəki sabit deyil"],
      [FRAME.net, "indikator netto göstərir (indikatorda tara qurulub)"],
      [FRAME.held, "indikatorda saxlanmış (HOLD) dəyər göstərilir"],
      [FRAME.overload, "indikator artıq yük göstərir"],
      [FRAME.zero, "çəki sıfırdan böyük olmalıdır"],
      [FRAME.diagnostic, "indikator vahidsiz və sabitlik işarəsiz sətir göndərir"],
      [FRAME.cut, "indikatorun sətri tanınmadı"],
      ["24500", "indikatorun sətri tanınmadı"],
      ["", "indikatorun sətri tanınmadı"],
    ];
    for (const [hex, message] of refused) assert.deepEqual(decode(hex), { ok: false, message }, hex);
  });

  test("the weight sent with a frame must be the weight in the frame", () => {
    assert.equal(readingsLib.sameKg(24500, 24500), true);
    assert.equal(readingsLib.sameKg(24.5, 24.5 + 1e-9), true, "float noise of the same bytes");
    assert.equal(readingsLib.sameKg(24500, 24501), false);
    assert.equal(readingsLib.sameKg(24500, 24500.001), false, "one gram is a different weight");
    assert.equal(readingsLib.sameKg(24500, Number.NaN), false);
  });

  test("the receipt number is the Baku year and a number that only grows", () => {
    const f = readingsLib.formatReceiptNo;
    assert.equal(f(new Date("2026-11-19T08:00:00Z"), 1), "26-000001");
    assert.equal(f(new Date("2026-12-31T19:59:00Z"), 123456), "26-123456", "23:59 in Baku is still the old year");
    assert.equal(f(new Date("2026-12-31T20:00:00Z"), 123457), "27-123457", "midnight in Baku: the year changes, the number goes on");
    assert.equal(f(new Date("2027-06-01T00:00:00Z"), 1234567), "27-1234567", "the number does not wrap after six digits");
  });
});

// ---------------------------------------------------------------- connection confirmation

describe("İndikator bağlantısının təsdiqi (scale-connection.ts)", () => {
  test("a new install has the indicator's factory settings and no confirmation", async () => {
    const c = await connection.getConnection();
    assert.deepEqual(
      [c.baudRate, c.dataBits, c.stopBits, c.parity, c.flowControl, c.requestMode, c.deviceId],
      [9600, 8, 1, "none", "none", "stream", 0],
    );
    assert.deepEqual([c.confirmedAt, c.confirmedByName, c.confirmedKg], [null, null, null]);
  });

  test("nothing is weighed before «Bağlantı yoxlanıldı»", async () => {
    await expectHttpError(records.createRecord(live("R1"), users.op1c), 400, /hələ təsdiqlənməyib/);
    assert.equal(await countRecords(), 0);
    assert.equal(await countReadings(), 0);
  });

  test("the confirmation itself needs a line that could be an official weight", async () => {
    await expectHttpError(
      connection.confirmConnection({ rawHex: FRAME.unstable, weightKg: 24500 }, users.admin),
      400,
      /^Bağlantı təsdiqlənmədi: çəki sabit deyil$/,
    );
    await expectHttpError(
      connection.confirmConnection({ rawHex: FRAME.diagnostic, weightKg: 24500 }, users.admin),
      400,
      /^Bağlantı təsdiqlənmədi: indikator vahidsiz/,
    );
    await expectHttpError(
      connection.confirmConnection({ rawHex: stableGrossHex(12340), weightKg: 12350 }, users.admin),
      400,
      /üst-üstə düşmür/,
    );
    assert.equal((await connection.getConnection()).confirmedAt, null);

    const row = await connection.confirmConnection({ rawHex: stableGrossHex(12340), weightKg: 12340 }, users.admin);
    assert.ok(row.scaleConfirmedAt instanceof Date);
    assert.deepEqual([row.scaleConfirmedById, row.scaleConfirmedByName, row.scaleConfirmedKg], [users.admin.id, "Admin İstifadəçi", 12340]);
  });
});

// ---------------------------------------------------------------- live records

describe("Qeydlərin yaradılması (records.ts)", () => {
  test("a record that breaks the matrix is not saved", async () => {
    const before = await countRecords();
    for (const type of LIVE_TYPES) {
      for (const key of REQUIRED[type].filter((k) => BLANKABLE.includes(k))) {
        await expectHttpError(records.createRecord(without(BASE[type], key), users.admin), 400, missingMessage(key));
      }
    }
    await expectHttpError(records.createRecord({ ...BASE.scale, documentNo: "X-1" }, users.op1c), 400, /doldurulmur/);
    await expectHttpError(
      records.createRecord({ ...BASE.invoice, readings: [reading("M", "tare", 100, "16.03.2026 15:20")] }, users.opx),
      400,
      /^Tara \(kq\) bu əməliyyat növündə doldurulmur$/,
    );
    assert.equal(await countRecords(), before);
  });

  test("a weight that is not a stable gross indicator reading is not saved", async () => {
    const good = reading("T", "gross", 24500, "16.03.2026 08:10");
    const refused: [ReadingInput[], RegExp][] = [
      [[], /^Girişdə Brutto və ya Tara tərəzidən oxunmalıdır$/],
      [[sent("gross", FRAME.unstable, 24500)], /^1-ci oxunuş \(Brutto\) qəbul edilmədi: çəki sabit deyil$/],
      [[sent("gross", FRAME.net, 24500)], /^1-ci oxunuş \(Brutto\) qəbul edilmədi: indikator netto göstərir/],
      [[sent("gross", FRAME.held, 24500)], /^1-ci oxunuş \(Brutto\) qəbul edilmədi: indikatorda saxlanmış/],
      [[sent("gross", FRAME.overload, 24500)], /^1-ci oxunuş \(Brutto\) qəbul edilmədi: indikator artıq yük göstərir$/],
      [[sent("tare", FRAME.zero, 0)], /^1-ci oxunuş \(Tara\) qəbul edilmədi: çəki sıfırdan böyük olmalıdır$/],
      [[sent("gross", FRAME.diagnostic, 24500)], /^1-ci oxunuş \(Brutto\) qəbul edilmədi: indikator vahidsiz/],
      [[sent("gross", FRAME.cut, 24500)], /^1-ci oxunuş \(Brutto\) qəbul edilmədi: indikatorun sətri tanınmadı$/],
      // a true frame with another number next to it: the typed number is not taken
      [[sent("gross", stableGrossHex(24500), 24600)], /^1-ci oxunuş \(Brutto\) qəbul edilmədi: göndərilən çəki indikatorun sətri ilə üst-üstə düşmür$/],
      // every reading of the request is checked, not only the first
      [[good, sent("tare", FRAME.unstable, 9500)], /^2-ci oxunuş \(Tara\) qəbul edilmədi: çəki sabit deyil$/],
      [[good, good], /^2-ci oxunuş \(Brutto\) sorğuda iki dəfə göndərilib$/],
      [[reading("T", "gross", 9000, "16.03.2026 08:10"), reading("T", "tare", 9500, "16.03.2026 08:11")], /^Brutto Taradan kiçik ola bilməz$/],
    ];
    for (const [readings, re] of refused) {
      await expectHttpError(records.createRecord({ ...BASE.scale, readings }, users.op1c), 400, re);
    }
    assert.equal(await countRecords(), 0);
    assert.equal(await countReadings(), 0);
    assert.equal((await getSettings()).receiptCounter, 0, "a refused record uses no receipt number");
  });

  test("the 15 live records are created with the derived fields", async () => {
    for (const f of LIVE_RECORDS) {
      // The dataset opens all 15 trips first and closes them in a later test, so a plate comes in a second time while its
      // first trip is still open on paper. The rule «a truck on site is not entered again» is checked in audit-fixes-2511;
      // here the earlier trips of the plate are closed only for the moment of the insert, and opened again right after.
      const plate = f.input.plateNumber ? normalizePlate(f.input.plateNumber) : null;
      const open = plate && f.input.operationType === "scale"
        ? await db.select({ id: recordsTable.id }).from(recordsTable).where(and(eq(recordsTable.plateNumber, plate), records.onSiteCondition))
        : [];
      for (const o of open) await db.update(recordsTable).set({ exitAt: new Date(0) }).where(eq(recordsTable.id, o.id));
      const created = await records.createRecord(f.input, users[f.actor]);
      for (const o of open) await db.update(recordsTable).set({ exitAt: null }).where(eq(recordsTable.id, o.id));
      id[f.key] = created.id;
      assert.equal(created.status, "active", f.key);
      assert.equal(created.version, 1, f.key);
      assert.equal(created.createdById, users[f.actor].id, f.key);
      assert.equal(created.weightSource, meta.AUTO_WEIGHT_SOURCE[f.input.operationType], f.key);
    }
    const r1 = await record(id.R1);
    assert.equal(r1.plateNumber, "10AA001");
    assert.deepEqual(await weights(id.R1), [24500, null, null], "net is unknown until the truck is weighed on the way out");
    assert.deepEqual(await weights(id.R2), [null, 11000, null]);
    const r3 = await record(id.R3);
    assert.equal(r3.vehicleMake, "KamAZ", "make auto-filled from the vehicle card");
    const r4 = await record(id.R4);
    assert.deepEqual(await weights(id.R4), [30000, 12000, 18000], "both weights at entry → net at once, from the gross reading taken last");
    assert.equal(records.isOnSite(r4), true);
    assert.deepEqual(await weights(id.R7), [29000, 12100, 16900]);
    const r9 = await records.serializeRecordById(id.R9);
    assert.equal(r9!.documentWeightKg, 2600);
    assert.deepEqual(
      r9!.lines.map((l) => [l.productName, l.quantity, l.unit]),
      [["Armatur Ø12", 2.5, "ton"], ["Mismar", 20, "sack"]],
    );
    const r11 = await records.serializeRecordById(id.R11);
    assert.equal(r11!.driverName, null);
    assert.equal(r11!.isOnSite, false, "document records never count as on site");
    const r12 = await records.serializeRecordById(id.R12);
    assert.deepEqual(r12!.lines.map((l) => [l.quantity, l.unit]), [[1, "pcs"]], "machinery: one piece by default");
    assert.equal((await record(id.R14)).direction, "in", "Giriş deklarasiyası is always in");
    assert.equal((await record(id.R15)).direction, "out", "Buraxılış aktı is always out");
    assert.equal((await record(id.R15)).vehicleMake, null);
    assert.equal(await countRecords(), LIVE_RECORDS.length);
  });

  test("weighbridge records take receipt numbers in the order they are created; the others have none", async () => {
    const numbers = await Promise.all(LIVE_RECORDS.map(async (f) => (await record(id[f.key])).receiptNo));
    assert.deepEqual(numbers, [
      receiptNo(1), receiptNo(2), receiptNo(3), receiptNo(4), receiptNo(5), receiptNo(6), receiptNo(7), receiptNo(8),
      null, null, null, null, null, null, null,
    ]);
    assert.match(receiptNo(1), /^\d{2}-000001$/);
    assert.equal((await getSettings()).receiptCounter, 8);
  });

  test("every reading is kept with its frame, its moment and who took it", async () => {
    const r4 = await record(id.R4);
    const forOperator = await readingsLib.serializeReadings(r4, false);
    assert.deepEqual(
      forOperator.map((r) => [r.kind, r.weightKg, fmt(r.readAt), r.operatorName, r.isInitial, r.isFinal, r.rawHex]),
      [
        ["gross", 11900, "17.03.2026 07:45", "Elçin Operator", true, false, null],
        ["gross", 30000, "17.03.2026 07:46", "Elçin Operator", false, true, null],
        ["tare", 12000, "17.03.2026 07:47", "Elçin Operator", true, true, null],
      ],
    );
    // The raw line is shown only to the roles that set the connection up.
    assert.deepEqual(
      (await readingsLib.serializeReadings(r4, true)).map((r) => r.rawHex),
      [stableGrossHex(11900), stableGrossHex(30000), stableGrossHex(12000)],
    );
    assert.deepEqual(await readingList(id.R1), [["gross", 24500, true, true]]);
    assert.deepEqual(await readingList(id.R9), [], "document records have no readings");
    // A reading names its operator for every role (the record's history is where Super Admin leaves no trace).
    assert.deepEqual(
      (await readingsLib.loadReadingRows(id.R8)).map((r) => [r.operatorId, r.operatorName]),
      [[users.super.id, "Super Admin"]],
    );
    assert.equal(await countReadings(), 12, "R1 1 + R2 1 + R3 1 + R4 3 + R5 1 + R6 2 + R7 2 + R8 1");
  });

  test("the make list offers the pinned makes, then the makes on the vehicle cards as they are written", async () => {
    // 12 cards; 20BB015 has no make, the other eleven have one each (MAN is pinned already).
    // «KamAZ» from a card stays next to the pinned «KAMAZ»: spellings are never merged.
    assert.deepEqual(await fleet.listVehicleMakes(), [
      "MAN", "Mercedes-Benz", "KAMAZ",
      "DAF", "Ford Transit", "Gazel", "Howo", "Iveco", "JCB 3CX", "KamAZ", "Scania", "Shacman", "Volvo",
    ]);
  });

  test("a duplicate Qaimə № is refused with a pointer to the existing record", async () => {
    const before = await countRecords();
    const err = await expectHttpError(
      records.createRecord({ ...live("R9"), documentNo: "qm-1001" }, users.opx),
      409,
      /artıq mövcuddur/,
    );
    assert.equal(err.extra["existingRecordId"], id.R9, "case-insensitive match");
    await expectHttpError(records.updateRecord(id.R10, { version: 1, documentNo: "QM-1001" }, users.admin), 409, /artıq mövcuddur/);
    assert.equal(await countRecords(), before);
    assert.equal((await record(id.R10)).version, 1);
  });

  test("a reading that is already stored is never stored a second time", async () => {
    const stored = live("R1").readings![0]!;
    // the same request sent again (a retry after a lost answer) would make a second record
    const again = await expectHttpError(records.createRecord(live("R1"), users.op1c), 409, /^Bu oxunuş artıq saxlanılıb \(qeyd №\d+\)$/);
    assert.equal(again.extra["existingRecordId"], id.R1);
    // …and the reading cannot be attached to another truck's way out either
    const elsewhere = await expectHttpError(
      records.registerExit(id.R2, { exitAt: baku("16.03.2026 11:00"), readings: [stored] }, users.op1c),
      409,
      /artıq saxlanılıb/,
    );
    assert.equal(elsewhere.extra["existingRecordId"], id.R1);
    assert.equal(await countRecords(), LIVE_RECORDS.length);
    assert.equal(await countReadings(), 12);
    assert.equal((await getSettings()).receiptCounter, 8, "the refused record did not use a number");
    assert.equal((await record(id.R2)).version, 1);
  });

  test("the way out needs both weights, a plausible pair and a later time", async () => {
    const at = baku("16.03.2026 12:00");
    // R1 has only its Brutto, R2 only its Tara
    await expectHttpError(records.registerExit(id.R1, { exitAt: at }, users.op1c), 400, /^Çıxışı tamamlamaq üçün Tara tərəzidən oxunmalıdır$/);
    await expectHttpError(records.registerExit(id.R2, { exitAt: at }, users.op1c), 400, /^Çıxışı tamamlamaq üçün Brutto tərəzidən oxunmalıdır$/);
    await expectHttpError(
      records.registerExit(id.R1, { exitAt: at, readings: [reading("T", "gross", 24400, "16.03.2026 12:00")] }, users.op1c),
      400,
      /Tara tərəzidən oxunmalıdır/,
    );
    await expectHttpError(
      records.registerExit(id.R1, { exitAt: at, readings: [reading("T", "tare", 25000, "16.03.2026 12:00")] }, users.op1c),
      400,
      /^Brutto Taradan kiçik ola bilməz$/,
    );
    await expectHttpError(
      records.registerExit(id.R1, { exitAt: at, readings: [sent("tare", FRAME.unstable, 9500)] }, users.op1c),
      400,
      /^1-ci oxunuş \(Tara\) qəbul edilmədi: çəki sabit deyil$/,
    );
    await expectHttpError(
      records.registerExit(id.R1, { exitAt: baku("16.03.2026 08:00"), readings: [reading("T", "tare", 9500, "16.03.2026 08:00")] }, users.op1c),
      400,
      /əvvəl ola bilməz/,
    );
    await expectHttpError(records.registerExit(id.R9, { exitAt: at }, users.opx), 400, /ərazidə deyil/);
    for (const key of ["R1", "R2"] as const) {
      const r = await record(id[key]);
      assert.equal(r.version, 1, `${key}: failed exits leave no version behind`);
      assert.equal(records.isOnSite(r), true, key);
    }
    assert.equal(await countReadings(), 12, "a refused reading is not kept");
  });

  test("the way out closes the trip and computes Netto from the readings taken last", async () => {
    for (const f of LIVE_RECORDS) {
      if (!f.exit) continue;
      const updated = await records.registerExit(id[f.key], { exitAt: f.exit.exitAt, readings: f.exit.readings }, users[f.exit.actor]);
      assert.equal(updated.version, 2, f.key);
      assert.equal(records.isOnSite(updated), false, f.key);
    }
    assert.deepEqual(await weights(id.R1), [24500, 9500, 15000]);
    assert.deepEqual(await weights(id.R2), [27400, 11000, 16400], "tare at entry kept, gross read on the way out");
    assert.deepEqual(await weights(id.R3), [25000, 9500, 15500], "tare read twice on the way out: the second reading counts");
    assert.deepEqual(await weights(id.R5), [26000, 11000, 15000]);
    assert.deepEqual(await weights(id.R6), [31200, 13200, 18000], "both read at entry: the truck leaves without a new reading");
    assert.deepEqual(await weights(id.R7), [29000, 12000, 17000], "the tare read again on the way out replaces the entry tare in the calculation");
    assert.deepEqual(await weights(id.R8), [24000, 10000, 14000]);

    // A repeated reading never overwrites the earlier one: both stay, the last is the one used.
    assert.deepEqual(await readingList(id.R3), [["gross", 25000, true, true], ["tare", 9480, true, false], ["tare", 9500, false, true]]);
    assert.deepEqual(await readingList(id.R7), [["gross", 29000, true, true], ["tare", 12100, true, false], ["tare", 12000, false, true]]);
    assert.equal(await countReadings(), EXPECTED_READING_COUNT);

    // The receipt number is given once: the way out does not change it.
    assert.equal((await record(id.R1)).receiptNo, receiptNo(1));
    assert.equal((await getSettings()).receiptCounter, 8);
    // Only a truck that is on site can leave.
    await expectHttpError(records.registerExit(id.R1, { exitAt: baku("16.03.2026 12:00") }, users.op1c), 400, /ərazidə deyil/);
    assert.deepEqual(await weights(id.R4), [30000, 12000, 18000]);
    assert.equal(records.isOnSite(await record(id.R4)), true);
  });
});

describe("Həyat dövrü: düzəliş, ləğv, bərpa və versiyalar", () => {
  test("an admin edit bumps the version and records only the changed field", async () => {
    const { updated, changes } = await records.updateRecord(id.R5, { version: 2, driverName: "Elnur Qasımov" }, users.admin);
    assert.equal(updated.version, 3);
    assert.equal(updated.driverName, "Elnur Qasımov");
    assert.equal(updated.vehicleMake, "MAN", "untouched fields survive the re-resolution");
    assert.deepEqual(changes, [{ field: "driverName", before: "Kamran Hüseynov", after: "Elnur Qasımov" }]);
  });

  test("a stale version or a matrix violation leaves the record untouched", async () => {
    await expectHttpError(records.updateRecord(id.R5, { version: 2, note: "köhnə" }, users.admin), 409, /başqa istifadəçi/);
    await expectHttpError(records.updateRecord(id.R10, { version: 1, documentNo: "" }, users.admin), 400, /^Sənəd № məcburidir$/);
    assert.equal((await record(id.R5)).version, 3);
    assert.equal((await record(id.R10)).version, 1);
  });

  test("an edit never touches a weight or the receipt number, and cannot change what kind of record it is", async () => {
    // R5 was edited above: its weights and its number are what the indicator and the counter gave
    assert.deepEqual(await weights(id.R5), [26000, 11000, 15000]);
    assert.equal((await record(id.R5)).receiptNo, receiptNo(5));
    assert.deepEqual(await readingList(id.R5), [["gross", 26000, true, true], ["tare", 11000, true, true]]);
    // a weighbridge record cannot become a document record, nor the other way round
    await expectHttpError(
      records.updateRecord(id.R1, { version: 2, operationType: "act", documentNo: "AKT-1" }, users.admin),
      400,
      /redaktə ilə dəyişdirilmir/,
    );
    await expectHttpError(records.updateRecord(id.R10, { version: 1, operationType: "scale" }, users.admin), 400, /redaktə ilə dəyişdirilmir/);
    assert.equal((await record(id.R1)).version, 2);
    assert.equal((await record(id.R1)).operationType, "scale");
    assert.equal((await record(id.R10)).version, 1);
  });

  test("cancel marks the record and keeps it; a cancelled record cannot be cancelled again", async () => {
    const { updated, previousStatus } = await records.cancelRecord(id.R6, "Səhv qeyd", users.admin);
    assert.equal(previousStatus, "active");
    assert.equal(updated.status, "cancelled");
    assert.equal(updated.version, 3);
    assert.equal(updated.cancelReason, "Səhv qeyd");
    assert.equal(updated.cancelledById, users.admin.id);
    assert.equal(records.isOnSite(updated), false);
    await expectHttpError(records.cancelRecord(id.R6, "yenidən", users.admin), 400, /artıq ləğv edilib/);
  });

  test("restore brings a live record back to active", async () => {
    const cancelled = await records.cancelRecord(id.R11, "Təkrar", users.admin);
    assert.equal(cancelled.updated.version, 2);
    const restored = await records.restoreRecord(id.R11, users.admin);
    assert.equal(restored.status, "active");
    assert.equal(restored.version, 3);
    assert.equal(restored.cancelReason, null);
    await expectHttpError(records.restoreRecord(id.R11, users.admin), 400, /ləğv edilməyib/);
  });

  test("an approved correction request changes one field as a 'correction' version", async () => {
    const r7 = await record(id.R7);
    const [request] = await db
      .insert(correctionRequestsTable)
      .values({
        recordId: id.R7,
        field: "project",
        beforeValue: r7.projectName,
        afterValue: "Aypara layihəsi",
        reason: "Layihə səhv seçilib",
        requestedById: users.op1c.id,
      })
      .returning();
    assert.equal((await records.serializeRecordById(id.R7))!.pendingRequestCount, 1);

    const { updated, changes } = await corrections.applyCorrection(id.R7, "project", "Aypara layihəsi", users.admin, request!.reason);
    assert.equal(updated.version, 3);
    assert.equal(updated.projectName, "Aypara layihəsi");
    assert.deepEqual(changes, [{ field: "project", before: "Ada layihəsi", after: "Aypara layihəsi" }]);
    await db
      .update(correctionRequestsTable)
      .set({ status: "approved", reviewedById: users.admin.id, reviewedAt: new Date() })
      .where(eq(correctionRequestsTable.id, request!.id));
    assert.equal((await records.serializeRecordById(id.R7))!.pendingRequestCount, 0);
  });

  test("a correction value is checked before anything is written", async () => {
    await expectHttpError(corrections.buildCorrectionPatch(id.R7, "status", "active"), 400, /açıq deyil/);
    await expectHttpError(corrections.buildCorrectionPatch(id.R7, "plateNumber", "  "), 400, /boş ola bilməz/);
    await expectHttpError(corrections.buildCorrectionPatch(id.R9, "documentWeightKg", "abc"), 400, /rəqəm deyil/);
    await expectHttpError(corrections.buildCorrectionPatch(id.R9, "unit", "qutu"), 400, /Vahid tanınmadı/);
    // A weight or a receipt number cannot be asked to be corrected at all.
    for (const field of ["tareKg", "grossKg", "netKg", "receiptNo"]) {
      await expectHttpError(corrections.buildCorrectionPatch(id.R7, field, "9000"), 400, /açıq deyil/);
    }
    await expectHttpError(corrections.applyCorrection(id.R1, "grossKg", "9000", users.admin, "test"), 400, /açıq deyil/);
    assert.equal((await record(id.R7)).version, 3);
    assert.equal((await record(id.R1)).version, 2);
    assert.deepEqual(await weights(id.R1), [24500, 9500, 15000]);
  });

  test("the version history lists every step with who, what and why", async () => {
    const h1 = await records.loadHistory(id.R1);
    assert.deepEqual(
      h1.map((v) => [v.version, v.changeType, v.changedByName, v.reason]),
      [[2, "exit", "Elçin Operator", null], [1, "create", "Elçin Operator", null]],
    );
    assert.deepEqual(h1[0]!.changes, [
      { field: "exitAt", before: null, after: "16.03.2026 09:05" },
      { field: "tareKg", before: null, after: "9500" },
      { field: "netKg", before: null, after: "15000" },
      { field: "tareReading", before: null, after: "9500 kq · 16.03.2026 09:05" },
    ]);
    assert.deepEqual(h1[1]!.changes, [
      { field: "operationType", before: null, after: "Tərəzi çəkisi" },
      { field: "direction", before: null, after: "Giriş" },
      { field: "status", before: null, after: "active" },
      { field: "entryAt", before: null, after: "16.03.2026 08:10" },
      { field: "plateNumber", before: null, after: "10AA001" },
      { field: "vehicleMake", before: null, after: "KamAZ" },
      { field: "driverName", before: null, after: "Rəşad Əliyev" },
      { field: "senderCompany", before: null, after: "Qum Karxanası MMC" },
      { field: "project", before: null, after: "Ada layihəsi" },
      { field: "receiptNo", before: null, after: receiptNo(1) },
      { field: "productName", before: null, after: "Qum" },
      { field: "unit", before: null, after: "kq" },
      { field: "grossKg", before: null, after: "24500" },
      { field: "weightSource", before: null, after: "Tərəzi" },
      { field: "lines", before: null, after: "Qum kq" },
      { field: "grossReading", before: null, after: "24500 kq · 16.03.2026 08:10" },
    ]);
    // A weight read again on the way out: the history shows the old and the new reading.
    assert.deepEqual((await records.loadHistory(id.R7))[1]!.changes, [
      { field: "exitAt", before: null, after: "18.03.2026 08:50" },
      { field: "tareKg", before: "12100", after: "12000" },
      { field: "netKg", before: "16900", after: "17000" },
      { field: "tareReading", before: "12100 kq · 18.03.2026 08:01", after: "12000 kq · 18.03.2026 08:50" },
    ]);
    // Leaving without a new reading changes the exit time only.
    assert.deepEqual((await records.loadHistory(id.R6))[1]!.changes, [{ field: "exitAt", before: null, after: "17.03.2026 14:40" }]);

    const steps = async (recordId: number) => (await records.loadHistory(recordId)).map((v) => [v.version, v.changeType, v.changedByName, v.reason]);
    assert.deepEqual(await steps(id.R5), [[3, "update", "Admin İstifadəçi", null], [2, "exit", "Elçin Operator", null], [1, "create", "Elçin Operator", null]]);
    assert.deepEqual(await steps(id.R6), [[3, "cancel", "Admin İstifadəçi", "Səhv qeyd"], [2, "exit", "Elçin Operator", null], [1, "create", "Elçin Operator", null]]);
    assert.deepEqual((await records.loadHistory(id.R6))[0]!.changes, [{ field: "status", before: "active", after: "cancelled" }]);
    assert.deepEqual(await steps(id.R7), [[3, "correction", "Admin İstifadəçi", "Layihə səhv seçilib"], [2, "exit", "Elçin Operator", null], [1, "create", "Elçin Operator", null]]);
    assert.deepEqual(await steps(id.R11), [[3, "restore", "Admin İstifadəçi", null], [2, "cancel", "Admin İstifadəçi", "Təkrar"], [1, "create", "Aygün Operator", null]]);
    assert.deepEqual((await records.loadHistory(id.R11))[0]!.changes, [{ field: "status", before: "cancelled", after: "active" }]);

    // Super Admin leaves no trace: the record moved to version 2 with no history rows at all.
    assert.equal((await record(id.R8)).version, 2);
    assert.deepEqual(await steps(id.R8), []);

    // Everyone else: the newest history row is always the record's current version.
    for (const f of LIVE_RECORDS) {
      if (f.actor === "super") continue;
      const [latest] = await records.loadHistory(id[f.key]);
      assert.equal(latest?.version, (await record(id[f.key])).version, f.key);
    }
  });
});

// ---------------------------------------------------------------- final pair & receipt prints

describe("Yekun oxunuşun seçilməsi və qəbz çapı", () => {
  const steps = async (recordId: number) => (await records.loadHistory(recordId)).map((v) => [v.version, v.changeType, v.changedByName]);

  test("another stored reading can be chosen for the calculation — nothing is typed, changed or removed", async () => {
    const [gross, firstTare, lastTare] = await readingsLib.loadReadingRows(id.R3);

    // choosing the reading that is already used is not a change
    const same = await records.selectFinalWeights(id.R3, { version: 2, tareReadingId: lastTare!.id }, users.admin);
    assert.deepEqual([same.updated.version, same.changes], [2, []]);
    assert.equal((await records.loadHistory(id.R3)).length, 2);

    const { updated, changes } = await records.selectFinalWeights(id.R3, { version: 2, tareReadingId: firstTare!.id }, users.admin);
    assert.deepEqual([updated.version, updated.grossKg, updated.tareKg, updated.netKg], [3, 25000, 9480, 15520]);
    assert.deepEqual([updated.grossReadingId, updated.tareReadingId], [gross!.id, firstTare!.id]);
    assert.deepEqual(changes, [
      { field: "tareKg", before: "9500", after: "9480" },
      { field: "netKg", before: "15500", after: "15520" },
      { field: "tareReading", before: "9500 kq · 17.03.2026 00:20", after: "9480 kq · 17.03.2026 00:19" },
    ]);
    assert.deepEqual(await readingList(id.R3), [["gross", 25000, true, true], ["tare", 9480, true, true], ["tare", 9500, false, false]]);

    // and back to the reading taken last, which the rest of the dataset counts with
    const back = await records.selectFinalWeights(id.R3, { version: 3, grossReadingId: gross!.id, tareReadingId: lastTare!.id }, users.admin);
    assert.deepEqual([back.updated.version, back.updated.grossKg, back.updated.tareKg, back.updated.netKg], [4, 25000, 9500, 15500]);
    assert.deepEqual(back.changes, [
      { field: "tareKg", before: "9480", after: "9500" },
      { field: "netKg", before: "15520", after: "15500" },
      { field: "tareReading", before: "9480 kq · 17.03.2026 00:19", after: "9500 kq · 17.03.2026 00:20" },
    ]);
    assert.deepEqual(await readingList(id.R3), [["gross", 25000, true, true], ["tare", 9480, true, false], ["tare", 9500, false, true]]);
    assert.deepEqual(await steps(id.R3), [
      [4, "weight_select", "Admin İstifadəçi"],
      [3, "weight_select", "Admin İstifadəçi"],
      [2, "exit", "Elçin Operator"],
      [1, "create", "Elçin Operator"],
    ]);
    assert.equal(back.updated.receiptNo, receiptNo(3), "the receipt number stays");
    assert.equal(await countReadings(), EXPECTED_READING_COUNT);
  });

  test("a choice that cannot be right is refused", async () => {
    const [halfOn, r4Gross, r4Tare] = await readingsLib.loadReadingRows(id.R4);
    const [r3Gross] = await readingsLib.loadReadingRows(id.R3);
    const [r6Gross] = await readingsLib.loadReadingRows(id.R6);
    const select = (recordId: number, data: Parameters<typeof records.selectFinalWeights>[1]) =>
      records.selectFinalWeights(recordId, data, users.admin);

    await expectHttpError(select(id.R4, { version: 1, grossReadingId: halfOn!.id }), 400, /^Brutto Taradan kiçik ola bilməz$/); // 11900 < 12000
    await expectHttpError(select(id.R4, { version: 1, grossReadingId: r4Tare!.id }), 400, /^Seçilən oxunuş Brutto deyil$/);
    await expectHttpError(select(id.R4, { version: 1, tareReadingId: r4Gross!.id }), 400, /^Seçilən oxunuş Tara deyil$/);
    await expectHttpError(select(id.R4, { version: 1, grossReadingId: r3Gross!.id }), 400, /bu qeydə aid deyil/);
    await expectHttpError(select(id.R4, { version: 1 }), 400, /göstərilməyib/);
    await expectHttpError(select(id.R4, { version: 7, grossReadingId: halfOn!.id }), 409, /başqa istifadəçi/);
    await expectHttpError(select(id.R9, { version: 1, grossReadingId: r4Gross!.id }), 400, /yalnız tərəzi qeydində/);
    await expectHttpError(select(id.R6, { version: 3, grossReadingId: r6Gross!.id }), 400, /Ləğv edilmiş/);

    const r4 = await record(id.R4);
    assert.equal(r4.version, 1);
    assert.deepEqual(await weights(id.R4), [30000, 12000, 18000]);
    assert.deepEqual([r4.grossReadingId, r4.tareReadingId], [r4Gross!.id, r4Tare!.id]);
  });

  test("printing a receipt is noted; a reprint adds to the print list and changes nothing else", async () => {
    const first = await records.logReceiptPrint(id.R1, users.op1c);
    assert.equal(first.isReprint, false);
    assert.deepEqual(first.prints.map((p) => p.printedByName), ["Elçin Operator"]);

    const second = await records.logReceiptPrint(id.R1, users.admin);
    assert.equal(second.isReprint, true);
    assert.deepEqual(second.prints.map((p) => p.printedByName), ["Elçin Operator", "Admin İstifadəçi"]);
    assert.ok(second.prints.every((p) => p.printedAt instanceof Date));

    // Super Admin prints the same receipt and leaves no row.
    const third = await records.logReceiptPrint(id.R1, users.super);
    assert.equal(third.isReprint, true);
    assert.deepEqual(third.prints.map((p) => p.printedByName), ["Elçin Operator", "Admin İstifadəçi"]);

    const r1 = await record(id.R1);
    assert.deepEqual([r1.version, r1.receiptNo], [2, receiptNo(1)]);
    assert.deepEqual(await weights(id.R1), [24500, 9500, 15000]);
    assert.equal((await records.loadHistory(id.R1)).length, 2, "a print is not a version of the record");
    assert.equal((await getSettings()).receiptCounter, 8, "a reprint takes no new number");

    // Super Admin's own record, printed by Super Admin only: still nothing in the list.
    const own = await records.logReceiptPrint(id.R8, users.super);
    assert.deepEqual([own.isReprint, own.prints.length], [false, 0]);

    // Only a record with a receipt number can be printed; a record outside the operator's work is "not found".
    await expectHttpError(records.logReceiptPrint(id.R9, users.admin), 400, /qəbz nömrəsi yoxdur/);
    await expectHttpError(records.logReceiptPrint(id.R1, users.opx), 404, /tapılmadı/);
    await expectHttpError(records.logReceiptPrint(999_999, users.admin), 404, /tapılmadı/);
  });
});

// ---------------------------------------------------------------- historical Excel import

const EXPECTED_MAPPING: Record<string, string> = {
  // «Tarix» is the day of the operation; the two time columns give the moments of entry and exit.
  Tarix: "operationDate",
  "Giriş vaxtı": "entryAt",
  "Çıxış vaxtı": "exitAt",
  "Əməliyyat növü": "operationTypeLabel",
  İstiqamət: "direction",
  "NV nömrəsi": "plateNumber",
  "NV markası": "vehicleMake",
  Sürücü: "driverName",
  Göndərən: "senderCompany",
  "Qəbul edən": "receiverCompany",
  Layihə: "project",
  "Sənəd №": "documentNo",
  // The receipt number of the old bookkeeping is kept as written, apart from the panel's own sequence.
  "Qəbz №": "originalReceiptNo",
  "Malın adı": "productName",
  Miqdar: "quantity",
  Vahid: "unit",
  Tara: "tareKg",
  Brutto: "grossKg",
  Netto: "netKg",
  "Sənəd üzrə çəki": "documentWeightKg",
  "Təhvil alan": "receivedBy",
  Qeyd: "note",
};

/** Every type label of the sheet, as written, with the type suggested for it. */
const EXPECTED_TYPE_MAPPING: Record<string, string> = {
  "Tərəzi çəkisi": "scale",
  Qaimə: "invoice",
  Akt: "act",
  Texnika: "machinery",
  "Buraxılış aktı": "release_act",
  "Giriş deklarasiyası": "entry_decl",
};

const REPORT_LEAD_COLUMNS = ["Sətir №", "Nəticə", "Səbəb", "Xəbərdarlıqlar", "Yaranan qeyd №", "Uyğun gələn qeyd №", "Düzəlişlər"];

async function buildArchiveWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Arxiv");
  ws.addRow([ARCHIVE_TITLE_ROW]);
  ws.addRow(meta.EXPORT_COLUMNS);
  for (const cells of ARCHIVE_ROWS) ws.addRow(cells.map((c) => (c === "" ? null : c)));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("Tarixi Excel idxalı (imports/)", () => {
  let file: Buffer;
  let session: ImportSessionRow;
  const rowCounts = (c: { pending: number; records: number; errors: number }) => ({
    rows: ARCHIVE_ROW_COUNT,
    review: 0,
    duplicates: 0,
    totals: 0,
    notes: 0,
    ...c,
  });

  test("the header row is found below the title; every column and every type label gets a suggestion", async () => {
    file = await buildArchiveWorkbook();
    session = await imports.createSession(file, ARCHIVE_FILE_NAME, users.admin);
    assert.deepEqual([session.status, session.totalRows, session.uploadedById], ["uploaded", ARCHIVE_ROW_COUNT, users.admin.id]);
    const sheets = await imports.loadSheets(session.id);
    assert.equal(sheets.length, 1);
    const sheet = sheets[0]!;
    assert.deepEqual(
      [sheet.sheetNo, sheet.name, sheet.kind, sheet.selected, sheet.headerRowNo, sheet.totalRows],
      [1, "Arxiv", "detail", true, 2, ARCHIVE_ROW_COUNT],
    );
    assert.deepEqual([sheet.defaultType, sheet.weightUnit, sheet.totalUnit], [null, "kg", null]);
    assert.deepEqual(sheet.headers, meta.EXPORT_COLUMNS);
    assert.equal(sheet.sampleRows.length, 8);
    assert.equal(sheet.sampleRows[1]![0], "02.02.2026", "a real Excel date cell is read as a Baku date");
    assert.equal(sheet.sampleRows[2]![14], "2.5", "numeric cells are kept as text until parsing");
    assert.deepEqual(sheet.mapping, EXPECTED_MAPPING);
    assert.deepEqual(sheet.typeMapping, EXPECTED_TYPE_MAPPING);
    // Nothing is made before somebody has seen what the rows would become.
    await expectHttpError(imports.startRun(session.id, users.admin, false), 400, /^Əvvəlcə yoxlama aparılmalıdır$/);
  });

  test("the dry run tells what every row would become and saves nothing", async () => {
    const before = await countRecords();
    session = await imports.validateSession(session.id);
    assert.equal(session.status, "validated");
    assert.deepEqual(session.preview, EXPECTED_PREVIEW);
    assert.equal(await countRecords(), before);
    assert.deepEqual(await imports.sessionCounts(session.id), rowCounts({ pending: ARCHIVE_ROW_COUNT, records: 0, errors: 0 }));
  });

  test("a readable row becomes a record of its own type; the others are set aside with the reason", async () => {
    const before = await countRecords();
    await imports.startRun(session.id, users.admin, false);
    await imports.whenIdle();
    session = (await imports.loadSession(session.id))!;
    assert.deepEqual([session.status, session.progress, session.error], ["done", 100, null]);
    assert.deepEqual([session.result!.importedRows, session.result!.skippedRows], [ARCHIVE_RECORD_COUNT, 2]);
    assert.deepEqual(await imports.sessionCounts(session.id), rowCounts({ pending: 0, records: ARCHIVE_RECORD_COUNT, errors: 2 }));
    assert.equal(await countRecords(), before + ARCHIVE_RECORD_COUNT);

    const imported = await db
      .select()
      .from(recordsTable)
      .where(eq(recordsTable.importSessionId, session.id))
      .orderBy(asc(recordsTable.importRowNo));
    assert.deepEqual(
      imported.map((r) => r.importRowNo),
      ARCHIVE_RECORD_KEYS.map(archiveRowNo),
    );
    imported.forEach((r, i) => {
      const key = `A${ARCHIVE_RECORD_KEYS[i]!}` as const;
      id[key] = r.id;
      // An ordinary record of its type — the separate «arxiv (idxal)» status is not used any more.
      assert.deepEqual([r.status, r.origin, r.version, r.createdById], ["active", "historical_excel", 1, users.admin.id], key);
    });
    const [lines] = await db.select({ n: count() }).from(recordLinesTable).where(eq(recordLinesTable.recordId, id.A1));
    assert.equal(Number(lines!.n), 1);
    const versions = await db
      .select({ changeType: recordVersionsTable.changeType, version: recordVersionsTable.version, reason: recordVersionsTable.reason })
      .from(recordVersionsTable)
      .where(eq(recordVersionsTable.recordId, id.A12));
    assert.deepEqual(versions, [{ changeType: "import", version: 1, reason: `İdxal #${session.id} (${ARCHIVE_FILE_NAME})` }]);
    // An import brings weights as the file wrote them: no reading is made up and no receipt number is taken.
    assert.equal(await countReadings(), EXPECTED_READING_COUNT);
    assert.equal((await getSettings()).receiptCounter, 8);
    assert.deepEqual(imported.filter((r) => r.receiptNo !== null || r.grossReadingId !== null || r.tareReadingId !== null), []);

    const errors = await imports.listRows({ sessionId: session.id, outcome: "error", page: 1, pageSize: 50 });
    assert.deepEqual(
      errors.items.map((r) => [r.rowNo, r.reasonCode, r.reason, r.recordId]),
      EXPECTED_ERROR_ROWS.map((e) => [...e, null]),
    );
    const made = await imports.listRows({ sessionId: session.id, outcome: "record", page: 1, pageSize: 50 });
    assert.deepEqual(
      made.items.map((r) => r.recordId),
      imported.map((r) => r.id),
    );
    assert.deepEqual(
      made.items.filter((r) => r.warnings.length).map((r) => [r.rowNo, r.warnings]),
      EXPECTED_WARNING_ROWS,
    );
  });

  test("a record keeps what its row says and nothing else", async () => {
    const a1 = await record(id.A1);
    // «Tərəzi çəkisi» of the old bookkeeping is a weight written into a sheet — never an indicator reading.
    assert.deepEqual([a1.operationType, a1.direction, a1.weightSource], ["scale", "in", "onec"]);
    assert.deepEqual([a1.originalReceiptNo, a1.receiptNo, a1.order1cNo], ["Q-5501", null, null], "the receipt number of the source stays apart from the panel's sequence");
    assert.deepEqual(
      [fmt(a1.operationDate), fmt(a1.entryAt), fmt(a1.exitAt)],
      ["02.02.2026 00:00", "02.02.2026 08:12", "02.02.2026 09:01"],
    );
    assert.deepEqual([a1.tareKg, a1.grossKg, a1.netKg], [9500, 24300, 14800]);
    const a2 = await record(id.A2);
    assert.deepEqual([a2.direction, a2.netKg, fmt(a2.entryAt)], ["out", 15000, "02.02.2026 10:30"], "the Netto of the source is kept even when it does not add up");
    const a3 = await record(id.A3);
    assert.deepEqual([a3.documentNo, a3.documentWeightKg, a3.receivedBy, a3.weightSource], ["QM-0001", 2600, "Anbardar Məmməd", "document"]);
    const a4 = await records.serializeRecordById(id.A4);
    assert.equal(a4!.vehicleMake, null, "an empty make cell stays empty — the vehicle card is not read into the record");
    assert.deepEqual(
      a4!.lines.map((l) => [l.productName, l.quantity, l.unit, l.unitText]),
      [["Kabel", 300, "m", "metr"]],
      "the unit keeps the spelling of the source next to the unit it was read as",
    );
    const a7 = await record(id.A7);
    assert.deepEqual([a7.driverName, a7.documentNo, a7.note], [null, null, "Sürücü qeyd olunmayıb"], "what the source does not have is not demanded");
    const a9 = await record(id.A9);
    assert.deepEqual(
      [a9.entryAt, fmt(a9.exitAt), fmt(a9.operationDate), a9.direction, a9.driverName, a9.vehicleMake],
      [null, "06.02.2026 10:00", "06.02.2026 00:00", "out", null, null],
    );
    const a10 = await record(id.A10);
    assert.deepEqual([a10.direction, a10.vehicleMake], ["internal", "JCB"], "the make as written, not the vehicle card's «JCB 3CX»");
    const a11 = await record(id.A11);
    assert.deepEqual([a11.direction, a11.entryAt, fmt(a11.exitAt)], ["out", null, "07.02.2026 17:05"]);
    const a12 = await record(id.A12);
    assert.deepEqual(
      [a12.direction, a12.entryAt, a12.exitAt, fmt(a12.operationDate)],
      ["in", null, null, "08.02.2026 00:00"],
      "a time that cannot be read is left empty, not replaced by midnight",
    );
  });

  test("an invoice number alone never merges two rows, nor a row with a record of the panel", async () => {
    // A3 and A4 carry the same № in two spellings on different vehicles; A5 carries the № of live R10 on another day.
    const [a3, a4, a5, r10] = [await record(id.A3), await record(id.A4), await record(id.A5), await record(id.R10)];
    assert.deepEqual([a3.documentNo, a4.documentNo], ["QM-0001", "qm-0001"]);
    assert.notEqual(a3.id, a4.id);
    assert.deepEqual([a5.documentNo, r10.documentNo, a5.status, r10.status], ["QM-1002", "QM-1002", "active", "active"]);
    assert.deepEqual(await imports.sessionCounts(session.id), rowCounts({ pending: 0, records: ARCHIVE_RECORD_COUNT, errors: 2 }));
  });

  test("a historical Qaimə № blocks a new live one too", async () => {
    const err = await expectHttpError(records.createRecord({ ...live("R9"), documentNo: "QM-0001" }, users.opx), 409, /artıq mövcuddur/);
    assert.equal(err.extra["existingRecordId"], id.A4, "the newest matching record is reported");
  });

  test("every historical record leads back to its file, sheet and row; the file itself is kept", async () => {
    const source = await imports.loadRecordSource(await record(id.A3));
    assert.ok(source);
    assert.deepEqual(
      [source.sessionId, source.fileName, source.hasFile, source.sheetName, source.rowNo, source.fixes],
      [session.id, ARCHIVE_FILE_NAME, true, "Arxiv", archiveRowNo(3), null],
    );
    assert.deepEqual(source.headers, meta.EXPORT_COLUMNS);
    assert.deepEqual(
      source.cells.map((c) => (c === "" ? null : c)),
      ARCHIVE_ROWS[2]!.map(archiveCellText),
    );
    assert.equal(await imports.loadRecordSource(await record(id.R1)), null, "a record made in the panel has no source file");

    const stored = await imports.loadFile(session.id);
    assert.ok(stored);
    assert.equal(stored.sizeBytes, file.length);
    assert.ok(stored.data.equals(file), "byte for byte");
    // The same file is not taken a second time, whatever it is called.
    const before = await countRecords();
    const again = await expectHttpError(imports.createSession(file, "arxiv-surət.xlsx", users.admin), 409, /^Bu fayl artıq yüklənib — eyni fayl ikinci dəfə götürülmür$/);
    assert.equal(again.extra["existingSessionId"], session.id);
    assert.equal(await countRecords(), before);
    assert.equal((await imports.listSessions()).length, 1);
  });

  test("the import report lists the counts and every source row with what became of it", async () => {
    const wb = await captureXlsx((res) => imports.streamImportReport(res, session));
    assert.deepEqual(
      wb.worksheets.map((w) => w.name),
      ["Xülasə", "1. Arxiv", "Dövr cəmləri"],
    );

    const summary = wb.worksheets[0]!;
    const width = 12;
    assert.equal(summary.rowCount, EXPECTED_REPORT_SUMMARY.length);
    const got = EXPECTED_REPORT_SUMMARY.map((_, i) => rowCells(summary, i + 1, width));
    // Rows 3 and 6 carry the moments of the upload and of the report: their shape is checked, the rest is compared exactly.
    assert.match(String(got[2]![1]), /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2} · Admin İstifadəçi$/);
    assert.match(String(got[5]![1]), /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/);
    got[2]![1] = REPORT_TIME;
    got[5]![1] = REPORT_TIME;
    assert.deepEqual(
      got,
      EXPECTED_REPORT_SUMMARY.map((cells) => [...cells, ...Array.from({ length: width - cells.length }, () => null)]),
    );

    const rows = wb.worksheets[1]!;
    assert.deepEqual(rowValues(rows, 1), [...REPORT_LEAD_COLUMNS, ...meta.EXPORT_COLUMNS]);
    assert.equal(rows.rowCount, 1 + ARCHIVE_ROW_COUNT);
    ARCHIVE_ROWS.forEach((cells, i) => {
      const k = i + 1;
      const made = (ARCHIVE_RECORD_KEYS as readonly number[]).includes(k);
      const error = EXPECTED_ERROR_ROWS.find((e) => e[0] === archiveRowNo(k));
      const warned = EXPECTED_WARNING_ROWS.find((w) => w[0] === archiveRowNo(k));
      assert.deepEqual(
        rowCells(rows, k + 1, REPORT_LEAD_COLUMNS.length + meta.EXPORT_COLUMNS.length),
        [
          archiveRowNo(k),
          made ? "Qeyd yarandı" : "Xətalı sətir",
          error ? error[2] : null,
          warned ? warned[1].map((w) => w.message).join("; ") : null,
          made ? id[`A${k}`] : null,
          null,
          null,
          ...cells.map(archiveCellText),
        ],
        `A${k}`,
      );
    });

    const totals = wb.worksheets[2]!;
    assert.deepEqual(rowValues(totals, 1), ["Vərəq", "Sətir №", "Dövr", "Başlanğıc", "Son", "Nəyin cəmi", "Cəm", "Vahid"]);
    assert.equal(totals.rowCount, 1);
  });
});

// ---------------------------------------------------------------- scope

describe("Operator görmə dairəsi", () => {
  test("each operator sees only the records of their own kind of work", async () => {
    assert.equal(await countRecords(), EXPECTED_SCOPE.all);
    assert.equal(await countRecords(records.recordScope(users.op1c)), EXPECTED_SCOPE.op1c);
    assert.equal(await countRecords(records.recordScope(users.opx)), EXPECTED_SCOPE.opx);
    for (const u of [users.admin, users.manager, users.super]) {
      assert.equal(records.recordScope(u), undefined);
      assert.equal(await countRecords(records.recordScope(u)), EXPECTED_SCOPE.all);
    }
    // No row becomes «Təyin edilməyib» any more; a record of that type left from before v2.6 is still nobody's work.
    const unassigned = { ...(await record(id.A1)), operationType: "unassigned" as const };
    assert.equal(records.canSeeRecord(users.op1c, unassigned), false, "unassigned rows are nobody's work");
    assert.equal(records.canSeeRecord(users.opx, unassigned), false);
    assert.equal(records.canSeeRecord(users.admin, unassigned), true);
    // A historical record is an ordinary record of its type: the operator of that kind of work sees it.
    assert.equal(records.canSeeRecord(users.op1c, await record(id.A1)), true);
    assert.equal(records.canSeeRecord(users.opx, await record(id.A1)), false);
    assert.equal(records.canSeeRecord(users.opx, await record(id.A3)), true);
    assert.equal(records.canSeeRecord(users.op1c, await record(id.A3)), false);
    assert.equal(records.canSeeRecord(users.op1c, await record(id.R1)), true);
    assert.equal(records.canSeeRecord(users.opx, await record(id.R1)), false);
    assert.equal(records.canSeeRecord(users.op1c, await record(id.R9)), false);
    assert.equal(records.canSeeRecord(users.opx, await record(id.R9)), true);
  });

  test("only the open weighbridge trip is on site", async () => {
    const onSite = await db
      .select({ id: recordsTable.id })
      .from(recordsTable)
      .where(and(records.onSiteCondition, records.recordScope(users.op1c)));
    assert.deepEqual(onSite.map((r) => r.id), [id.R4]);
    assert.equal(await countRecords(and(records.onSiteCondition, records.recordScope(users.opx))), 0);
    assert.equal(await countRecords(records.onSiteCondition), EXPECTED_SCOPE.onSiteScale);
    // A historical weighing whose source gives no exit time is not a truck on the site.
    assert.equal(records.isOnSite({ ...(await record(id.A1)), exitAt: null }), false);
    assert.equal(records.isOnSite({ ...(await record(id.R1)), exitAt: null }), true);
  });
});

// ---------------------------------------------------------------- export

const HEADER = {
  companyName: "SeaBreeze Construction",
  checkpointName: "Nəzarət-buraxılış məntəqəsi",
  periodLabel: "bütün dövr",
  generatedBy: "Audit Nəzarətçi",
};
const COLUMN_COUNT = 22;

async function exportRows(user: User | null): Promise<unknown[][]> {
  const wb = await captureXlsx((res) =>
    excel.streamRecordsXlsx(res, HEADER, "test.xlsx", (emit) => records.iterateRecordsForExport(user ? records.recordScope(user) : undefined, emit)),
  );
  const ws = wb.worksheets[0]!;
  const out: unknown[][] = [];
  for (let n = EXPECTED_EXPORT.headerRows + 1; n <= ws.rowCount; n++) out.push(rowCells(ws, n, COLUMN_COUNT));
  return out;
}

describe("Excel ixracı — 22 sütun (excel.ts)", () => {
  test("header block, column titles and every data cell match the fixture", async () => {
    const wb = await captureXlsx((res) =>
      excel.streamRecordsXlsx(res, HEADER, "test.xlsx", (emit) => records.iterateRecordsForExport(undefined, emit)),
    );
    const ws = wb.worksheets[0]!;
    assert.equal(ws.name, "Qeydlər");
    assert.equal(meta.EXPORT_COLUMNS.length, COLUMN_COUNT);
    assert.deepEqual(rowValues(ws, 1), ["SeaBreeze Construction — Nəzarət-buraxılış məntəqəsi"]);
    assert.deepEqual(rowValues(ws, 2), ["Dövr: bütün dövr"]);
    const generated = rowValues(ws, 3)[0];
    assert.match(String(generated), /^Hazırlanıb: \d{2}\.\d{2}\.\d{4} \d{2}:\d{2} · Audit Nəzarətçi$/);
    assert.deepEqual(rowValues(ws, 4), []);
    assert.deepEqual(rowValues(ws, 5), meta.EXPORT_COLUMNS);
    assert.equal(ws.rowCount, EXPECTED_EXPORT.headerRows + EXPECTED_EXPORT.dataRows);

    const rows = await exportRows(null);
    assert.equal(rows.length, EXPECTED_EXPORT_ROWS.length);
    rows.forEach((row, i) => assert.deepEqual(row, EXPECTED_EXPORT_ROWS[i], `ixrac sətri ${i + 1} (fayl sətri ${i + 1 + EXPECTED_EXPORT.headerRows})`));

    const sum = (col: number) => rows.reduce((acc, r) => acc + (typeof r[col] === "number" ? (r[col] as number) : 0), 0);
    assert.equal(sum(14), EXPECTED_EXPORT.quantity, "Miqdar");
    assert.equal(sum(16), EXPECTED_EXPORT.tareKg, "Tara");
    assert.equal(sum(17), EXPECTED_EXPORT.grossKg, "Brutto");
    assert.equal(sum(18), EXPECTED_EXPORT.netKg, "Netto");
  });

  test("an operator's export is limited to their own kind of records", async () => {
    const scale = await exportRows(users.op1c);
    assert.equal(scale.length, EXPECTED_SCOPE.op1c);
    assert.ok(scale.every((r) => r[3] === "Tərəzi çəkisi"));
    const documents = await exportRows(users.opx);
    assert.equal(documents.length, EXPECTED_SCOPE.opx + 1, "R9 has two lines");
    assert.ok(documents.every((r) => r[3] !== "Tərəzi çəkisi" && r[3] !== "Təyin edilməyib"));
  });

  test("paging through the records does not change their order or lose any", async () => {
    const collect = async (batch?: number) => {
      const ids: number[] = [];
      await records.iterateRecordsForExport(undefined, (r) => ids.push(r.id), batch);
      return ids;
    };
    const all = await collect();
    assert.equal(all.length, EXPECTED_SCOPE.all);
    assert.deepEqual(await collect(5), all);
    assert.deepEqual(await collect(1), all);
    // Historical records stand at the dates of their own operations — February, before the live records of March.
    assert.deepEqual(
      all.slice(0, ARCHIVE_RECORD_COUNT),
      ARCHIVE_RECORD_KEYS.map((k) => id[`A${k}`]),
    );
    assert.deepEqual(all.slice(ARCHIVE_RECORD_COUNT), [id.R1, id.R9, id.R2, id.R10, id.R3, id.R4, id.R5, id.R11, id.R12, id.R6, id.R7, id.R8, id.R13, id.R14, id.R15]);
  });
});

// ---------------------------------------------------------------- historical records afterwards

describe("Tarixi qeydlər sonradan", () => {
  test("a cancelled historical record is restored as an ordinary active record", async () => {
    await records.cancelRecord(id.A1, "Yanlış il", users.admin);
    const restored = await records.restoreRecord(id.A1, users.admin);
    assert.equal(restored.status, "active");
    assert.equal(restored.version, 3);
    assert.deepEqual(
      (await records.loadHistory(id.A1)).map((v) => [v.version, v.changeType]),
      [[3, "restore"], [2, "cancel"], [1, "import"]],
    );
  });

  test("an incomplete historical record can still be corrected; only a plate that cannot be one is refused", async () => {
    const { updated } = await corrections.applyCorrection(id.A7, "note", "Yoxlanıldı", users.admin, "Arxiv yoxlaması");
    assert.equal(updated.version, 2);
    assert.equal(updated.note, "Yoxlanıldı");
    assert.deepEqual([updated.driverName, updated.documentNo], [null, null], "the missing driver and document number are not demanded from a historical record");
    assert.equal(updated.status, "active");
    await expectHttpError(records.updateRecord(id.A7, { version: 2, plateNumber: "7" }, users.admin), 400, /^NV nömrəsi düzgün deyil$/);
    assert.equal((await record(id.A7)).version, 2);
  });

  test("a historical weighing has no readings and no receipt of the panel; its weights stay what the source said", async () => {
    const a2 = await record(id.A2);
    assert.deepEqual(await readingsLib.serializeReadings(a2, true), []);
    await expectHttpError(records.logReceiptPrint(id.A2, users.admin), 400, /qəbz nömrəsi yoxdur/);
    const [r1Gross] = await readingsLib.loadReadingRows(id.R1);
    await expectHttpError(
      records.selectFinalWeights(id.A2, { version: 1, grossReadingId: r1Gross!.id }, users.admin),
      400,
      /bu qeydə aid deyil/,
    );
    // An edit — even one that corrects the type — leaves the weights of the source, and where they come from, in place.
    const { updated, changes } = await records.updateRecord(id.A2, { version: 1, operationType: "act", documentNo: "AKT-A2" }, users.admin);
    assert.deepEqual(
      [updated.operationType, updated.status, updated.version, updated.tareKg, updated.grossKg, updated.netKg, updated.receiptNo, updated.weightSource],
      ["act", "active", 2, 11000, 27000, 15000, null, "onec"],
    );
    assert.deepEqual(changes.map((c) => c.field), ["operationType", "documentNo"]);
  });

  test("the unit keeps the spelling of the source until another unit is chosen", async () => {
    const line = async () => (await records.serializeRecordById(id.A5))!.lines.map((l) => [l.productName, l.quantity, l.unit, l.unitText]);
    assert.deepEqual(await line(), [["Boya", 15, "l", "litr"]]);
    await records.updateRecord(id.A5, { version: 1, lines: [{ productName: "Boya", quantity: 16, unit: "l", unitText: "litr" }] }, users.admin);
    assert.deepEqual(await line(), [["Boya", 16, "l", "litr"]]);
    await records.updateRecord(id.A5, { version: 2, lines: [{ productName: "Boya", quantity: 16, unit: "kg", unitText: "litr" }] }, users.admin);
    assert.deepEqual(await line(), [["Boya", 16, "kg", null]], "a unit chosen in the edit has no source spelling");
  });
});

// ---------------------------------------------------------------- the Audit department's own layout

/**
 * The real workbook of the Audit department (88 134 rows, 30.10.2026) differs
 * from our template: a 10-row letterhead, its own header names, times typed
 * into date-formatted cells (ExcelJS returns them as 30.12.1899 hh:mm), bare
 * serials, "16;41"-style strings, quantities formatted as dates, and labels we
 * have no type for. Four rows cover each of those; expectations by hand:
 *
 *   X1 Tərəzi qəbzi, 01.01.2026, times as date-cells 18:34 / 22:43, Tara "13 660" text,
 *      Brutto 51220, Netto 37560, unit Kub, registrar Quliyev Elvin → scale with the weight
 *      of the old bookkeeping, note "Qeydiyyatı aparan: Quliyev Elvin", quantity 1 m³ written «Kub».
 *   X2 Qayimə (spelling), times "`12:59" / "16;41", quantity cell = date 02.01.1900 (serial 3),
 *      unit Kv/m, note "tel 055" → invoice, 12:59 / 16:41, quantity 3 m² written «Kv/m», note
 *      "Qeydiyyatı aparan: Həsənov Rauf; tel 055".
 *   X3 Bilet — a label no type is suggested for: the row is set aside with
 *      «Əməliyyat növü təyin edilməyib: «Bilet»» and makes no record.
 *   X4 Akt, date typed as the bare serial 46023 (= 01.01.2026), entry "14625" (not a
 *      time) → act of 01.01.2026 without an entry time, warning «Giriş vaxtı oxunmadı: «14625»».
 *
 * The sheet has no direction column: no record gets a direction.
 */
const AUDIT_FILE_NAME = "Tərəzi postu hesabatı.xlsx";
const AUDIT_HEADERS = [
  "Sıra", "Post əməliyyatın adı", "Tarix", "Giriş Saatı", "Çıxış Saatı",
  "Nəqliyyat vasitəsinin markası", "Nəqliyyat vasitəsinin nömrəsi", "Sürücünün adı",
  "Göndərən şirkətin adı\nkontragent", "Malı qəbul edən şirkət", "Layihə adı", "Qaimə nömrəsi",
  "1C sifariş nömrəsi", "Malın Adı", "Tara(kg)", "Bruttoçəki(kg)", "Netto (kg)", "Ölçü Vahidi",
  "Miqdar", "Təhvil alan", "Qeydiyyatı aparanın adı və soyadı", "Qeyd",
];
const EXPECTED_AUDIT_MAPPING = [
  "", "operationTypeLabel", "operationDate", "entryAt", "exitAt",
  "vehicleMake", "plateNumber", "driverName",
  "senderCompany", "receiverCompany", "project", "documentNo",
  "order1cNo", "productName", "tareKg", "grossKg", "netKg", "unit",
  "quantity", "receivedBy", "registrarName", "note",
];
/** «Bilet» is not a type of the panel: nothing is suggested, the decision is left to the person. */
const EXPECTED_AUDIT_TYPE_MAPPING: Record<string, string> = {
  "Tərəzi qəbzi": "scale",
  Qayimə: "invoice",
  Bilet: "",
  Akt: "act",
};
const excelTime = (h: number, m: number) => new Date(Date.UTC(1899, 11, 30, h, m));
const AUDIT_ROWS: (string | number | Date | null)[][] = [
  [1, "Tərəzi qəbzi", new Date(Date.UTC(2026, 0, 1)), excelTime(18, 34), excelTime(22, 43), "Mercedes", "77 XB 601", "Məmmədli Vüsal",
    "Quba qartal", "Himalay", "Beton zavod", "67330", null, "Şeben 5/15", "13 660", 51220, 37560, "Kub", 1, null, "Quliyev Elvin", null],
  [2, "Qayimə", new Date(Date.UTC(2026, 0, 2)), "`12:59", "16;41", "Kamaz", "10 AB 123", "Əliyev Samir",
    "Kafel MMC", "Himalay", "Beton zavod", "Q-1", null, "Kafel", null, null, null, "Kv/m", new Date(Date.UTC(1900, 0, 2)), null, "Həsənov Rauf", "tel 055"],
  [3, "Bilet", new Date(Date.UTC(2026, 0, 3)), 0.5, 1218, "Man", "99 ZZ 999", "Quliyev Anar",
    "Blok zavod", "Himalay", "Beton zavod", null, null, "Blok", null, null, null, "Paddon", 2, null, "Quliyev Elvin", null],
  [4, "Akt", 46023, "14625", null, "Iveco", "90 AK 001", "Rzayev Tural",
    "Dəmir MMC", "Himalay", "Beton zavod", "A-7", null, "Armatur", null, null, null, "Ton", 4, null, "Həsənov Rauf", null],
];
const AUDIT_FIRST_DATA_ROW = 12;

async function buildAuditWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");
  ws.addRow(["Sea Breeze Construction"]);
  ws.addRow(["Audit Departamenti"]);
  ws.addRow([]);
  ws.addRow(["Tərəzi postu hesabatı"]);
  ws.addRow([]);
  ws.addRow(["Hazırlayan: Azər Əbilov"]);
  ws.addRow(["Vəzifə:  Audit mütəxəssisi"]);
  ws.addRow(["Tarix: 30.10.2026 "]);
  ws.addRow([]);
  ws.addRow([]);
  ws.addRow(AUDIT_HEADERS);
  for (const cells of AUDIT_ROWS) {
    const row = ws.addRow(cells);
    // the real file formats the time and "quantity" cells as dates/times —
    // except where someone typed a plain number over the format (X3)
    if (cells[0] !== 3) {
      row.getCell(4).numFmt = "h:mm";
      row.getCell(5).numFmt = "h:mm";
    }
    row.getCell(19).numFmt = "dd.mm.yyyy";
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("Audit arxivinin öz formatı (imports/)", () => {
  let sessionId = 0;

  test("the header is found under the letterhead; every column and every known label is suggested", async () => {
    const session = await imports.createSession(await buildAuditWorkbook(), AUDIT_FILE_NAME, users.admin);
    sessionId = session.id;
    const sheets = await imports.loadSheets(sessionId);
    assert.equal(sheets.length, 1);
    const sheet = sheets[0]!;
    assert.deepEqual(
      [sheet.name, sheet.kind, sheet.selected, sheet.headerRowNo, sheet.totalRows],
      ["Sheet1", "detail", true, AUDIT_FIRST_DATA_ROW - 1, AUDIT_ROWS.length],
    );
    assert.deepEqual(sheet.headers, AUDIT_HEADERS);
    assert.deepEqual(AUDIT_HEADERS.map((h) => sheet.mapping[h]), EXPECTED_AUDIT_MAPPING);
    assert.deepEqual(sheet.typeMapping, EXPECTED_AUDIT_TYPE_MAPPING);
    assert.deepEqual(sheet.sampleRows[0]!.slice(2, 5), ["01.01.2026", "18:34", "22:43"], "time-only date cells keep just the time");
    assert.deepEqual([sheet.sampleRows[1]![18], sheet.sampleRows[2]![3], sheet.sampleRows[3]![2]], ["3", "0.5", "46023"]);
  });

  test("messy times, spellings and labels are read or set aside, never silently wrong", async () => {
    const validated = await imports.validateSession(sessionId);
    assert.deepEqual(validated.preview, {
      rows: 4,
      records: 3,
      errors: 1,
      review: 0,
      duplicates: 0,
      totals: 0,
      notes: 0,
      periodTotals: 0,
      byType: { scale: 1, invoice: 1, act: 1 },
      reasons: [{ outcome: "error", code: "type_unknown", count: 1 }],
      warnings: [{ code: "entry_time_unreadable", count: 1 }],
    });
    await imports.startRun(sessionId, users.admin, false);
    await imports.whenIdle();
    assert.equal((await imports.loadSession(sessionId))!.status, "done");

    const errors = await imports.listRows({ sessionId, outcome: "error", page: 1, pageSize: 50 });
    assert.deepEqual(
      errors.items.map((r) => [r.rowNo, r.reasonCode, r.reason]),
      [[AUDIT_FIRST_DATA_ROW + 2, "type_unknown", "Əməliyyat növü təyin edilməyib: «Bilet»"]],
    );
    const made = await imports.listRows({ sessionId, outcome: "record", page: 1, pageSize: 50 });
    assert.deepEqual(
      made.items.map((r) => [r.rowNo, r.warnings]),
      [
        [AUDIT_FIRST_DATA_ROW, []],
        [AUDIT_FIRST_DATA_ROW + 1, []],
        [AUDIT_FIRST_DATA_ROW + 3, [{ code: "entry_time_unreadable", message: "Giriş vaxtı oxunmadı: «14625»" }]],
      ],
    );

    const rows = await db
      .select()
      .from(recordsTable)
      .where(eq(recordsTable.importSessionId, sessionId))
      .orderBy(asc(recordsTable.importRowNo));
    assert.deepEqual(
      rows.map((r) => r.importRowNo),
      [AUDIT_FIRST_DATA_ROW, AUDIT_FIRST_DATA_ROW + 1, AUDIT_FIRST_DATA_ROW + 3],
    );
    const [x1, x2, x4] = rows;
    assert.deepEqual(
      [x1!.operationType, x1!.weightSource, fmt(x1!.entryAt), fmt(x1!.exitAt), x1!.plateNumber, x1!.tareKg, x1!.grossKg, x1!.netKg, x1!.note],
      ["scale", "onec", "01.01.2026 18:34", "01.01.2026 22:43", "77XB601", 13660, 51220, 37560, "Qeydiyyatı aparan: Quliyev Elvin"],
    );
    const x1full = await records.serializeRecordById(x1!.id);
    assert.deepEqual(
      x1full!.lines.map((l) => [l.productName, l.quantity, l.unit, l.unitText]),
      [["Şeben 5/15", 1, "m3", "Kub"]],
    );
    const x2full = await records.serializeRecordById(x2!.id);
    assert.deepEqual(
      [x2!.operationType, fmt(x2!.entryAt), fmt(x2!.exitAt), x2!.note, x2full!.lines.map((l) => [l.quantity, l.unit, l.unitText])],
      ["invoice", "02.01.2026 12:59", "02.01.2026 16:41", "Qeydiyyatı aparan: Həsənov Rauf; tel 055", [[3, "m2", "Kv/m"]]],
    );
    assert.deepEqual(
      [x4!.operationType, x4!.entryAt, x4!.exitAt, fmt(x4!.operationDate)],
      ["act", null, null, "01.01.2026 00:00"],
      "a cell that is not a time gives no entry time",
    );
    assert.deepEqual([x1!.direction, x2!.direction, x4!.direction], [null, null, null], "no direction is made up for a source that has none");
  });
});

// ---------------------------------------------------------------- connection settings (last: weighing stops here)

describe("Bağlantı parametrləri dəyişəndə təsdiq geri alınır (scale-connection.ts)", () => {
  test("saving the settings as they are changes nothing", async () => {
    const { row, changed } = await connection.updateConnection({ baudRate: 9600, parity: "none" });
    assert.deepEqual(changed, []);
    assert.deepEqual([row.scaleConfirmedByName, row.scaleConfirmedKg], ["Admin İstifadəçi", 12340]);
  });

  test("a value the indicator does not have is refused", async () => {
    await expectHttpError(connection.updateConnection({ baudRate: 14400 }), 400, /dəstəklənmir/);
    await expectHttpError(connection.updateConnection({ dataBits: 9 }), 400, /dəstəklənmir/);
    await expectHttpError(connection.updateConnection({ deviceId: 100 }), 400, /dəstəklənmir/);
    assert.equal((await connection.getConnection()).confirmedByName, "Admin İstifadəçi");
  });

  test("a real change withdraws the confirmation and no weight is accepted until it is given again", async () => {
    const { row, changed } = await connection.updateConnection({ baudRate: 4800, dataBits: 7, parity: "even" });
    assert.deepEqual(changed, ["baudRate", "dataBits", "parity"]);
    assert.deepEqual(
      [row.scaleConfirmedAt, row.scaleConfirmedById, row.scaleConfirmedByName, row.scaleConfirmedKg],
      [null, null, null, null],
    );
    const c = await connection.getConnection();
    assert.deepEqual([c.baudRate, c.dataBits, c.stopBits, c.parity, c.requestMode], [4800, 7, 1, "even", "stream"]);

    const before = await countRecords();
    const fresh: RecordInput = { ...live("R1"), entryAt: baku("19.03.2026 08:00"), readings: [reading("Z", "gross", 24500, "19.03.2026 08:00")] };
    await expectHttpError(records.createRecord(fresh, users.op1c), 400, /hələ təsdiqlənməyib/);
    // R4 is still on site: a new reading on its way out is not accepted either
    await expectHttpError(
      records.registerExit(id.R4, { exitAt: baku("17.03.2026 09:00"), readings: [reading("Z", "tare", 12050, "17.03.2026 09:00")] }, users.op1c),
      400,
      /hələ təsdiqlənməyib/,
    );
    assert.equal(await countRecords(), before);
    assert.equal(records.isOnSite(await record(id.R4)), true);
    assert.equal((await getSettings()).receiptCounter, 8);

    // The name of whoever confirms is kept for every role, Super Admin included.
    const again = await connection.confirmConnection({ rawHex: stableGrossHex(500), weightKg: 500 }, users.super);
    assert.deepEqual([again.scaleConfirmedByName, again.scaleConfirmedKg], ["Super Admin", 500]);
    const created = await records.createRecord(fresh, users.op1c);
    assert.equal(created.receiptNo, receiptNo(9));
    assert.deepEqual([created.grossKg, created.tareKg, created.netKg], [24500, null, null]);
  });
});

/*
 * A trip is closed only with both weights, whichever way the exit time arrives.
 * Records made here (after everything above was counted), receipt numbers 10–12:
 *   W1  10-ZZ-901  written with its exit time: Brutto 24 500, Tara 9 500 → Netto 15 000
 *   W2  10-ZZ-902  Brutto 26 000 at entry; Tara 9 800 read on the way out → Netto 16 200
 *   W3  10-ZZ-903  Tara 11 000 at entry; stays on site
 */
describe("Səfər yalnız iki çəki ilə bağlanır", () => {
  const trip = (plate: string, entryAt: string, readings: ReadingInput[], exitAt?: string): RecordInput => ({
    ...live("R1"),
    plateNumber: plate,
    entryAt: baku(entryAt),
    exitAt: exitAt ? baku(exitAt) : null,
    readings,
  });
  const NEEDS_TARE = /^Çıxışı tamamlamaq üçün Tara tərəzidən oxunmalıdır$/;
  const NEEDS_GROSS = /^Çıxışı tamamlamaq üçün Brutto tərəzidən oxunmalıdır$/;
  let w2 = 0;
  let w3 = 0;

  test("a record written with its exit time needs both readings", async () => {
    const before = await countRecords();
    const readingsBefore = await countReadings();
    await expectHttpError(
      records.createRecord(trip("10-ZZ-901", "19.03.2026 09:00", [reading("W1", "gross", 24500, "19.03.2026 09:00")], "19.03.2026 09:40"), users.op1c),
      400,
      NEEDS_TARE,
    );
    await expectHttpError(
      records.createRecord(trip("10-ZZ-901", "19.03.2026 09:00", [reading("W1", "tare", 9500, "19.03.2026 09:40")], "19.03.2026 09:40"), users.admin),
      400,
      NEEDS_GROSS,
    );
    assert.equal(await countRecords(), before);
    assert.equal(await countReadings(), readingsBefore, "a refused record keeps no reading");
    assert.equal((await getSettings()).receiptCounter, 9, "and uses no receipt number");

    const w1 = await records.createRecord(
      trip(
        "10-ZZ-901",
        "19.03.2026 09:00",
        [reading("W1", "gross", 24500, "19.03.2026 09:00"), reading("W1", "tare", 9500, "19.03.2026 09:40")],
        "19.03.2026 09:40",
      ),
      users.op1c,
    );
    assert.equal(w1.receiptNo, receiptNo(10));
    assert.deepEqual([w1.grossKg, w1.tareKg, w1.netKg], [24500, 9500, 15000]);
    assert.equal(records.isOnSite(w1), false);
  });

  test("an edit or a correction cannot close a trip that lacks a weight", async () => {
    w2 = (await records.createRecord(trip("10-ZZ-902", "19.03.2026 10:00", [reading("W2", "gross", 26000, "19.03.2026 10:00")]), users.op1c)).id;
    w3 = (await records.createRecord(trip("10-ZZ-903", "19.03.2026 11:00", [reading("W3", "tare", 11000, "19.03.2026 11:00")]), users.op1c)).id;
    const exitAt = baku("19.03.2026 10:30");

    await expectHttpError(records.updateRecord(w2, { version: 1, exitAt }, users.admin), 400, NEEDS_TARE);
    await expectHttpError(records.updateRecord(w2, { version: 1, exitAt }, users.super), 400, NEEDS_TARE);
    await expectHttpError(records.updateRecord(w3, { version: 1, exitAt: baku("19.03.2026 11:30") }, users.admin), 400, NEEDS_GROSS);
    await expectHttpError(corrections.applyCorrection(w2, "exitAt", "19.03.2026 10:30", users.admin, "Çıxış yazılmayıb"), 400, NEEDS_TARE);
    await expectHttpError(corrections.applyCorrection(w3, "exitAt", "19.03.2026 11:30", users.admin, "Çıxış yazılmayıb"), 400, NEEDS_GROSS);
    // The operator is told so when asking, not only the reviewer when approving.
    const refusedAtRequest = (e: unknown) => (e as HttpError).status === 400 && NEEDS_TARE.test((e as HttpError).message);
    const open = await record(w2);
    assert.throws(() => corrections.checkCorrectionRequest(open, "exitAt", "19.03.2026 10:30"), refusedAtRequest);

    for (const recordId of [w2, w3]) {
      const r = await record(recordId);
      assert.deepEqual([r.version, r.exitAt, records.isOnSite(r)], [1, null, true], `№${recordId}: nothing was written`);
    }
    assert.equal((await records.loadHistory(w2)).length, 1, "no version was added");
  });

  test("the other fields of an open trip stay editable, and a closed trip's exit time can be moved", async () => {
    const open = await record(w2);
    // asking for another field, or for an empty exit time, is not refused
    corrections.checkCorrectionRequest(open, "note", "Sürücü gözləyir");
    corrections.checkCorrectionRequest(open, "exitAt", "  ");
    const noted = await records.updateRecord(w2, { version: 1, note: "Sürücü gözləyir" }, users.admin);
    assert.deepEqual([noted.updated.version, noted.updated.note, records.isOnSite(noted.updated)], [2, "Sürücü gözləyir", true]);

    const closed = await records.registerExit(
      w2,
      { exitAt: baku("19.03.2026 10:30"), readings: [reading("W2", "tare", 9800, "19.03.2026 10:30")] },
      users.op1c,
    );
    assert.equal(closed.version, 3);
    assert.deepEqual(await weights(w2), [26000, 9800, 16200]);

    corrections.checkCorrectionRequest(await record(w2), "exitAt", "19.03.2026 10:50");
    const moved = await records.updateRecord(w2, { version: 3, exitAt: baku("19.03.2026 10:45") }, users.admin);
    assert.deepEqual([moved.updated.version, fmt(moved.updated.exitAt)], [4, "19.03.2026 10:45"]);
    const corrected = await corrections.applyCorrection(w2, "exitAt", "19.03.2026 10:50", users.admin, "Vaxt səhv yazılıb");
    assert.deepEqual([corrected.updated.version, fmt(corrected.updated.exitAt)], [5, "19.03.2026 10:50"]);
    assert.deepEqual(await weights(w2), [26000, 9800, 16200], "moving the time leaves the weights alone");

    assert.equal(records.isOnSite(await record(w3)), true);
    assert.equal((await getSettings()).receiptCounter, 12);
  });
});
