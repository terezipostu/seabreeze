/**
 * The weighbridge reports, the daily digest and the wall screen against a
 * small set of records whose every figure below is worked out by hand.
 *
 * Made in the panel, 10–11.03.2026 (S — weighed by the first operator, D —
 * written from a document by the second):
 *
 *   S1  in   10.03 07:59 → 08:30   gross 30 000, tare 12 000   net 18 000   Qum Karxanası MMC / Ada / Qum
 *   S2  in   10.03 08:00 → 09:00   gross 28 000, tare 11 000   net 17 000   the same
 *   S3  out  10.03 19:59 → 20:00   tare 10 000, gross 26 500   net 16 500   SeaBreeze Anbar / Aypara / Çınqıl
 *   S4  in   10.03 20:00 → 11.03 00:10   31 000 − 13 000       net 18 000   Qum Karxanası MMC / Ada / Qum
 *   S5  in   11.03 00:00 → 07:59   27 000 − 11 500             net 15 500   the same
 *   S6  in   11.03 08:00, still on site, gross 29 000          no net       the same
 *   S7  in   10.03 12:00 → 12:30   30 000 − 12 000, CANCELLED               Beton Zavodu ASC / Ada / Sement
 *   D1  invoice QM-500   10.03 09:30   Armatur 2,5 ton (2 500 kq) + Mismar 20 kisə (100 kq)   Metal Təchizat MMC / Ada
 *   D2  invoice QM-501   10.03 21:00   Kabel 300 m + Armatur 1 ton, 1 400 kq on the document  Elektrik Mağazası / Aypara
 *   D3  customs GB-77    11.03 10:30   Keramik plitə 1 200 m², 18 000 kq                      Türkiyə Tədarükçü / Ada
 *   D4  act AKT-9, out, exit only 10.03 11:00   Boya 40 l                                     SeaBreeze Anbar / no project
 *   D5  machinery        10.03 13:30   Ekskavator                                             İcarə Texnika MMC / no project
 *
 * Taken from the earlier Excel bookkeeping (H1…H11, see HISTORICAL below):
 * four weighed rows and seven invoices between 15.01 and 10.03, one of them
 * (H10) cancelled afterwards, one outside the period (H8), one without a
 * time (H2), one with most of its fields empty (H3), one whose Netto is not
 * Brutto − Tara (H4).
 *
 * The hauling figures come from the shared source fixture (9–11.03.2026).
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { Role, User } from "@workspace/db";
import { stableGrossHex } from "@workspace/scale/testing";
import { baku, reading } from "../../test/records-fixture";
import { captureXlsx, rowCells } from "../../test/xlsx";
import { SOURCE_TEST_ADDRESS, SOURCE_TEST_KEY, createSourceFixture } from "../../test/hauling-fixture";
import { logSink, startSourceStub, type SourceStub } from "../../test/hauling-source";
import type { RecordInput } from "../records";
import type { ScaleReport, ScaleReportParams } from "./scale";

// `@workspace/db` opens its pool from DATABASE_URL the moment it is imported,
// so the test database has to be ready before any module of the server is loaded.
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "reports" });
process.env["DASINMA_API_KEY"] = SOURCE_TEST_KEY;
process.env["DASINMA_API_BASE_URL"] = SOURCE_TEST_ADDRESS;
process.env["LOG_LEVEL"] ??= "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");

const { db, pool, usersTable, recordsTable, recordLinesTable, companiesTable, projectsTable, productsTable, activityLogTable, haulingOperationsTable } = await import("@workspace/db");
const { count, desc, eq } = await import("drizzle-orm");
const { default: app } = await import("../../app");
const records = await import("../records");
const connection = await import("../scale-connection");
const imports = await import("../imports");
const meta = await import("../meta");
const sync = await import("../hauling/sync");
const { normalizePlate } = await import("../text");
const { getSettings } = await import("../settings");
const { scaleReport, scaleReportExport } = await import("./scale");
const { dailyDigest, tvBoard } = await import("./daily");
const { streamScaleReportXlsx, REPORT_HEADER_ROWS } = await import("./excel");

// ---------------------------------------------------------------- people and the server

type Key = "op" | "opx" | "admin" | "boss" | "director";
const PEOPLE: { key: Key; username: string; role: Role; fullName: string }[] = [
  { key: "op", username: "t_op", role: "op_1c", fullName: "Elçin Operator" },
  { key: "opx", username: "t_opx", role: "op_excel", fullName: "Aygün Operator" },
  { key: "admin", username: "t_admin", role: "admin", fullName: "Admin İstifadəçi" },
  { key: "director", username: "t_director", role: "top_manager", fullName: "Üst Rəhbər" },
  { key: "boss", username: "t_boss", role: "manager", fullName: "Rəhbər Şəxs" },
];

/** One throw-away password for every fixture account, generated per run. */
const PASSWORD = randomBytes(12).toString("hex");

const users = {} as Record<Key, User>;
const cookie = {} as Record<Key, string>;
let server: Server;
let base = "";
let source: SourceStub;

type Reply = { status: number; headers: Headers; json: any; bytes: Buffer };

async function call(path: string, as?: Key): Promise<Reply> {
  const res = await fetch(`${base}${path}`, { headers: as ? { cookie: cookie[as] } : {} });
  const bytes = Buffer.from(await res.arrayBuffer());
  let json: any = null;
  if ((res.headers.get("content-type") ?? "").includes("application/json")) json = JSON.parse(bytes.toString("utf8"));
  return { status: res.status, headers: res.headers, json, bytes };
}

async function login(key: Key): Promise<void> {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: users[key].username, password: PASSWORD }),
  });
  assert.equal(res.status, 200, `login ${key}`);
  const sid = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0]!)
    .find((c) => c.startsWith("sb_session="));
  assert.ok(sid, "session cookie");
  cookie[key] = sid;
}

before(async () => {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const rows = await db
    .insert(usersTable)
    .values(PEOPLE.map((u) => ({ username: u.username, fullName: u.fullName, role: u.role, passwordHash })))
    .returning();
  PEOPLE.forEach((u, i) => {
    users[u.key] = rows[i]!;
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const u of PEOPLE) await login(u.key);
  source = await startSourceStub(createSourceFixture(), SOURCE_TEST_KEY);
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await source.close();
  await pool.end();
});

// ---------------------------------------------------------------- the records

const OWN = "SeaBreeze Construction";
const QUARRY = "Qum Karxanası MMC";
const ADA = "Ada layihəsi";
const AYPARA = "Aypara layihəsi";

/** Record ids and the plates as they are stored, by the keys of the header comment. */
const id: Record<string, number> = {};
const plate: Record<string, string> = {};

function weighed(key: string, plateNumber: string, entry: string, first: ["gross" | "tare", number], more: Partial<RecordInput> = {}): RecordInput {
  return {
    operationType: "scale",
    direction: "in",
    entryAt: baku(entry),
    plateNumber,
    vehicleMake: "KamAZ",
    driverName: "Rəşad Əliyev",
    senderCompanyName: QUARRY,
    projectName: ADA,
    readings: [reading(key, first[0], first[1], entry)],
    lines: [{ productName: "Qum" }],
    ...more,
  };
}

type Weighed = { key: string; input: RecordInput; exit?: { at: string; reading?: ["gross" | "tare", number] } };

const SCALE: Weighed[] = [
  { key: "S1", input: weighed("S1", "10-AA-101", "10.03.2026 07:59", ["gross", 30000]), exit: { at: "10.03.2026 08:30", reading: ["tare", 12000] } },
  { key: "S2", input: weighed("S2", "10-AA-102", "10.03.2026 08:00", ["gross", 28000]), exit: { at: "10.03.2026 09:00", reading: ["tare", 11000] } },
  {
    key: "S3",
    input: weighed("S3", "10-AA-103", "10.03.2026 19:59", ["tare", 10000], {
      direction: "out",
      senderCompanyName: "SeaBreeze Anbar",
      projectName: AYPARA,
      lines: [{ productName: "Çınqıl" }],
    }),
    exit: { at: "10.03.2026 20:00", reading: ["gross", 26500] },
  },
  { key: "S4", input: weighed("S4", "10-AA-104", "10.03.2026 20:00", ["gross", 31000]), exit: { at: "11.03.2026 00:10", reading: ["tare", 13000] } },
  { key: "S5", input: weighed("S5", "10-AA-105", "11.03.2026 00:00", ["gross", 27000]), exit: { at: "11.03.2026 07:59", reading: ["tare", 11500] } },
  { key: "S6", input: weighed("S6", "10-AA-106", "11.03.2026 08:00", ["gross", 29000]) },
  {
    key: "S7",
    input: {
      ...weighed("S7", "10-AA-107", "10.03.2026 12:00", ["gross", 30000], { senderCompanyName: "Beton Zavodu ASC", lines: [{ productName: "Sement" }] }),
      readings: [reading("S7", "gross", 30000, "10.03.2026 12:00"), reading("S7", "tare", 12000, "10.03.2026 12:01")],
    },
    exit: { at: "10.03.2026 12:30" },
  },
];

const DOCUMENTS: { key: string; input: RecordInput }[] = [
  {
    key: "D1",
    input: {
      operationType: "invoice",
      direction: "in",
      entryAt: baku("10.03.2026 09:30"),
      plateNumber: "20-BB-201",
      vehicleMake: "Ford Transit",
      driverName: "Səbuhi Rzayev",
      senderCompanyName: "Metal Təchizat MMC",
      receiverCompanyName: OWN,
      projectName: ADA,
      documentNo: "QM-500",
      lines: [
        { productName: "Armatur", quantity: 2.5, unit: "ton", documentWeightKg: 2500 },
        { productName: "Mismar", quantity: 20, unit: "sack", documentWeightKg: 100 },
      ],
    },
  },
  {
    key: "D2",
    input: {
      operationType: "invoice",
      direction: "in",
      entryAt: baku("10.03.2026 21:00"),
      plateNumber: "20-BB-202",
      vehicleMake: "Iveco",
      driverName: "Nicat Babayev",
      senderCompanyName: "Elektrik Mağazası",
      receiverCompanyName: OWN,
      projectName: AYPARA,
      documentNo: "QM-501",
      documentWeightKg: 1400,
      lines: [
        { productName: "Kabel", quantity: 300, unit: "m" },
        { productName: "Armatur", quantity: 1, unit: "ton" },
      ],
    },
  },
  {
    key: "D3",
    input: {
      operationType: "customs",
      direction: "in",
      entryAt: baku("11.03.2026 10:30"),
      plateNumber: "20-BB-203",
      vehicleMake: "DAF",
      driverName: "Ramil Cəfərov",
      senderCompanyName: "Türkiyə Tədarükçü",
      receiverCompanyName: OWN,
      projectName: ADA,
      documentNo: "GB-77",
      documentWeightKg: 18000,
      lines: [{ productName: "Keramik plitə", quantity: 1200, unit: "m2" }],
    },
  },
  {
    key: "D4",
    input: {
      operationType: "act",
      direction: "out",
      exitAt: baku("10.03.2026 11:00"),
      plateNumber: "20-BB-204",
      vehicleMake: "Gazel",
      senderCompanyName: "SeaBreeze Anbar",
      documentNo: "AKT-9",
      lines: [{ productName: "Boya", quantity: 40, unit: "l" }],
    },
  },
  {
    key: "D5",
    input: {
      operationType: "machinery",
      direction: "in",
      entryAt: baku("10.03.2026 13:30"),
      plateNumber: "20-BB-205",
      vehicleMake: "JCB 3CX",
      driverName: "Fərid Həsənov",
      senderCompanyName: "İcarə Texnika MMC",
      lines: [{ productName: "Ekskavator" }],
    },
  },
];

type Historical = {
  key: string;
  day: string;
  in?: string;
  out?: string;
  type: "Tərəzi çəkisi" | "Qaimə";
  plate: string;
  driver?: string;
  sender?: string;
  receiver?: string;
  project?: string;
  doc?: string;
  product: string;
  qty: number;
  unit?: string;
  tare?: number;
  gross?: number;
  net?: number;
  docW?: number;
};

const OLD_DRIVER = "Tarixi Sürücü";

const HISTORICAL: Historical[] = [
  { key: "H1", day: "10.03.2026", in: "14:00", out: "14:40", type: "Tərəzi çəkisi", plate: "90-HH-301", driver: OLD_DRIVER, sender: QUARRY, project: ADA, product: "Qum", qty: 18, unit: "ton", tare: 12000, gross: 30000, net: 18000 },
  // a day and no time: it belongs to no shift
  { key: "H2", day: "10.03.2026", type: "Qaimə", plate: "90-HH-302", driver: OLD_DRIVER, sender: "Metal Təchizat MMC", receiver: OWN, project: ADA, doc: "QM-500", product: "Armatur", qty: 0.75, unit: "ton", docW: 750 },
  // 06:30 is still the night shift of 09.03; nobody and nothing is named
  { key: "H3", day: "10.03.2026", in: "06:30", type: "Qaimə", plate: "90-HH-303", product: "Kabel", qty: 100, unit: "metr", docW: 200 },
  // Brutto − Tara is 16 000, the sheet says 15 000
  { key: "H4", day: "03.03.2026", in: "10:00", out: "10:45", type: "Tərəzi çəkisi", plate: "90-HH-304", driver: OLD_DRIVER, sender: QUARRY, project: ADA, product: "Qum", qty: 15, unit: "ton", tare: 11000, gross: 27000, net: 15000 },
  // one number in two spellings, one sender; a unit the panel does not know and no unit at all
  { key: "H5", day: "02.03.2026", in: "09:00", type: "Qaimə", plate: "90-HH-305", driver: OLD_DRIVER, sender: "Boya Mərkəzi", receiver: OWN, project: ADA, doc: "QM-0001", product: "Boya", qty: 20, unit: "vedrə", docW: 300 },
  { key: "H6", day: "02.03.2026", in: "15:00", type: "Qaimə", plate: "90-HH-306", driver: OLD_DRIVER, sender: "Boya Mərkəzi", receiver: OWN, project: ADA, doc: "qm-0001", product: "Boya", qty: 30, docW: 450 },
  { key: "H7", day: "28.02.2026", in: "09:00", type: "Tərəzi çəkisi", plate: "90-HH-307", driver: OLD_DRIVER, sender: QUARRY, project: ADA, product: "Qum", qty: 14.8, unit: "ton", net: 14800 },
  // outside the period: only the «all periods» count of QM-501 sees it
  { key: "H8", day: "15.01.2026", in: "10:00", type: "Qaimə", plate: "90-HH-308", driver: OLD_DRIVER, sender: "Elektrik Mağazası", receiver: OWN, project: AYPARA, doc: "QM-501", product: "Kabel", qty: 250, unit: "metr", docW: 500 },
  { key: "H9", day: "05.03.2026", in: "11:00", type: "Qaimə", plate: "90-HH-309", driver: OLD_DRIVER, sender: "Kabel Dünyası MMC", receiver: OWN, project: AYPARA, doc: "QM-501", product: "Kabel", qty: 300, unit: "metr", docW: 600 },
  // cancelled after the import
  { key: "H10", day: "04.03.2026", in: "12:00", type: "Qaimə", plate: "90-HH-310", driver: OLD_DRIVER, sender: "Metal Təchizat MMC", receiver: OWN, project: ADA, doc: "QM-500", product: "Armatur", qty: 0.9, unit: "ton", docW: 900 },
  // the same company as S7's in capitals: a row of its own; no Netto on the sheet — 24 000 − 10 000
  { key: "H11", day: "06.03.2026", in: "09:15", type: "Tərəzi çəkisi", plate: "90-HH-311", driver: OLD_DRIVER, sender: "BETON ZAVODU ASC", project: ADA, product: "Sement", qty: 14, unit: "ton", tare: 10000, gross: 24000 },
];

/** A sheet row in the column order of the records export. */
const sheetRow = (h: Historical): (string | number)[] => [
  h.day,
  h.in ?? "",
  h.out ?? "",
  h.type,
  "Giriş",
  h.plate,
  "KamAZ",
  h.driver ?? "",
  h.sender ?? "",
  h.receiver ?? "",
  h.project ?? "",
  h.doc ?? "",
  "",
  h.product,
  h.qty,
  h.unit ?? "",
  h.tare ?? "",
  h.gross ?? "",
  h.net ?? "",
  h.docW ?? "",
  "",
  "",
];

async function historicalWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Arxiv");
  ws.addRow(["Əvvəlki uçot — 2026"]);
  ws.addRow(meta.EXPORT_COLUMNS);
  for (const h of HISTORICAL) ws.addRow(sheetRow(h).map((c) => (c === "" ? null : c)));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------------------------------------------------------------- asking

const FROM = "2026-02-28";
const TO = "2026-03-11";
const PERIOD = { dateFrom: FROM, dateTo: TO };
/** Stands for "now" where a function wants one; every report here is asked with its dates. */
const NOW = baku("12.03.2026 09:00");

type Ask = Omit<ScaleReportParams, "dateFrom" | "dateTo">;

const report = (params: Ask, page = 1, pageSize = 50): Promise<ScaleReport> => scaleReport({ ...PERIOD, ...params }, users.admin, NOW, page, pageSize);

/** The cells of every row under the given column keys, in the order of the report. */
const table = (r: Pick<ScaleReport, "rows">, keys: readonly string[]): unknown[][] => r.rows.map((row) => keys.map((k) => plain(row.cells[k] ?? null)));
const pick = (values: Record<string, unknown>, keys: readonly string[]): unknown[] => keys.map((k) => values[k] ?? null);

/** Thousands are written with a space; whichever space it is, the text is compared with a plain one. */
function plain(value: unknown): unknown {
  return typeof value === "string" ? value.replace(/[\u00a0\u202f]/g, " ") : value;
}

const PERIOD_KEYS = ["bucket", "records", "entries", "exits", "scaleKg", "documentKg", "historicalKg", "cancelled"] as const;
const GROUP_KEYS = ["name", "records", "scaleKg", "documentKg", "historicalKg", "cancelled"] as const;
const MATERIAL_KEYS = ["name", "unit", "records", "quantity", "scaleKg", "documentKg", "historicalKg", "cancelled"] as const;
const DUPLICATE_KEYS = ["number", "inPeriod", "overall", "senders", "firstDay", "lastDay"] as const;
const DISCREPANCY_KEYS = ["issue", "date", "type", "plate", "company", "detail"] as const;

const query = (params: Record<string, string | number | undefined>): string => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, String(v));
  return q.toString();
};

/** How many records the list shows under a row's link. */
async function listTotal(filter: Record<string, string>): Promise<number> {
  const q = query({ ...filter, pageSize: 1 });
  const res = await call(`/api/records?${q}`, "admin");
  assert.equal(res.status, 200, `records list ${q}`);
  return res.json.total as number;
}

/** Every row opens exactly the records it counts; its cancelled figure — exactly the cancelled ones. */
async function rowsOpenTheirRecords(r: ScaleReport, countKey = "records"): Promise<void> {
  for (const row of r.rows) {
    const label = `${r.kind} ${JSON.stringify(row.cells)}`;
    assert.ok(row.filter, label);
    assert.equal(await listTotal(row.filter), row.cells[countKey], `list under ${label}`);
    const cancelled = Number(row.cells["cancelled"] ?? 0);
    if (cancelled > 0) {
      assert.ok(row.cancelledFilter, label);
      assert.equal(await listTotal(row.cancelledFilter), cancelled, `cancelled under ${label}`);
    } else assert.equal(row.cancelledFilter, null, label);
  }
}

const catalogId = async (table: typeof companiesTable | typeof projectsTable | typeof productsTable, name: string): Promise<number> => {
  const [row] = await db.select({ id: table.id }).from(table).where(eq(table.name, name));
  assert.ok(row, `kataloqda «${name}» yoxdur`);
  return row.id;
};

// ---------------------------------------------------------------- the fixture

describe("the records the reports are asked about", () => {
  test("the panel records are made, weighed out and one of them cancelled", async () => {
    await connection.confirmConnection({ rawHex: stableGrossHex(12340), weightKg: 12340 }, users.admin);

    for (const s of SCALE) {
      const created = await records.createRecord(s.input, users.op);
      id[s.key] = created.id;
      plate[s.key] = created.plateNumber;
      if (!s.exit) continue;
      const taken = s.exit.reading ? [reading(s.key, s.exit.reading[0], s.exit.reading[1], s.exit.at)] : undefined;
      await records.registerExit(created.id, { exitAt: baku(s.exit.at), readings: taken }, users.op);
    }
    await records.cancelRecord(id["S7"]!, "Səhv qeyd", users.admin);

    for (const d of DOCUMENTS) {
      const created = await records.createRecord(d.input, users.opx);
      id[d.key] = created.id;
      plate[d.key] = created.plateNumber;
    }

    const net = async (key: string) => (await records.getRecordRow(id[key]!))!.netKg;
    assert.deepEqual([await net("S1"), await net("S2"), await net("S3"), await net("S4"), await net("S5"), await net("S6")], [18000, 17000, 16500, 18000, 15500, null]);
    const d1 = await records.serializeRecordById(id["D1"]!);
    assert.equal(d1!.documentWeightKg, 2600, "the weights of the lines make the weight of the document");
    const [live] = await db.select({ n: count() }).from(recordsTable);
    assert.equal(Number(live!.n), 12);
  });

  test("the earlier Excel bookkeeping is taken in: eleven rows, eleven records", async () => {
    assert.equal(meta.EXPORT_COLUMNS.length, 22);
    let session = await imports.createSession(await historicalWorkbook(), "evvelki-ucot-2026.xlsx", users.admin);
    session = await imports.validateSession(session.id);
    await imports.startRun(session.id, users.admin, false);
    await imports.whenIdle();
    session = (await imports.loadSession(session.id))!;
    assert.deepEqual([session.status, session.progress, session.error], ["done", 100, null]);
    assert.deepEqual(await imports.sessionCounts(session.id), { rows: 11, pending: 0, records: 11, errors: 0, review: 0, duplicates: 0, totals: 0, notes: 0 });

    const stored = await db.select({ id: recordsTable.id, plateNumber: recordsTable.plateNumber }).from(recordsTable).where(eq(recordsTable.origin, "historical_excel"));
    assert.equal(stored.length, 11);
    for (const h of HISTORICAL) {
      const row = stored.find((r) => normalizePlate(r.plateNumber) === normalizePlate(h.plate));
      assert.ok(row, h.key);
      id[h.key] = row.id;
      plate[h.key] = row.plateNumber;
    }
    await records.cancelRecord(id["H10"]!, "Təkrar yazılmış sətir", users.admin);
  });

  test("the hauling source is read", async () => {
    const run = await sync.runSync("interval", { transport: source.transport, log: logSink().log });
    assert.ok(run, "the reading ran");
    const [operations] = await db.select({ n: count() }).from(haulingOperationsTable);
    assert.ok(Number(operations!.n) > 0, "operations arrived");
  });
});

// ---------------------------------------------------------------- the seven reports

describe("weighbridge reports", () => {
  test("the period by day: a record is on the day it is placed by, an exit on the day of the exit", async () => {
    const r = await report({ kind: "period" });
    assert.deepEqual([r.title, r.dateFrom, r.dateTo, r.groupBy, r.total], ["Dövr üzrə icmal", FROM, TO, "day", 8]);
    assert.deepEqual(
      r.columns.map((c) => [c.key, c.label, c.type]),
      [
        ["bucket", "Gün", "date"],
        ["records", "Qeyd", "int"],
        ["entries", "Giriş", "int"],
        ["exits", "Çıxış", "int"],
        ["scaleKg", "Tərəzi çəkisi (kq)", "kg"],
        ["documentKg", "Sənəd üzrə çəki (kq)", "kg"],
        ["historicalKg", "Tarixi Excel çəkisi (kq)", "kg"],
        ["cancelled", "Ləğv edilib", "int"],
      ],
    );
    assert.deepEqual(table(r, PERIOD_KEYS), [
      ["2026-02-28", 1, 1, 0, 0, 0, 14800, 0], // H7
      ["2026-03-02", 2, 2, 0, 0, 0, 750, 0], // H5 300 + H6 450
      ["2026-03-03", 1, 1, 1, 0, 0, 15000, 0], // H4: the Netto of the sheet, not Brutto − Tara
      ["2026-03-04", 0, 0, 0, 0, 0, 0, 1], // only the cancelled H10
      ["2026-03-05", 1, 1, 0, 0, 0, 600, 0], // H9
      ["2026-03-06", 1, 1, 0, 0, 0, 14000, 0], // H11: 24 000 − 10 000
      // S1–S4, D1, D2, D4, D5, H1–H3; D4 and H2 have no entry; out: S1, S2, S3, D4, H1; S7 cancelled
      ["2026-03-10", 11, 9, 5, 69500, 4000, 18950, 1],
      // S5, S6, D3; out: S4 (entered the day before) and S5
      ["2026-03-11", 3, 3, 2, 15500, 18000, 0, 0],
    ]);
    assert.deepEqual(pick(r.totals, PERIOD_KEYS.slice(1)), [20, 18, 8, 85000, 22000, 64100, 2]);
    await rowsOpenTheirRecords(r);
  });

  test("the period by week and by month: the first and the last row are cut at the period", async () => {
    const weeks = await report({ kind: "period", groupBy: "week" });
    assert.deepEqual(table(weeks, PERIOD_KEYS), [
      ["28.02.2026 – 01.03.2026", 1, 1, 0, 0, 0, 14800, 0],
      ["02.03.2026 – 08.03.2026", 5, 5, 1, 0, 0, 30350, 1],
      ["09.03.2026 – 11.03.2026", 14, 12, 7, 85000, 22000, 18950, 1],
    ]);
    assert.deepEqual(pick(weeks.totals, PERIOD_KEYS.slice(1)), [20, 18, 8, 85000, 22000, 64100, 2]);
    assert.equal(weeks.columns[0]!.label, "Həftə");
    await rowsOpenTheirRecords(weeks);

    const months = await report({ kind: "period", groupBy: "month" });
    assert.deepEqual(table(months, PERIOD_KEYS), [
      ["Fevral 2026 (28.02 – 28.02)", 1, 1, 0, 0, 0, 14800, 0],
      ["Mart 2026 (01.03 – 11.03)", 19, 17, 8, 85000, 22000, 49300, 2],
    ]);
    assert.deepEqual(pick(months.totals, PERIOD_KEYS.slice(1)), [20, 18, 8, 85000, 22000, 64100, 2]);
    await rowsOpenTheirRecords(months);
  });

  test("by company: a name as it is written, the three weights apart, the cancelled apart", async () => {
    const r = await report({ kind: "company" });
    assert.deepEqual(
      r.columns.map((c) => c.label),
      ["Göndərən şirkət", "Qeyd", "Tərəzi çəkisi (kq)", "Sənəd üzrə çəki (kq)", "Tarixi Excel çəkisi (kq)", "Ləğv edilib"],
    );
    assert.deepEqual(table(r, GROUP_KEYS), [
      [QUARRY, 8, 68500, 0, 47800, 0], // S1, S2, S4, S5, S6 + H1, H4, H7
      ["Metal Təchizat MMC", 2, 0, 2600, 750, 1], // D1, H2; H10 cancelled
      ["Boya Mərkəzi", 2, 0, 0, 750, 0], // H5, H6
      ["SeaBreeze Anbar", 2, 16500, 0, 0, 0], // S3, D4
      ["BETON ZAVODU ASC", 1, 0, 0, 14000, 0], // H11 — not merged with the spelling below
      ["Elektrik Mağazası", 1, 0, 1400, 0, 0], // D2; H8 is outside the period
      ["İcarə Texnika MMC", 1, 0, 0, 0, 0], // D5
      ["Kabel Dünyası MMC", 1, 0, 0, 600, 0], // H9
      ["Türkiyə Tədarükçü", 1, 0, 18000, 0, 0], // D3
      ["Beton Zavodu ASC", 0, 0, 0, 0, 1], // only the cancelled S7
      ["Göstərilməyib", 1, 0, 0, 200, 0], // H3
    ]);
    assert.deepEqual(pick(r.totals, GROUP_KEYS.slice(1)), [20, 85000, 22000, 64100, 2]);
    assert.equal(r.total, 11);
    await rowsOpenTheirRecords(r);
  });

  test("by project", async () => {
    const r = await report({ kind: "project" });
    assert.equal(r.columns[0]!.label, "Layihə");
    assert.deepEqual(table(r, GROUP_KEYS), [
      [ADA, 14, 68500, 20600, 63300, 2], // cancelled: S7, H10
      [AYPARA, 3, 16500, 1400, 600, 0], // S3, D2, H9
      ["Göstərilməyib", 3, 0, 0, 200, 0], // D4, D5, H3
    ]);
    assert.deepEqual(pick(r.totals, GROUP_KEYS.slice(1)), [20, 85000, 22000, 64100, 2]);
    await rowsOpenTheirRecords(r);
  });

  test("by operator: the rows of the earlier bookkeeping are nobody's", async () => {
    const r = await report({ kind: "operator" });
    assert.deepEqual(table(r, GROUP_KEYS), [
      ["Elçin Operator", 6, 85000, 0, 0, 1],
      ["Aygün Operator", 5, 0, 22000, 0, 0],
      ["Tarixi Excel idxalı", 9, 0, 0, 64100, 1],
    ]);
    assert.deepEqual(pick(r.totals, GROUP_KEYS.slice(1)), [20, 85000, 22000, 64100, 2]);
    assert.deepEqual(r.rows[0]!.filter, { ...PERIOD, origin: "panel", createdById: String(users.op.id), excludeCancelled: "true" });
    assert.deepEqual(r.rows[2]!.filter, { ...PERIOD, origin: "historical_excel", excludeCancelled: "true" });
    await rowsOpenTheirRecords(r);
  });

  test("by material: a quantity only within its unit, a weight only where it belongs to one line", async () => {
    const r = await report({ kind: "material" });
    assert.deepEqual(
      r.columns.map((c) => c.label),
      ["Material", "Vahid", "Qeyd", "Miqdar", "Tərəzi çəkisi (kq)", "Sənəd üzrə çəki (kq)", "Tarixi Excel çəkisi (kq)", "Ləğv edilib"],
    );
    assert.deepEqual(table(r, MATERIAL_KEYS), [
      ["Qum", "kq", 5, null, 68500, 0, 0, 0], // S1, S2, S4, S5, S6
      ["Armatur", "ton", 3, 4.25, 0, 2500, 750, 1], // D1 2,5 + D2 1 + H2 0,75; D2's weight is not split
      ["Kabel", "metr", 3, 700, 0, 0, 800, 0], // D2 300 + H3 100 + H9 300
      ["Qum", "ton", 3, 47.8, 0, 0, 47800, 0], // H1 18 + H4 15 + H7 14,8
      ["Boya", null, 1, 30, 0, 0, 450, 0], // H6
      ["Boya", "litr", 1, 40, 0, 0, 0, 0], // D4
      ["Boya", "vedrə", 1, 20, 0, 0, 300, 0], // H5 — the unit as the sheet writes it
      ["Çınqıl", "kq", 1, null, 16500, 0, 0, 0], // S3
      ["Ekskavator", "ədəd", 1, 1, 0, 0, 0, 0], // D5
      ["Keramik plitə", "m²", 1, 1200, 0, 18000, 0, 0], // D3
      ["Mismar", "kisə", 1, 20, 0, 100, 0, 0], // D1
      ["Sement", "ton", 1, 14, 0, 0, 14000, 0], // H11
      ["Sement", "kq", 0, null, 0, 0, 0, 1], // the cancelled S7
    ]);
    // every record once; D2's 1 400 kq belongs to no single line
    assert.deepEqual(pick(r.totals, ["records", "scaleKg", "documentKg", "historicalKg", "cancelled"]), [20, 85000, 20600, 64100, 2]);
    assert.deepEqual(r.unitTotals, [
      { unit: "ədəd", quantity: 1 },
      { unit: "kisə", quantity: 20 },
      { unit: "litr", quantity: 40 },
      { unit: "m²", quantity: 1200 },
      { unit: "metr", quantity: 700 },
      { unit: "ton", quantity: 66.05 }, // 4,25 + 47,8 + 14
      { unit: "vedrə", quantity: 20 },
      { unit: "vahid göstərilməyib", quantity: 30 },
    ]);
    const notes = r.notes.map((n) => plain(n) as string);
    assert.ok(
      notes.some((n) => n.endsWith("Buna görə sənəd üzrə çəkidən 1 400 kq heç bir sətrə yazılmayıb.")),
      notes.join("\n"),
    );
    assert.ok(notes.includes("Bir qeyddə bir neçə mal olduqda qeyd hər malın sətrində sayılır; «Cəmi» sətrində hər qeyd bir dəfə sayılıb."));
    assert.ok(notes.includes("Miqdar yalnız eyni ölçü vahidi daxilində cəmlənir; vahidlər üzrə cəm cədvəlin altındadır."));
    assert.deepEqual(r.rows[4]!.filter, { ...PERIOD, productName: "Boya", lineUnit: "none", excludeCancelled: "true" });
    assert.deepEqual(r.rows[6]!.filter, { ...PERIOD, productName: "Boya", lineUnit: "text:vedrə", excludeCancelled: "true" });
    await rowsOpenTheirRecords(r);
  });

  test("by material, one product: only its lines, and the weight of the other lines stays out", async () => {
    const productId = await catalogId(productsTable, "Armatur");
    const r = await report({ kind: "material", productId });
    assert.deepEqual(table(r, MATERIAL_KEYS), [["Armatur", "ton", 3, 4.25, 0, 2500, 750, 1]]);
    assert.deepEqual(r.unitTotals, [{ unit: "ton", quantity: 4.25 }]);
    for (const kind of ["period", "company", "project", "operator"] as const) {
      const { totals } = await report({ kind, productId });
      assert.deepEqual([totals.documentKg, totals.historicalKg, totals.scaleKg], [2500, 750, 0], kind);
    }
    // D1 2 600 + D2 1 400 on the documents, 2 500 of it on the Armatur line of D1
    assert.ok(
      r.notes.some((n) => (plain(n) as string).includes("1 500 kq")),
      r.notes.join("\n"),
    );
  });

  test("two selected lines on one mixed invoice count its unallocated weight only once", async () => {
    const productId = await catalogId(productsTable, "Armatur");
    const [extra] = await db.insert(recordLinesTable).values({
      recordId: id["D2"]!, productId, productName: "Armatur", quantity: 1, unit: "ton", sortOrder: 3,
    }).returning({ id: recordLinesTable.id });
    try {
      const r = await report({ kind: "material", productId });
      assert.deepEqual(table(r, MATERIAL_KEYS), [["Armatur", "ton", 3, 5.25, 0, 2500, 750, 1]]);
      assert.ok(r.notes.some(n => (plain(n) as string).includes("1 500 kq")));
    } finally {
      await db.delete(recordLinesTable).where(eq(recordLinesTable.id, extra!.id));
    }
  });

  test("duplicate invoice numbers: letter case is ignored, cancelled records are not counted", async () => {
    const r = await report({ kind: "duplicate_invoices" });
    assert.deepEqual(
      r.columns.map((c) => c.label),
      ["Qaimə №", "Dövrdə", "Bütün dövrlərdə", "Fərqli göndərən", "İlk tarix", "Son tarix"],
    );
    // PostgreSQL orders the original spellings using the database collation.
    // Windows and Linux test databases can order upper/lower case differently.
    // Keep exact spelling membership, row order and all figures under test.
    const actual = table(r, DUPLICATE_KEYS).map(([number, ...rest]) => [
      typeof number === "string" ? number.split(" / ").sort().join(" / ") : number,
      ...rest,
    ]);
    assert.deepEqual(actual, [
      ["QM-501", 2, 3, 2, "2026-01-15", "2026-03-10"], // D2, H9 and — before the period — H8; two senders
      ["QM-0001 / qm-0001", 2, 2, 1, "2026-03-02", "2026-03-02"], // H5, H6
      ["QM-500", 2, 2, 1, "2026-03-10", "2026-03-10"], // D1, H2; the cancelled H10 is not a third
    ]);
    assert.deepEqual(pick(r.totals, ["inPeriod", "overall"]), [6, 7]);
    assert.equal(r.total, 3);
    assert.deepEqual(r.rows[0]!.filter, { operationType: "invoice", documentNo: "qm-501", excludeCancelled: "true" });
    // the link shows every record of the number, the ones outside the period as well
    await rowsOpenTheirRecords(r, "overall");
  });

  test("discrepancies: an entry left open, a Netto that is not Brutto − Tara, required fields left empty", async () => {
    const r = await report({ kind: "discrepancies" });
    assert.deepEqual(
      r.issues.map((i) => [i.key, i.label, i.count]),
      [
        ["open_entry", "Çıxışı qeyd edilməyib", 1],
        ["net_mismatch", "Netto fərqi", 1],
        ["missing_field", "Məcburi sahə boşdur", 2],
      ],
    );
    assert.equal(r.total, 4);
    assert.deepEqual(table(r, DISCREPANCY_KEYS), [
      ["Çıxışı qeyd edilməyib", "2026-03-11", "Tərəzi çəkisi", plate["S6"], QUARRY, "Giriş: 11.03.2026 08:00"],
      ["Məcburi sahə boşdur", "2026-03-10", "Qaimə", plate["H3"], null, "Boş sahələr: Sürücü, Göndərən şirkət, Qəbul edən şirkət, Layihə, Sənəd №"],
      ["Məcburi sahə boşdur", "2026-03-10", "Qaimə", plate["H2"], "Metal Təchizat MMC", "Boş sahələr: Giriş vaxtı"],
      ["Netto fərqi", "2026-03-03", "Tərəzi çəkisi", plate["H4"], QUARRY, "Brutto − Tara = 16 000 kq, Netto = 15 000 kq, fərq 1 000 kq"],
    ]);
    assert.deepEqual(
      r.rows.map((row) => [row.recordId, row.filter, row.cancelledFilter]),
      [id["S6"], id["H3"], id["H2"], id["H4"]].map((recordId) => [recordId, null, null]),
    );
    assert.ok(
      r.notes.includes("Boş qalan məcburi sahələr üzrə sətir sayı: Giriş vaxtı — 1; Göndərən şirkət — 1; Qəbul edən şirkət — 1; Layihə — 1; Sənəd № — 1; Sürücü — 1."),
      r.notes.join("\n"),
    );

    const file = await scaleReportExport({ kind: "discrepancies", ...PERIOD }, users.admin, NOW);
    const exported: ScaleReport["rows"] = [];
    await file.eachRow(row => { exported.push(row); });
    assert.deepEqual(exported, r.rows);
    const onlyEmpty = await report({ kind: "discrepancies", issue: "missing_field" });
    assert.deepEqual([onlyEmpty.total, onlyEmpty.rows.map((row) => row.recordId)], [2, [id["H3"], id["H2"]]]);
    const second = await report({ kind: "discrepancies" }, 2, 3);
    assert.deepEqual([second.total, second.page, second.pageSize, second.rows.map((row) => row.recordId)], [4, 2, 3, [id["H4"]]]);
  });

  test("the filters narrow a report the way they narrow the records list", async () => {
    const scaleOnly = await report({ kind: "company", operationType: "scale" });
    assert.deepEqual(pick(scaleOnly.totals, ["records", "cancelled"]), [10, 1], "S1–S6, H1, H4, H7, H11; S7 cancelled");

    const out = await report({ kind: "company", direction: "out" });
    assert.deepEqual(table(out, GROUP_KEYS), [["SeaBreeze Anbar", 2, 16500, 0, 0, 0]]);
    await rowsOpenTheirRecords(out);

    const aypara = await report({ kind: "project", projectId: await catalogId(projectsTable, AYPARA) });
    assert.deepEqual(table(aypara, GROUP_KEYS), [[AYPARA, 3, 16500, 1400, 600, 0]]);

    const metal = await report({ kind: "company", companyId: await catalogId(companiesTable, "Metal Təchizat MMC") });
    assert.deepEqual(table(metal, GROUP_KEYS), [["Metal Təchizat MMC", 2, 0, 2600, 750, 1]]);
    await rowsOpenTheirRecords(metal);

    const onePlate = await report({ kind: "company", plate: plate["D1"]! });
    assert.deepEqual(table(onePlate, GROUP_KEYS), [["Metal Təchizat MMC", 1, 0, 2600, 0, 0]]);
  });

  test("overlapping report pages share only identical role, date, filter and pagination", async () => {
    let reads = 0;
    const onAcquire = () => { reads++; };
    pool.on("acquire", onAcquire);
    try {
      for (const kind of ["company", "project", "operator", "material", "discrepancies"] as const) {
        reads = 0;
        const pages = await Promise.all(Array.from({ length: 6 }, () => report({ kind })));
        assert.equal(reads, kind === "discrepancies" ? 2 : 1, kind);
        for (const page of pages) assert.deepEqual(page, pages[0]);
        await report({ kind });
        assert.equal(reads, kind === "discrepancies" ? 4 : 2, "the next request reads again");
      }
      const page = { ...PERIOD, kind: "company" } as const;
      reads = 0;
      const [first, second, wide, empty] = await Promise.all([
        scaleReport(page, users.admin, NOW, 1, 2),
        scaleReport(page, users.admin, NOW, 2, 2),
        scaleReport(page, users.admin, NOW, 1, 4),
        scaleReport({ ...page, plate: "absent-in-fixture" }, users.admin, NOW, 1, 2),
        scaleReport(page, users.boss, NOW, 1, 2),
        scaleReport({ kind: "company" }, users.admin, NOW, 1, 2),
        scaleReport({ kind: "company" }, users.admin, baku("13.03.2026 09:00"), 1, 2),
      ]);
      assert.equal(reads, 7);
      assert.deepEqual([...first.rows, ...second.rows], wide.rows);
      assert.deepEqual(empty.rows, []);
      assert.equal(empty.totals.records, 0);
    } finally {
      pool.off("acquire", onAcquire);
    }
  });

  test("a page is a slice of the same rows under the same totals", async () => {
    const whole = await report({ kind: "company" });
    const pages = [await report({ kind: "company" }, 1, 4), await report({ kind: "company" }, 2, 4), await report({ kind: "company" }, 3, 4)];
    assert.deepEqual(
      pages.map((p) => [p.page, p.pageSize, p.total, p.rows.length]),
      [
        [1, 4, 11, 4],
        [2, 4, 11, 4],
        [3, 4, 11, 3],
      ],
    );
    assert.deepEqual(
      pages.flatMap((p) => p.rows),
      whole.rows,
    );
    for (const p of pages) assert.deepEqual(p.totals, whole.totals);
  });

  test("printing a receipt again changes no figure", async () => {
    const before = await report({ kind: "period" });
    await records.logReceiptPrint(id["S2"]!, users.op);
    await records.logReceiptPrint(id["S2"]!, users.op);
    assert.deepEqual(await report({ kind: "period" }), before);
  });

  test("the dashboard and the records list give the same figures for the same period", async () => {
    const summary = await call(`/api/dashboard/summary?${query(PERIOD)}`, "admin");
    assert.equal(summary.status, 200);
    const s = summary.json;
    assert.deepEqual(
      [s.recordsToday, s.entriesToday, s.exitsToday, s.scaleNetKgToday, s.documentNetKgToday, s.historicalKgToday],
      [20, 18, 8, 85000, 22000, 64100],
    );
    assert.equal(await listTotal({ ...PERIOD, excludeCancelled: "true" }), 20);
    assert.equal(await listTotal({ ...PERIOD, status: "cancelled" }), 2);
  });

  test("paged records match the individual serializers, including cancellations and historical lines", async () => {
    const order = [desc(recordsTable.id)];
    const rows = await db.select().from(recordsTable).orderBy(...order);
    const expected = await records.serializeRecords(rows);
    assert.ok(rows.length > 7);
    for (let offset = 0; offset < rows.length + 7; offset += 7) {
      assert.deepEqual(await records.recordPage(undefined, order, 7, offset), expected.slice(offset, offset + 7));
    }
  });

  test("full dashboard preserves ranked groups, seven Baku days and overlapping enriched lists", async () => {
    const reply = await call(`/api/dashboard/summary?${query(PERIOD)}`, "admin");
    assert.equal(reply.status, 200);
    const s = reply.json;
    assert.equal(s.vehiclesOnSite, 1);
    assert.equal(s.pendingCorrectionRequests, 0);
    assert.deepEqual(s.onSiteVehicles.map((r: any) => r.id), [id["S6"]]);
    assert.deepEqual(s.recentRecords.map((r: any) => r.id),
      ["D3", "S6", "S5", "D2", "S4", "S3", "H1", "D5", "S7", "D4"].map((key) => id[key]));
    const overlapping = s.recentRecords.find((r: any) => r.id === id["S6"]);
    assert.deepEqual(overlapping, s.onSiteVehicles[0]);
    assert.equal(overlapping.lines[0].productName, "Qum");
    assert.equal(overlapping.createdByName, users.op.fullName);
    assert.equal(s.mostActiveCompany.key, QUARRY);
    assert.deepEqual(s.mostActiveCompany, s.byCompany[0]);
    assert.equal(s.mostActiveProject.key, ADA);
    assert.deepEqual(s.mostActiveProject, s.byProject[0]);
    assert.equal(s.topMaterial.key, "Qum");
    assert.equal(s.topProjectMaterial.productName, "Qum");
    assert.equal(s.topProjectMaterial.projectName, ADA);
    assert.equal(s.byType.reduce((sum: number, r: any) => sum + r.count, 0), s.recordsToday);
    assert.deepEqual(s.last7Days.map((d: any) => [d.date, d.records, d.entries, d.exits]), [
      ["2026-03-05", 1, 1, 0],
      ["2026-03-06", 1, 1, 0],
      ["2026-03-07", 0, 0, 0],
      ["2026-03-08", 0, 0, 0],
      ["2026-03-09", 0, 0, 0],
      ["2026-03-10", 11, 9, 5],
      ["2026-03-11", 3, 3, 2],
    ]);
    const empty = await call("/api/dashboard/summary?date=2000-01-01", "admin");
    assert.equal(empty.status, 200);
    assert.equal(empty.json.recordsToday, 0);
    assert.equal(empty.json.exitsToday, 0);
    assert.deepEqual(empty.json.byCompany, []);
    assert.deepEqual(empty.json.byProject, []);
    assert.deepEqual(empty.json.byType, []);
    assert.deepEqual(empty.json.recentRecords, []);
    assert.equal(empty.json.topMaterial, null);
    assert.equal(empty.json.topProjectMaterial, null);
    assert.equal(empty.json.vehiclesOnSite, 1, "on-site count is not a historical period count");
    assert.deepEqual(empty.json.onSiteVehicles.map((r: any) => r.id), [id["S6"]]);
    assert.equal(empty.json.last7Days.length, 7);
    assert.ok(empty.json.last7Days.every((d: any) => d.records === 0 && d.entries === 0 && d.exits === 0));
  });

  test("period figures keep the independent exit window and the same scope", async () => {
    const measures = await import("../record-measures");
    const from = new Date("2026-03-11T00:00:00+04:00");
    const to = new Date("2026-03-12T00:00:00+04:00");
    const all = await measures.figuresBetween(from, to);
    assert.deepEqual([all.records, all.entries, all.exits], [3, 3, 2]);
    const scope = [eq(recordsTable.projectName, ADA)];
    const scoped = await measures.figuresBetween(from, to, scope);
    const perDay = await measures.bucketFigures("2026-03-11", "2026-03-11", scope);
    const day = perDay.get("2026-03-11")!;
    assert.equal(scoped.records, day.records);
    assert.equal(scoped.exits, day.exits);
    assert.equal(scoped.scaleKg, day.scaleKg);
    assert.equal(scoped.documentKg, day.documentKg);
    assert.equal(scoped.historicalKg, day.historicalKg);
    assert.deepEqual(await measures.figuresBetween(
      new Date("2000-01-01T00:00:00+04:00"),
      new Date("2000-01-02T00:00:00+04:00"),
    ), measures.NO_FIGURES);
  });

  test("operator dashboard accepts calendar periods without exposing other operators or historical imports", async () => {
    const own = await db.select().from(recordsTable).where(eq(recordsTable.createdById, users.op.id));
    const panel = own.filter(r => r.origin === "panel");
    assert.ok(panel.length > 0, "fixture must contain the operator's own panel records");
    const bakuDay = (d: Date) => new Date(d.getTime() + 4 * 3600000).toISOString().slice(0, 10);
    const date = bakuDay(panel[0]!.createdAt);
    const expected = panel.filter(r => bakuDay(r.createdAt) === date);
    const res = await call("/api/dashboard/shift?dateFrom=" + date + "&dateTo=" + date, "op");
    assert.equal(res.status, 200);
    // Keep cancelled rows available for review, never in active figures.
    const active = expected.filter(r => r.status !== "cancelled");
    assert.equal(res.json.recordsCount, active.length);
    assert.equal(res.json.entries, active.filter(r => r.entryAt != null).length);
    assert.equal(res.json.exits, panel.filter(r => r.status !== "cancelled" && r.exitAt && bakuDay(r.exitAt) === date).length);
    assert.deepEqual(new Set(res.json.recentRecords.map((r: any) => r.id)), new Set(expected.sort((a,b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id).slice(0,10).map(r => r.id)));
    const empty = await call("/api/dashboard/shift?dateFrom=2000-01-01&dateTo=2000-01-01", "op");
    assert.equal(empty.status, 200);
    assert.equal(empty.json.recordsCount, 0);
    assert.deepEqual(empty.json.recentRecords, []);
    assert.equal((await call("/api/dashboard/shift?dateFrom=2026-03-11&dateTo=2026-03-10", "op")).status, 400);
    assert.equal((await call("/api/dashboard/summary?dateFrom=" + date + "&dateTo=" + date, "op")).status, 403);
  });

  test("over HTTP every report is the report built here, with nothing lost on the way", async () => {
    const asks: Ask[] = [
      { kind: "period" },
      { kind: "period", groupBy: "week" },
      { kind: "period", groupBy: "month" },
      { kind: "company" },
      { kind: "project" },
      { kind: "operator" },
      { kind: "material" },
      { kind: "duplicate_invoices" },
      { kind: "discrepancies" },
      { kind: "discrepancies", issue: "net_mismatch" },
      { kind: "company", operationType: "invoice", direction: "in" },
    ];
    for (const ask of asks) {
      const res = await call(`/api/reports/scale?${query({ ...PERIOD, ...ask })}`, "admin");
      assert.equal(res.status, 200, JSON.stringify(ask));
      assert.deepEqual(res.json, JSON.parse(JSON.stringify(await report(ask))), JSON.stringify(ask));
    }
    const paged = await call(`/api/reports/scale?${query({ ...PERIOD, kind: "company", page: 2, pageSize: 4 })}`, "admin");
    assert.deepEqual(paged.json, JSON.parse(JSON.stringify(await report({ kind: "company" }, 2, 4))));

    const noKind = await call(`/api/reports/scale?${query(PERIOD)}`, "admin");
    assert.deepEqual([noKind.status, noKind.json], [400, { error: "Hesabat sorğusu düzgün deyil" }]);
  });
});

// ---------------------------------------------------------------- the Excel file

describe("a report as an Excel file", () => {
  const fileOf = async (params: Ask) => {
    const settings = await getSettings();
    const file = await scaleReportExport({ ...PERIOD, ...params }, users.admin, NOW);
    const header = { companyName: settings.companyName, checkpointName: settings.checkpointName, generatedBy: users.admin.fullName, generatedAt: NOW };
    const wb = await captureXlsx((res) => streamScaleReportXlsx(res, header, "hesabat.xlsx", file));
    return { ws: wb.worksheets[0]!, settings };
  };
  const first = (ws: ExcelJS.Worksheet, n: number): unknown => rowCells(ws, n, 1)[0];

  test("the header says what was asked; the table and its totals are those of the screen", async () => {
    assert.equal(REPORT_HEADER_ROWS, 5);
    const { ws, settings } = await fileOf({ kind: "company" });
    const title = first(ws, 1) as string;
    assert.equal(title, `${settings.companyName} — ${settings.checkpointName} · Şirkət üzrə`);
    assert.equal(title, "SeaBreeze Construction — Dolğu, Daşınma və Tərəzi Nəzarəti Departamenti · Şirkət üzrə");
    assert.equal(first(ws, 2), "Dövr: 28.02.2026 — 11.03.2026");
    assert.equal(first(ws, 3), "Süzgəclər: Süzgəc tətbiq edilməyib");
    assert.equal(first(ws, 4), "Hazırlanıb: 12.03.2026 09:00 · Admin İstifadəçi");
    assert.deepEqual(rowCells(ws, 5, 6), [null, null, null, null, null, null]);
    assert.deepEqual(rowCells(ws, 6, 6), ["Göndərən şirkət", "Qeyd", "Tərəzi çəkisi (kq)", "Sənəd üzrə çəki (kq)", "Tarixi Excel çəkisi (kq)", "Ləğv edilib"]);

    const screen = await report({ kind: "company" });
    assert.deepEqual(
      screen.rows.map((_, i) => rowCells(ws, 7 + i, 6)),
      table(screen, GROUP_KEYS),
    );
    assert.deepEqual(rowCells(ws, 7, 6), [QUARRY, 8, 68500, 0, 47800, 0]);
    assert.deepEqual(rowCells(ws, 17, 6), ["Göstərilməyib", 1, 0, 0, 200, 0]);
    assert.deepEqual(rowCells(ws, 18, 6), ["Cəmi", 20, 85000, 22000, 64100, 2]);
    assert.deepEqual(rowCells(ws, 19, 6), [null, null, null, null, null, null]);
    assert.deepEqual(
      screen.notes.map((_, i) => first(ws, 20 + i)),
      screen.notes,
    );
    assert.equal(ws.rowCount, 19 + screen.notes.length);
  });

  test("a day is written as a day, the filters of the request are named", async () => {
    const { ws } = await fileOf({ kind: "period" });
    assert.equal(first(ws, 3), "Süzgəclər: Bölgü: gün üzrə");
    assert.deepEqual(rowCells(ws, 6, 8), ["Gün", "Qeyd", "Giriş", "Çıxış", "Tərəzi çəkisi (kq)", "Sənəd üzrə çəki (kq)", "Tarixi Excel çəkisi (kq)", "Ləğv edilib"]);
    assert.deepEqual(rowCells(ws, 7, 8), ["28.02.2026", 1, 1, 0, 0, 0, 14800, 0]);
    assert.deepEqual(rowCells(ws, 10, 8), ["04.03.2026", 0, 0, 0, 0, 0, 0, 1]);
    assert.deepEqual(rowCells(ws, 13, 8), ["10.03.2026", 11, 9, 5, 69500, 4000, 18950, 1]);
    assert.deepEqual(rowCells(ws, 14, 8), ["11.03.2026", 3, 3, 2, 15500, 18000, 0, 0]);
    assert.deepEqual(rowCells(ws, 15, 8), ["Cəmi", 20, 18, 8, 85000, 22000, 64100, 2]);

    const armatur = await catalogId(productsTable, "Armatur");
    const filtered = await fileOf({ kind: "material", operationType: "invoice", productId: armatur });
    assert.equal(first(filtered.ws, 3), "Süzgəclər: Qeyd növü: Qaimə; Material: Armatur");
  });

  test("the material file carries the quantities per unit under the table", async () => {
    const { ws } = await fileOf({ kind: "material" });
    assert.deepEqual(rowCells(ws, 7, 8), ["Qum", "kq", 5, null, 68500, 0, 0, 0]);
    assert.deepEqual(rowCells(ws, 11, 8), ["Boya", null, 1, 30, 0, 0, 450, 0]);
    assert.deepEqual(rowCells(ws, 19, 8), ["Sement", "kq", 0, null, 0, 0, 0, 1]);
    assert.deepEqual(rowCells(ws, 20, 8), ["Cəmi", null, 20, null, 85000, 20600, 64100, 2]);
    assert.deepEqual(rowCells(ws, 21, 2), [null, null]);
    assert.deepEqual(rowCells(ws, 22, 2), ["Vahidlər üzrə miqdar", null]);
    assert.deepEqual(
      [23, 24, 25, 26, 27, 28, 29, 30].map((n) => rowCells(ws, n, 2)),
      [
        ["ədəd", 1],
        ["kisə", 20],
        ["litr", 40],
        ["m²", 1200],
        ["metr", 700],
        ["ton", 66.05],
        ["vedrə", 20],
        ["vahid göstərilməyib", 30],
      ],
    );
    assert.deepEqual(rowCells(ws, 31, 2), [null, null]);
    assert.equal(typeof first(ws, 32), "string");
  });

  test("the file asked over HTTP is the same table, and taking it is written to the journal", async () => {
    const exportsLogged = async () => (await db.select({ n: count() }).from(activityLogTable).where(eq(activityLogTable.action, "export.report")))[0]!.n;
    assert.equal(Number(await exportsLogged()), 0, "a file made inside the test is nobody's export");

    const res = await call(`/api/reports/scale/export?${query({ ...PERIOD, kind: "company" })}`, "admin");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /spreadsheetml/);
    assert.match(res.headers.get("content-disposition") ?? "", /terezi-hesabat-sirket-2026-02-28_2026-03-11\.xlsx/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.bytes as never);
    const ws = wb.worksheets[0]!;
    assert.equal(first(ws, 2), "Dövr: 28.02.2026 — 11.03.2026");
    assert.match(first(ws, 4) as string, / · Admin İstifadəçi$/);
    assert.deepEqual(rowCells(ws, 7, 6), [QUARRY, 8, 68500, 0, 47800, 0]);
    assert.deepEqual(rowCells(ws, 18, 6), ["Cəmi", 20, 85000, 22000, 64100, 2]);

    const logged = await db.select().from(activityLogTable).where(eq(activityLogTable.action, "export.report"));
    assert.equal(logged.length, 1);
    assert.deepEqual(
      [logged[0]!.actorId, logged[0]!.entityType, logged[0]!.summary],
      [users.admin.id, "export", "«Şirkət üzrə» hesabatı Excel ixracı (28.02.2026 — 11.03.2026)"],
    );
  });
});

// ---------------------------------------------------------------- the daily digest

type ShiftRow = { key: string; label: string; records: number; entries: number; scaleKg: number; documentKg: number; historicalKg: number; cancelled: number; exits: number };
const shiftFigures = (s: ShiftRow): unknown[] => [s.key, s.records, s.entries, s.scaleKg, s.documentKg, s.historicalKg, s.cancelled, s.exits];
type Totals = { unit: string | null; quantity: number; trips: number }[];
const unitRows = (totals: Totals): unknown[][] => totals.map((t) => [t.unit, t.quantity, t.trips]);
const namedRows = (rows: { label: string; trips: number; totals: Totals }[]): unknown[][] => rows.map((r) => [r.label, r.trips, unitRows(r.totals)]);

describe("the daily digest", () => {
  const digest = async (date: string) => {
    const res = await call(`/api/reports/daily?date=${date}`, "admin");
    assert.equal(res.status, 200, date);
    assert.equal(res.json.date, date);
    assert.equal(res.json.hauling, null);
    return res.json;
  };

  test("only the requested department issues reads, even with admin permissions", async () => {
    const now = baku("11.03.2026 12:00");
    for (const scope of ["scale", "hauling"] as const) {
      for (const read of [
        () => dailyDigest("2026-03-10", users.admin, scope, now),
        () => tvBoard(users.admin, scope, now),
      ]) {
        let reads = 0;
        const onAcquire = () => { reads++; };
        pool.on("acquire", onAcquire);
        try {
          const report = await read();
          assert.equal(report.scale !== null, scope === "scale");
          assert.equal(report.hauling !== null, scope === "hauling");
          // Hauling reads trip counts, totals per unit and a grouped breakdown.
          assert.ok(reads <= 3, `${scope}: ${reads} reads`);
        } finally {
          pool.off("acquire", onAcquire);
        }
      }
    }
  });

  test("daily and TV reads overlap without sharing access to another department", async () => {
    const date = "2026-03-10";
    const [scale, haul, scaleTv, haulTv] = await Promise.all([
      dailyDigest(date, users.admin, "scale", NOW),
      dailyDigest(date, users.admin, "hauling", NOW),
      tvBoard(users.admin, "scale", NOW),
      tvBoard(users.admin, "hauling", NOW),
    ]);
    assert.ok(scale.scale && scaleTv.scale && haul.hauling && haulTv.hauling);
    assert.deepEqual([scale.hauling, scaleTv.hauling, haul.scale, haulTv.scale], [null, null, null, null]);
    assert.deepEqual(haul, await dailyDigest(date, users.admin, "hauling", NOW));
  });

  test("a calendar-day hauling report skips shifts and retains all named and unnamed groups", async () => {
    const now = baku("11.03.2026 12:00");
    const report = await dailyDigest("2026-03-10", users.admin, "hauling", now);
    assert.equal(report.scale, null);
    assert.deepEqual(report.hauling!.shifts, []);
    const { trips, byPoint, byContractor, byProject } = report.hauling!;
    assert.ok(trips > 0);
    for (const groups of [byPoint, byContractor, byProject]) {
      assert.equal(groups.reduce((sum, g) => sum + g.trips, 0), trips);
    }
    const empty = await dailyDigest("2026-02-01", users.admin, "scale", now);
    assert.deepEqual(empty.scale!.total, { records: 0, entries: 0, exits: 0, scaleKg: 0, documentKg: 0, historicalKg: 0, cancelled: 0 });
    assert.deepEqual((await dailyDigest("2026-02-01", users.admin, "hauling", now)).hauling!.byPoint, []);
  });

  test("the operational day 10.03: 08:00 to 08:00, two shifts and the rows without a time", async () => {
    const { scale } = await digest("2026-03-10");
    assert.deepEqual(
      scale.shifts.map((s: ShiftRow) => s.label),
      ["Gündüz növbəsi 08:00–20:00", "Gecə növbəsi 20:00–08:00", "Vaxtı göstərilməyən"],
    );
    assert.deepEqual(scale.shifts.map(shiftFigures), [
      // S2, S3, D1, D4, D5, H1; D4 has no entry; S7 cancelled; out: S1 08:30, S2, D4, H1
      ["day", 6, 5, 33500, 2600, 18000, 1, 4],
      // S4, D2 and S5 (00:00 of 11.03); out: S3 20:00, S4 00:10, S5 07:59
      ["night", 3, 3, 33500, 1400, 0, 0, 3],
      // H2
      ["untimed", 1, 0, 0, 0, 750, 0, 0],
    ]);
    assert.deepEqual(scale.total, { records: 10, entries: 8, scaleKg: 67000, documentKg: 4000, historicalKg: 18750, cancelled: 1, exits: 7 });
    assert.deepEqual(scale.byType, [
      { key: "scale", label: "Tərəzi çəkisi", day: 3, night: 2, untimed: 0, total: 5 },
      { key: "invoice", label: "Qaimə", day: 1, night: 1, untimed: 1, total: 3 },
      { key: "act", label: "Akt", day: 1, night: 0, untimed: 0, total: 1 },
      { key: "machinery", label: "Texnika", day: 1, night: 0, untimed: 0, total: 1 },
    ]);
    // what is open now, whatever day is looked at
    assert.equal(scale.vehiclesOnSite, 1);
    assert.deepEqual(scale.onSiteVehicles, [{ recordId: id["S6"], plateNumber: plate["S6"], entryAt: baku("11.03.2026 08:00").toISOString(), senderCompanyName: QUARRY }]);
    assert.equal(scale.pendingCorrectionRequests, 0);
  });

  test("07:59 is still the night of the day before; 08:00 opens the next day", async () => {
    const ninth = (await digest("2026-03-09")).scale;
    assert.deepEqual(ninth.shifts.map(shiftFigures), [
      ["day", 0, 0, 0, 0, 0, 0, 0],
      // S1 (07:59 of 10.03) and H3 (06:30); S1 leaves at 08:30 — in the next day's digest
      ["night", 2, 2, 18000, 0, 200, 0, 0],
    ]);
    assert.deepEqual(ninth.total, { records: 2, entries: 2, scaleKg: 18000, documentKg: 0, historicalKg: 200, cancelled: 0, exits: 0 });

    const eleventh = (await digest("2026-03-11")).scale;
    assert.deepEqual(eleventh.shifts.map(shiftFigures), [
      // S6 (08:00 sharp) and D3
      ["day", 2, 2, 0, 18000, 0, 0, 0],
      ["night", 0, 0, 0, 0, 0, 0, 0],
    ]);

    // every record of 09–11.03 is in exactly one of the three digests: 2 + 10 + 2 = the 14 of the week row
    const access = "scale";
    assert.equal((await dailyDigest(undefined, users.admin, "hauling", baku("11.03.2026 07:59"))).date, "2026-03-11");
    assert.equal((await dailyDigest(undefined, users.admin, access, baku("11.03.2026 07:59"))).date, "2026-03-10");
    assert.equal((await dailyDigest(undefined, users.admin, access, baku("11.03.2026 08:00"))).date, "2026-03-11");
    const asked = await dailyDigest("2026-03-09", users.admin, access, baku("11.03.2026 08:00"));
    assert.deepEqual([asked.date, asked.currentDate, asked.hauling], ["2026-03-09", "2026-03-11", null]);
  });

  test("hauling only includes the calendar day, even when a night shift crosses midnight", async () => {
    const { status, json } = await call("/api/reports/daily?date=2026-03-10&scope=hauling", "boss");
    assert.equal(status, 200);
    assert.equal(json.scale, null);
    const { hauling } = json;
    assert.deepEqual(hauling.shifts, []);
    assert.deepEqual([hauling.trips, hauling.vehicles, unitRows(hauling.totals)], [8, 5, [["m³", 159, 8]]]);
    assert.deepEqual(namedRows(hauling.byPoint), [["Ada", 8, [["m³", 159, 8]]]]);
    assert.deepEqual(namedRows(hauling.byProject), [
      ["Layihə A", 3, [["m³", 48, 3]]],
      ["Layihə B", 3, [["m³", 75, 3]]],
      ["Zibil sahəsi", 2, [["m³", 36, 2]]],
    ]);
    assert.deepEqual(namedRows(hauling.byContractor), [["Göstərilməyib", 8, [["m³", 159, 8]]]]);
  });
});

// ---------------------------------------------------------------- the wall screen

describe("the wall screen", () => {
  test("today and the six days before it, by calendar day, for both departments", async () => {
    const board = await tvBoard(users.admin, "scale", baku("11.03.2026 12:00"));
    assert.equal(board.date, "2026-03-11");
    const scale = board.scale!;
    assert.deepEqual(
      [scale.records, scale.entries, scale.exits, scale.scaleKg, scale.documentKg, scale.historicalKg, scale.vehiclesOnSite],
      [3, 3, 2, 15500, 18000, 0, 1],
    );
    assert.deepEqual(
      scale.last7Days.map((d) => [d.date, d.records, d.entries, d.exits, d.scaleKg, d.documentKg, d.historicalKg]),
      [
        ["2026-03-05", 1, 1, 0, 0, 0, 600],
        ["2026-03-06", 1, 1, 0, 0, 0, 14000],
        ["2026-03-07", 0, 0, 0, 0, 0, 0],
        ["2026-03-08", 0, 0, 0, 0, 0, 0],
        ["2026-03-09", 0, 0, 0, 0, 0, 0],
        ["2026-03-10", 11, 9, 5, 69500, 4000, 18950],
        ["2026-03-11", 3, 3, 2, 15500, 18000, 0],
      ],
    );
    const hauling = (await tvBoard(users.admin, "hauling", baku("11.03.2026 12:00"))).hauling!;
    assert.deepEqual([hauling.trips, hauling.vehicles, unitRows(hauling.totals)], [7, 6, [["m³", 149, 7]]]);
    assert.deepEqual(
      hauling.last7Days.map((d) => [d.date, d.trips, unitRows(d.totals)]),
      [
        ["2026-03-05", 0, []],
        ["2026-03-06", 0, []],
        ["2026-03-07", 0, []],
        ["2026-03-08", 0, []],
        ["2026-03-09", 9, [["m³", 192, 9]]],
        ["2026-03-10", 8, [["m³", 159, 8]]],
        ["2026-03-11", 7, [["m³", 149, 7]]],
      ],
    );
  });

  test("a person sees only the department they may enter", async () => {
    const at = baku("11.03.2026 12:00");
    const scaleOnly = await tvBoard(users.admin, "scale", at);
    assert.deepEqual([scaleOnly.scale!.records, scaleOnly.hauling], [3, null]);
    const haulingOnly = await tvBoard(users.admin, "hauling", at);
    assert.deepEqual([haulingOnly.scale, haulingOnly.hauling!.trips], [null, 7]);
  });
});

// ---------------------------------------------------------------- who may ask

describe("who may open the reports", () => {
  const ROUTES = [
    `/api/reports/scale?${query({ ...PERIOD, kind: "period" })}`,
    `/api/reports/scale/export?${query({ ...PERIOD, kind: "period" })}`,
    "/api/reports/daily?date=2026-03-10",
    "/api/reports/tv",
  ];
  const statuses = async (as?: Key) => {
    const out: number[] = [];
    for (const path of ROUTES) out.push((await call(path, as)).status);
    return out;
  };

  test("nobody without signing in, no operator at all", async () => {
    assert.deepEqual(await statuses(), [401, 401, 401, 401]);
    assert.deepEqual(await statuses("op"), [403, 403, 403, 403]);
    assert.deepEqual(await statuses("opx"), [403, 403, 403, 403]);
  });

  test("a manager reads and takes no file; an admin does all of it", async () => {
    assert.deepEqual(await statuses("boss"), [200, 403, 200, 200]);
    assert.deepEqual(await statuses("admin"), [200, 200, 200, 200]);
  });

  test("each report returns only its own data and rejects ambiguous or unsupported scopes", async () => {
    for (const path of ["/api/reports/daily", "/api/reports/tv"]) {
      for (const as of ["boss", "director", "admin"] as const) {
        for (const scope of ["", "?scope=scale", "?scope=hauling"]) {
          const { status, json } = await call(path + scope, as);
          assert.equal(status, 200);
          const hauling = scope === "?scope=hauling";
          assert.equal(json.hauling !== null, hauling);
          assert.equal(json.scale !== null, !hauling);
          if (path.endsWith("/tv")) assert.equal((json.scale ?? json.hauling).last7Days.length, 7);
        }
      }
      for (const value of ["", "both", "warehouse", "transport", "scale&scope=hauling"]) {
        assert.equal((await call(path + "?scope=" + value, "admin")).status, 400);
      }
      for (const scope of ["scale", "hauling"]) {
        assert.equal((await call(path + "?scope=" + scope, "op")).status, 403);
      }
    }
  });
});
