/**
 * Daşınma — the historical workbook through the same `/imports` requests the
 * screen sends, and who may send them. Real HTTP against a database of its
 * own (`<db>_haulinghttp_test`).
 *
 * The file — «Daşınma fevral.xlsx», one sheet «Reyslər», header in row 1:
 *
 *   row | Tarix      | Maşının nömrəsi | Layihə   | Məntəqə | Miqdar | Vahid
 *     2 | 03.02.2026 | 10-AA-001       | Layihə A | Ada     | 20     | m³
 *     3 | 03.02.2026 | 10-AA-001       | Layihə A | Ada     | 20     | m³     the same again in one sheet — a second trip
 *     4 | 04.02.2026 | 10-BB-002       | Layihə B | Aypara  | 18     | m³
 *
 * Nothing else is in the database, so every row is its own operation:
 * 3 operations · 3 trips · 20 + 20 + 18 = 58 m³, on two days.
 *
 * Who may do what:
 *   Admin (`hauling.manage`)      uploads, checks, runs, withdraws; sees «Yoxlama»
 *   Rəhbər (`hauling.view` only)  sees the operations; no import request, no «Yoxlama»
 *   Operator (neither)            nothing of Daşınma
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import { prepareTestDatabase } from "@workspace/db/testing";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "haulinghttp" });
process.env["LOG_LEVEL"] ??= "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");

const { db, pool, usersTable, activityLogTable } = await import("@workspace/db");
const { asc } = await import("drizzle-orm");
const { default: app } = await import("../app");

const PASSWORD = randomBytes(12).toString("hex");
const FILE_NAME = "Daşınma fevral.xlsx";
const ROWS: (string | number)[][] = [
  ["Tarix", "Maşının nömrəsi", "Layihə", "Məntəqə", "Miqdar", "Vahid"],
  ["03.02.2026", "10-AA-001", "Layihə A", "Ada", 20, "m³"],
  ["03.02.2026", "10-AA-001", "Layihə A", "Ada", 20, "m³"],
  ["04.02.2026", "10-BB-002", "Layihə B", "Aypara", 18, "m³"],
];
const FEBRUARY = "dateFrom=2026-02-01&dateTo=2026-02-28";

let server: Server;
let base = "";
let sessionId = 0;
const cookies: Record<string, string> = {};
type Who = "admin" | "manager" | "operator";
type Reply = { status: number; json: any };

async function call(who: Who, method: string, path: string, body?: unknown): Promise<Reply> {
  const headers: Record<string, string> = { cookie: cookies[who]! };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, json: (res.headers.get("content-type") ?? "").includes("application/json") ? JSON.parse(text) : null };
}

async function upload(who: Who, department: string): Promise<Reply> {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date("2026-03-01T08:00:00Z");
  wb.modified = new Date("2026-03-01T08:00:00Z");
  const ws = wb.addWorksheet("Reyslər");
  for (const cells of ROWS) ws.addRow(cells);
  const form = new FormData();
  form.append("file", new Blob([Buffer.from(await wb.xlsx.writeBuffer())]), FILE_NAME);
  const res = await fetch(`${base}/api/imports?department=${department}`, { method: "POST", headers: { cookie: cookies[who]! }, body: form });
  const text = await res.text();
  return { status: res.status, json: (res.headers.get("content-type") ?? "").includes("application/json") ? JSON.parse(text) : null };
}

/** Waits until the import has been processed, the way the screen does: by asking for it again. */
async function processed(): Promise<any> {
  for (let i = 0; i < 400; i++) {
    const r = await call("admin", "GET", `/api/imports/${sessionId}`);
    assert.equal(r.status, 200);
    if (r.json.status !== "running") {
      assert.deepEqual([r.json.status, r.json.error], ["done", null]);
      return r.json;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail("the import was not processed");
}

/** Operations · trips · totals of February, as the «Çeklər» list answers. */
async function february(who: Who = "admin") {
  const r = await call(who, "GET", `/api/hauling/receipts?${FEBRUARY}&page=1&pageSize=50`);
  assert.equal(r.status, 200);
  return { operations: r.json.total, trips: r.json.trips, totals: r.json.totals, items: r.json.items as any[] };
}

/** What the journal holds about imports, oldest first (the three sign-ins are there too). */
const journal = async () =>
  (await db.select({ action: activityLogTable.action }).from(activityLogTable).orderBy(asc(activityLogTable.id))).map((x) => x.action).filter((a) => a.startsWith("import."));

before(async () => {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  await db.insert(usersTable).values([
    { username: "h_admin", fullName: "Sistem Admini", role: "admin", passwordHash },
    { username: "h_manager", fullName: "Rəhbər", role: "manager", passwordHash },
    { username: "h_operator", fullName: "Operator", role: "op_excel", passwordHash },
  ]);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const [who, username] of [["admin", "h_admin"], ["manager", "h_manager"], ["operator", "h_operator"]] as const) {
    const res = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: PASSWORD }),
    });
    assert.equal(res.status, 200);
    cookies[who] = res.headers.getSetCookie().map((c) => c.split(";")[0]!).find((c) => c.startsWith("sb_session="))!;
    assert.ok(cookies[who]);
  }
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

describe("Daşınma — tarixi fayl ekranın göndərdiyi sorğularla", () => {
  test("yalnız Admin fayl yükləyə bilir", async () => {
    for (const who of ["manager", "operator"] as const) {
      assert.equal((await upload(who, "hauling")).status, 403, who);
      assert.equal((await call(who, "GET", "/api/imports?department=hauling")).status, 403, who);
    }
    const r = await upload("admin", "hauling");
    assert.equal(r.status, 201);
    sessionId = r.json.id;
    assert.deepEqual([r.json.department, r.json.fileName, r.json.status], ["hauling", FILE_NAME, "uploaded"]);
    assert.deepEqual(
      r.json.sheets.map((s: any) => [s.name, s.kind, s.selected, s.totalRows]),
      [["Reyslər", "detail", true, 3]],
    );
    assert.deepEqual(r.json.sheets[0].mapping, { Tarix: "day", "Maşının nömrəsi": "plate", Layihə: "project", Məntəqə: "point", Miqdar: "quantity", Vahid: "unit" });
  });

  test("fayl yalnız öz şöbəsinin siyahısında görünür", async () => {
    const own = await call("admin", "GET", "/api/imports?department=hauling");
    assert.deepEqual(own.json.map((s: any) => s.id), [sessionId]);
    const other = await call("admin", "GET", "/api/imports");
    assert.deepEqual(other.json, []);
  });

  test("icazəsi olmayan sessiyanı nə görə, nə yoxlaya, nə işə sala, nə də silə bilir", async () => {
    for (const who of ["manager", "operator"] as const) {
      assert.equal((await call(who, "GET", `/api/imports/${sessionId}`)).status, 403, who);
      assert.equal((await call(who, "POST", `/api/imports/${sessionId}/validate`)).status, 403, who);
      assert.equal((await call(who, "POST", `/api/imports/${sessionId}/run`, { retryErrors: false })).status, 403, who);
      assert.equal((await call(who, "GET", `/api/import-rows?sessionId=${sessionId}&page=1&pageSize=50`)).status, 403, who);
      assert.equal((await call(who, "DELETE", `/api/imports/${sessionId}`)).status, 403, who);
    }
    assert.equal((await call("admin", "GET", `/api/imports/${sessionId}`)).status, 200);
  });

  test("yoxlama heç nə yazmır; emaldan sonra üç reys ilkin tarixi ilə siyahıdadır", async () => {
    const preview = await call("admin", "POST", `/api/imports/${sessionId}/validate`);
    assert.equal(preview.status, 200);
    assert.deepEqual([preview.json.preview.rows, preview.json.preview.records, preview.json.preview.errors, preview.json.preview.review, preview.json.preview.duplicates], [3, 3, 0, 0, 0]);
    assert.deepEqual(await february().then((f) => [f.operations, f.trips]), [0, 0]);

    assert.equal((await call("admin", "POST", `/api/imports/${sessionId}/run`, { retryErrors: false })).status, 202);
    const done = await processed();
    assert.deepEqual([done.counts.rows, done.counts.records, done.counts.errors, done.counts.review, done.counts.duplicates], [3, 3, 0, 0, 0]);

    const list = await february();
    assert.deepEqual([list.operations, list.trips, list.totals], [3, 3, [{ unit: "m³", quantity: 58, trips: 3 }]]);
    assert.deepEqual(
      list.items.map((x) => [x.day, x.plateNumber, x.projectName, x.pointName, x.quantity, x.trips]).sort(),
      [
        ["2026-02-03", "10-AA-001", "Layihə A", "Ada", 20, 1],
        ["2026-02-03", "10-AA-001", "Layihə A", "Ada", 20, 1],
        ["2026-02-04", "10-BB-002", "Layihə B", "Aypara", 18, 1],
      ],
    );
  });

  test("əməliyyatdan mənbə sətrinə keçid: fayl, vərəq və sətir nömrəsi", async () => {
    const list = await february();
    const fourth = list.items.find((x) => x.day === "2026-02-04");
    const detail = await call("admin", "GET", `/api/hauling/receipts/${fourth.id}`);
    assert.equal(detail.status, 200);
    assert.deepEqual(
      detail.json.sources.map((s: any) => [s.kind, s.primary, s.fileName, s.sheetName, s.rowNo, s.quantity]),
      [["excel", true, FILE_NAME, "Reyslər", 4, 18]],
    );
  });

  test("Rəhbər əməliyyatları görür, «Yoxlama» siyahısını və qərarı yox; operator heç birini", async () => {
    assert.deepEqual(await february("manager").then((f) => [f.operations, f.trips]), [3, 3]);
    assert.equal((await call("manager", "GET", "/api/hauling/match-reviews?page=1&pageSize=20")).status, 403);
    assert.equal((await call("manager", "POST", "/api/hauling/match-reviews/decision", { rows: [{ id: 1, token: "v2:x" }], decision: "same" })).status, 403);
    assert.equal((await call("operator", "GET", `/api/hauling/receipts?${FEBRUARY}&page=1&pageSize=50`)).status, 403);
    assert.equal((await call("operator", "GET", "/api/hauling/match-reviews?page=1&pageSize=20")).status, 403);
    const reviews = await call("admin", "GET", "/api/hauling/match-reviews?page=1&pageSize=20");
    assert.deepEqual([reviews.status, reviews.json.total], [200, 0]);
    const count = "/api/hauling/match-reviews/count";
    assert.deepEqual(await call("admin", "GET", count), { status: 200, json: { total: reviews.json.total } });
    assert.equal((await call("manager", "GET", count)).status, 403);
    assert.equal((await call("operator", "GET", count)).status, 403);
    // an answer must say which comparison it is for: rows without it are not accepted, a row that is not listed is refused
    assert.equal((await call("admin", "POST", "/api/hauling/match-reviews/decision", { ids: [1], decision: "same" })).status, 400);
    assert.equal((await call("admin", "POST", "/api/hauling/match-reviews/decision", { rows: [{ id: 1 }], decision: "same" })).status, 400);
    const gone = await call("admin", "POST", "/api/hauling/match-reviews/decision", { rows: [{ id: 987654, token: "v2:x" }], decision: "same" });
    assert.equal(gone.status, 409);
    assert.match(gone.json.error, /artıq bu siyahıda deyil/);
  });

  test("daşınma sətri üzrə qərar idxal ekranından verilmir", async () => {
    const rows = await call("admin", "GET", `/api/import-rows?sessionId=${sessionId}&page=1&pageSize=50`);
    const r = await call("admin", "POST", `/api/imports/${sessionId}/rows/decision`, { ids: [rows.json.items[0].id], decision: "same" });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /«Yoxlama» siyahısında/);
  });

  test("fayl emaldan sonra geri çəkilir: reysləri siyahıdan gedir, jurnalda yazılıdır", async () => {
    assert.equal((await call("admin", "DELETE", `/api/imports/${sessionId}`)).status, 204);
    const list = await february();
    assert.deepEqual([list.operations, list.trips, list.totals], [0, 0, []]);
    assert.equal((await call("admin", "GET", `/api/imports/${sessionId}`)).status, 404);
    assert.deepEqual(await journal(), ["import.upload", "import.run", "import.delete"]);
  });
});
