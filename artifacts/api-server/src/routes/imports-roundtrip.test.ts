/**
 * The historical import and the edit of a historical record, as the panel
 * drives them: real HTTP requests with the bodies the browser sends, against
 * a database of their own (`<db>_importhttp_test`).
 *
 * The file — «Yanvar qeydləri.xlsx», one sheet «Yanvar», header in row 1:
 *
 *   row | Tarix      | Növ   | NV        | Sənəd | Mal    | Miqdar | Vahid
 *     2 | 05.01.2026 | Qaimə | 10-AA-001 | QM-1  | Sement | 40     | ton
 *     3 | 06.01.2026 | Bilet | 20-BB-010 | BL-7  | Boya   | 16     | bağlama
 *     4 | 07.01.2026 | Arkoz | 30-CC-020 | AR-3  | Qum    | 5      | ton
 *     5 | 08.01.2026 | Qaimə | 40-DD-030 | QM-2  | Çınqıl | 12     | ton
 *
 * «Qaimə» is known; «Bilet» and «Arkoz» name no type until Admin decides.
 * «bağlama» is not one of the panel's units, «ton» is.
 *
 *   step                                         | records | set aside
 *   first run                                    | 2 (rows 2, 5) | 2 (rows 3, 4)
 *   «Bilet» decided, run told not to try again   | 2             | 2
 *   run as the screen sends it                   | 3 (+ row 3)   | 1 (row 4)
 *   «Arkoz» decided, run that says nothing       | 4 (+ row 4)   | 0
 *
 * No step makes a record a second time: four rows, four records at the end.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import { prepareTestDatabase } from "@workspace/db/testing";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "importhttp" });
process.env["LOG_LEVEL"] ??= "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");

const { db, pool, usersTable, recordsTable } = await import("@workspace/db");
const { count } = await import("drizzle-orm");
const { default: app } = await import("../app");

const PASSWORD = randomBytes(12).toString("hex");
const FILE_NAME = "Yanvar qeydləri.xlsx";
const ROWS: (string | number)[][] = [
  ["Tarix", "Növ", "NV", "Sənəd", "Mal", "Miqdar", "Vahid"],
  ["05.01.2026", "Qaimə", "10-AA-001", "QM-1", "Sement", 40, "ton"],
  ["06.01.2026", "Bilet", "20-BB-010", "BL-7", "Boya", 16, "bağlama"],
  ["07.01.2026", "Arkoz", "30-CC-020", "AR-3", "Qum", 5, "ton"],
  ["08.01.2026", "Qaimə", "40-DD-030", "QM-2", "Çınqıl", 12, "ton"],
];
const MAPPING = { Tarix: "operationDate", Növ: "operationTypeLabel", NV: "plateNumber", Sənəd: "documentNo", Mal: "productName", Miqdar: "quantity", Vahid: "unit" };

let server: Server;
let base = "";
let cookie = "";
let sessionId = 0;
let sheetId = 0;

type Reply = { status: number; json: any; bytes: Buffer };

async function call(method: string, path: string, body?: unknown): Promise<Reply> {
  const headers: Record<string, string> = { cookie };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const bytes = Buffer.from(await res.arrayBuffer());
  const json = (res.headers.get("content-type") ?? "").includes("application/json") ? JSON.parse(bytes.toString("utf8")) : null;
  return { status: res.status, json, bytes };
}

/** The settings of the sheet as the screen sends them back with the type decisions made so far. */
const sheetSettings = (typeMapping: Record<string, string>) => ({
  selected: true,
  kind: "detail",
  headerRowNo: 1,
  mapping: MAPPING,
  typeMapping,
  defaultType: null,
  weightUnit: "kg",
  totalUnit: null,
});

/** Waits until the import has been processed, the way the screen does: by asking for it again. */
async function processed(): Promise<any> {
  for (let i = 0; i < 400; i++) {
    const r = await call("GET", `/api/imports/${sessionId}`);
    assert.equal(r.status, 200);
    if (r.json.status !== "running") {
      assert.deepEqual([r.json.status, r.json.error], ["done", null]);
      return r.json;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail("the import was not processed");
}

const tally = (c: { rows: number; records: number; errors: number; review: number; duplicates: number }) => [c.rows, c.records, c.errors, c.review, c.duplicates];

/** Row number → [outcome, reason code, record made]. */
async function outcomes(): Promise<Record<number, [string, string | null, boolean]>> {
  const r = await call("GET", `/api/import-rows?sessionId=${sessionId}&page=1&pageSize=50`);
  assert.equal(r.status, 200);
  return Object.fromEntries(r.json.items.map((x: any) => [x.rowNo, [x.outcome, x.reasonCode, x.recordId !== null]]));
}

async function recordOfRow(rowNo: number): Promise<any> {
  const rows = await call("GET", `/api/import-rows?sessionId=${sessionId}&page=1&pageSize=50`);
  const row = rows.json.items.find((x: any) => x.rowNo === rowNo);
  assert.ok(row?.recordId, `row ${rowNo} has no record`);
  const r = await call("GET", `/api/records/${row.recordId}`);
  assert.equal(r.status, 200);
  return r.json;
}

const lineOf = (record: any) => record.lines.map((l: any) => [l.productName, l.quantity, l.unit, l.unitText]);

async function recordsInDatabase(): Promise<number> {
  const [row] = await db.select({ n: count() }).from(recordsTable);
  return Number(row!.n);
}

/**
 * The body the edit form of a record sends when it is saved: every field of
 * the form, changed or not, and all goods lines (see `record-lines.ts` of the
 * panel — a line goes back with the unit spelling it came with).
 */
const editFormBody = (r: any, change: Record<string, unknown>) => ({
  version: r.version,
  direction: r.direction,
  entryAt: r.entryAt,
  exitAt: r.exitAt,
  plateNumber: r.plateNumber,
  driverName: r.driverName,
  driverPhone: r.driverPhone,
  senderCompanyName: r.senderCompanyName,
  receiverCompanyName: r.receiverCompanyName,
  projectName: r.projectName,
  documentNo: r.documentNo,
  documentWeightKg: r.documentWeightKg,
  receivedBy: r.receivedBy,
  note: r.note,
  lines: r.lines.map((l: any) => ({ productName: l.productName, quantity: l.quantity, unit: l.unit, unitText: l.unitText, documentWeightKg: l.documentWeightKg })),
  ...change,
});

before(async () => {
  await db.insert(usersTable).values({ username: "t_admin", fullName: "Sistem Admini", role: "admin", passwordHash: await bcrypt.hash(PASSWORD, 4) });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "t_admin", password: PASSWORD }),
  });
  assert.equal(res.status, 200);
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]!).find((c) => c.startsWith("sb_session="))!;
  assert.ok(cookie);
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

describe("tarixi idxal — ekranın göndərdiyi sorğularla", () => {
  test("the file is taken, previewed and run: known types become records, the others wait", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Yanvar");
    for (const cells of ROWS) ws.addRow(cells);
    const form = new FormData();
    form.append("file", new Blob([Buffer.from(await wb.xlsx.writeBuffer())]), FILE_NAME);
    const up = await fetch(`${base}/api/imports`, { method: "POST", headers: { cookie }, body: form });
    assert.equal(up.status, 201);
    const session = (await up.json()) as any;
    assert.deepEqual([session.status, session.sheets.length, session.sheets[0].name], ["uploaded", 1, "Yanvar"]);
    sessionId = session.id;
    sheetId = session.sheets[0].id;
    // The wordings that name no type are listed for a person to decide.
    assert.deepEqual(session.sheets[0].typeMapping, { Qaimə: "invoice", Bilet: "", Arkoz: "" });

    assert.equal((await call("PUT", `/api/imports/${sessionId}/sheets/${sheetId}`, sheetSettings({ Qaimə: "invoice", Bilet: "", Arkoz: "" }))).status, 200);
    const preview = await call("POST", `/api/imports/${sessionId}/validate`);
    assert.equal(preview.status, 200);
    assert.deepEqual(tally(preview.json.preview), [4, 2, 2, 0, 0]);

    assert.equal((await call("POST", `/api/imports/${sessionId}/run`, { retryErrors: true })).status, 202);
    assert.deepEqual(tally((await processed()).counts), [4, 2, 2, 0, 0]);
    assert.deepEqual(await outcomes(), {
      2: ["record", null, true],
      3: ["error", "type_unknown", false],
      4: ["error", "type_unknown", false],
      5: ["record", null, true],
    });
    assert.equal(await recordsInDatabase(), 2);
  });

  test("after a type is decided the preview and the run it leads to agree: the waiting row becomes a record", async () => {
    assert.equal((await call("PUT", `/api/imports/${sessionId}/sheets/${sheetId}`, sheetSettings({ Qaimə: "invoice", Bilet: "invoice", Arkoz: "" }))).status, 200);
    // Deciding processes nothing by itself.
    assert.deepEqual(tally((await call("GET", `/api/imports/${sessionId}`)).json.counts), [4, 2, 2, 0, 0]);

    // Only the two waiting rows are looked at again: one would become a record.
    let preview = await call("POST", `/api/imports/${sessionId}/validate`);
    assert.deepEqual(tally(preview.json.preview), [2, 1, 1, 0, 0]);

    // A run that is told to leave the waiting rows alone changes nothing.
    assert.equal((await call("POST", `/api/imports/${sessionId}/run`, { retryErrors: false })).status, 202);
    assert.deepEqual(tally((await processed()).counts), [4, 2, 2, 0, 0]);
    assert.equal(await recordsInDatabase(), 2);

    // The screen: «Yoxla», then «İdxalı başlat» and its confirmation.
    preview = await call("POST", `/api/imports/${sessionId}/validate`);
    assert.deepEqual(tally(preview.json.preview), [2, 1, 1, 0, 0]);
    assert.equal((await call("POST", `/api/imports/${sessionId}/run`, { retryErrors: true })).status, 202);
    const done = await processed();
    assert.deepEqual(tally(done.counts), [4, 3, 1, 0, 0]);
    assert.deepEqual(await outcomes(), {
      2: ["record", null, true],
      3: ["record", null, true],
      4: ["error", "type_unknown", false],
      5: ["record", null, true],
    });
    assert.equal(await recordsInDatabase(), 3);
  });

  test("a run request that does not say whether the waiting rows are tried again tries them, as the preview counted", async () => {
    assert.equal((await call("PUT", `/api/imports/${sessionId}/sheets/${sheetId}`, sheetSettings({ Qaimə: "invoice", Bilet: "invoice", Arkoz: "invoice" }))).status, 200);
    const preview = await call("POST", `/api/imports/${sessionId}/validate`);
    assert.deepEqual(tally(preview.json.preview), [1, 1, 0, 0, 0]);
    assert.equal((await call("POST", `/api/imports/${sessionId}/run`)).status, 202);
    assert.deepEqual(tally((await processed()).counts), [4, 4, 0, 0, 0]);
    // Four rows, four records: nothing was made a second time on the way.
    assert.equal(await recordsInDatabase(), 4);
    const made = await Promise.all([2, 3, 4, 5].map(async (n) => (await recordOfRow(n)).id));
    assert.equal(new Set(made).size, 4);
  });
});

describe("tarixi qeydin redaktəsi — mənbədəki ölçü vahidi itmir", () => {
  test("saving the edit form with only the note changed keeps a unit that is not in the panel's list", async () => {
    const before = await recordOfRow(3);
    assert.deepEqual([before.origin, before.documentNo, before.plateNumber, before.note, before.version], ["historical_excel", "BL-7", "20BB010", null, 1]);
    assert.deepEqual(lineOf(before), [["Boya", 16, null, "bağlama"]]);

    const saved = await call("PATCH", `/api/records/${before.id}`, editFormBody(before, { note: "Yoxlanılıb" }));
    assert.equal(saved.status, 200);
    const after = await recordOfRow(3);
    assert.deepEqual([after.note, after.version], ["Yoxlanılıb", 2]);
    assert.deepEqual(lineOf(after), [["Boya", 16, null, "bağlama"]]);

    // A panel opened before this rule (its form did not send the spelling at all) must not lose it either.
    const stale = editFormBody(after, { note: "Yoxlanılıb" });
    stale.lines = after.lines.map((l: any) => ({ productName: l.productName, quantity: l.quantity, unit: l.unit, documentWeightKg: l.documentWeightKg }));
    assert.equal((await call("PATCH", `/api/records/${before.id}`, stale)).status, 200);
    assert.deepEqual(lineOf(await recordOfRow(3)), [["Boya", 16, null, "bağlama"]]);
  });

  test("a request that does not mention the spelling keeps it while product and unit are the same, and drops it with the unit", async () => {
    const before = await recordOfRow(2);
    assert.deepEqual(lineOf(before), [["Sement", 40, "ton", "ton"]]);

    const sameUnit = await call("PATCH", `/api/records/${before.id}`, { version: 1, lines: [{ productName: "Sement", quantity: 41, unit: "ton" }] });
    assert.equal(sameUnit.status, 200);
    assert.deepEqual(lineOf(await recordOfRow(2)), [["Sement", 41, "ton", "ton"]]);

    // Told so explicitly, the spelling goes; so it does when another unit is chosen.
    const told = await call("PATCH", `/api/records/${before.id}`, { version: 2, lines: [{ productName: "Sement", quantity: 41, unit: "ton", unitText: null }] });
    assert.equal(told.status, 200);
    assert.deepEqual(lineOf(await recordOfRow(2)), [["Sement", 41, "ton", null]]);

    const row5 = await recordOfRow(5);
    const otherUnit = await call("PATCH", `/api/records/${row5.id}`, { version: 1, lines: [{ productName: "Çınqıl", quantity: 12, unit: "kg" }] });
    assert.equal(otherUnit.status, 200);
    assert.deepEqual(lineOf(await recordOfRow(5)), [["Çınqıl", 12, "kg", null]]);
  });

  test("the Excel export of the day still shows the source unit after the edit", async () => {
    const file = await call("GET", "/api/records/export?dateFrom=2026-01-06&dateTo=2026-01-06");
    assert.equal(file.status, 200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.bytes as never);
    const found: string[][] = [];
    wb.worksheets[0]!.eachRow((row) => {
      const cells = (row.values as unknown[]).slice(1).map((v) => (v === null || v === undefined ? "" : String(v)));
      if (cells.includes("BL-7")) found.push(cells);
    });
    assert.equal(found.length, 1);
    for (const value of ["Boya", "16", "bağlama", "Yoxlanılıb"]) assert.ok(found[0]!.includes(value), `«${value}» ixracda yoxdur`);
  });
});
