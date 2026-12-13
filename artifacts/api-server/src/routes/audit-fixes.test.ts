/**
 * The fixes of the 24.11.2026 audit, checked through the real HTTP routes against a dedicated test database
 * (`<db>_auditfix_test`): a record outside one's scope, the same invoice sent at once, empty PATCH bodies, the
 * last active Admin, the settings limits, bad dates, and the login lock.
 *
 *   key   | username   | role        | what it is for
 *   ------+------------+-------------+------------------------------------------
 *   admin | t_admin    | admin       | catalogs, users, settings
 *   adm2  | t_admin2   | admin       | the second Admin the rules count
 *   doc   | t_doc      | op_excel    | creates invoices, may see them
 *   scale | t_scale    | op_1c       | a weighbridge operator who may NOT see invoices
 *   root  | t_root     | super_admin | demotes the last Admin (must be refused)
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { Role, User } from "@workspace/db";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "auditfix" });
process.env["LOG_LEVEL"] ??= "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");

const { db, pool, usersTable, recordsTable, correctionRequestsTable } = await import("@workspace/db");
const { eq, sql } = await import("drizzle-orm");
const { default: app } = await import("../app");
const authLib = await import("../lib/auth");
const { recordTemplateRows } = await import("../lib/excel");

type Key = "admin" | "adm2" | "doc" | "scale" | "root";
const FIXTURE: { key: Key; username: string; role: Role; fullName: string }[] = [
  { key: "admin", username: "t_admin", role: "admin", fullName: "Sistem Admini" },
  { key: "adm2", username: "t_admin2", role: "admin", fullName: "İkinci Admin" },
  { key: "doc", username: "t_doc", role: "op_excel", fullName: "Sənəd Operatoru" },
  { key: "scale", username: "t_scale", role: "op_1c", fullName: "Tərəzi Operatoru" },
  { key: "root", username: "t_root", role: "super_admin", fullName: "Texniki Sahib" },
];
const PASSWORD = randomBytes(12).toString("hex");
const users = {} as Record<Key, User>;
const cookie = {} as Record<Key, string>;
let server: Server;
let base = "";

async function call(method: string, path: string, options: { as?: Key; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.as) headers["cookie"] = cookie[options.as];
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}${path}`, { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}

async function login(key: Key): Promise<void> {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: users[key].username, password: PASSWORD }),
  });
  assert.equal(res.status, 200, `login ${key}`);
  cookie[key] = res.headers.getSetCookie().map((c) => c.split(";")[0]!).find((c) => c.startsWith("sb_session="))!;
}

const invoice = (documentNo: string, extra: Record<string, unknown> = {}) => ({
  operationType: "invoice",
  direction: "in",
  entryAt: new Date().toISOString(),
  plateNumber: "10-AA-100",
  driverName: "Sürücü Bir",
  senderCompanyName: "Yeni Satıcı MMC",
  receiverCompanyName: "Yeni Alıcı MMC",
  projectName: "Yeni Layihə",
  documentNo,
  lines: [{ productName: "Yeni Material", quantity: 5, unit: "ton" }],
  ...extra,
});

before(async () => {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const rows = await db.insert(usersTable).values(FIXTURE.map((u) => ({ username: u.username, fullName: u.fullName, role: u.role, passwordHash }))).returning();
  FIXTURE.forEach((u, i) => { users[u.key] = rows[i]!; });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const u of FIXTURE) await login(u.key);
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

describe("BUG-001: a correction request needs a record the person may see", () => {
  test("a weighbridge operator gets «not found» for an invoice and no request is stored; the document operator's own request works", async () => {
    const made = await call("POST", "/api/records", { as: "doc", body: invoice("B1-001") });
    assert.equal(made.status, 201, made.text);
    const id = made.json.id as number;
    const body = { recordId: id, field: "plateNumber", afterValue: "20-BB-200", reason: "səhv yazılıb" };
    const refused = await call("POST", "/api/correction-requests", { as: "scale", body });
    assert.equal(refused.status, 404);
    assert.equal(JSON.stringify(refused.json).includes("10-AA-100"), false, "no old value leaks");
    assert.equal((await db.select().from(correctionRequestsTable)).length, 0);
    assert.equal((await call("GET", `/api/records/${id}`, { as: "scale" })).status, 404, "the record itself is not readable either");
    const own = await call("POST", "/api/correction-requests", { as: "doc", body });
    assert.equal(own.status, 201, own.text);
    assert.equal((await db.select().from(correctionRequestsTable)).length, 1);
  });
});

describe("BUG-002: the same invoice sent at once", () => {
  test("twelve at the same moment: one is stored, the rest are told «already exists» (409), none fails with 500", async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => call("POST", "/api/records", { as: "doc", body: invoice("RACE-1") })));
    const statuses = results.map((r) => r.status).sort();
    assert.equal(statuses.filter((s) => s === 201).length, 1, statuses.join(","));
    assert.equal(statuses.filter((s) => s === 409).length, 11, statuses.join(","));
    assert.equal(statuses.some((s) => s >= 500), false);
    const stored = await db.select().from(recordsTable).where(sql`${recordsTable.documentNo} = 'RACE-1'`);
    assert.equal(stored.length, 1);
    const loser = results.find((r) => r.status === 409)!;
    assert.equal(loser.json.existingRecordId, stored[0]!.id);
    // the catalog rows made on the way exist once each
    for (const table of ["companies", "projects", "products"]) {
      const n = await db.execute<{ n: number }>(sql.raw(`select count(*)::int as n from ${table} where lower(name) in ('yeni layihə','yeni satıcı mmc','yeni alıcı mmc','yeni material')`));
      assert.ok(n.rows[0]!.n <= 2, table);
    }
    const projects = await db.execute<{ n: number }>(sql`select count(*)::int as n from projects where lower(name) = 'yeni layihə'`);
    assert.equal(projects.rows[0]!.n, 1);
  });

  test("a new invoice number with the same new catalog names still works", async () => {
    const again = await call("POST", "/api/records", { as: "doc", body: invoice("RACE-2") });
    assert.equal(again.status, 201, again.text);
  });
});

describe("BUG-003: an empty change is refused, not a server error", () => {
  test("PATCH with an empty body on each catalog gives 400; an unknown id with a real change gives 404; a real change works", async () => {
    const company = await call("POST", "/api/companies", { as: "admin", body: { name: "Bəzi Şirkət" } });
    const project = await call("POST", "/api/projects", { as: "admin", body: { name: "Bəzi Layihə" } });
    const product = await call("POST", "/api/products", { as: "admin", body: { name: "Bəzi Məhsul" } });
    const vehicle = await call("POST", "/api/vehicles", { as: "admin", body: { plateNumber: "77-ZZ-777" } });
    const driver = await call("POST", "/api/drivers", { as: "admin", body: { fullName: "Bəzi Sürücü" } });
    for (const r of [company, project, product, vehicle, driver]) assert.equal(r.status, 201, r.text);
    const targets: [string, number, Record<string, unknown>][] = [
      ["companies", company.json.id, { name: "Bəzi Şirkət 2" }],
      ["projects", project.json.id, { name: "Bəzi Layihə 2" }],
      ["products", product.json.id, { name: "Bəzi Məhsul 2" }],
      ["vehicles", vehicle.json.id, { make: "MAN" }],
      ["drivers", driver.json.id, { fullName: "Bəzi Sürücü 2" }],
    ];
    for (const [path, id, change] of targets) {
      const empty = await call("PATCH", `/api/${path}/${id}`, { as: "admin", body: {} });
      assert.equal(empty.status, 400, `${path} {}: ${empty.text}`);
      assert.match(empty.json.error, /Dəyişdiriləcək sahə/);
      assert.equal((await call("PATCH", `/api/${path}/${id}`, { as: "admin", body: { unknownField: 1 } })).status, 400, `${path} unknown field only`);
      assert.equal((await call("PATCH", `/api/${path}/999999`, { as: "admin", body: change })).status, 404, `${path} unknown id`);
      assert.equal((await call("PATCH", `/api/${path}/${id}`, { as: "admin", body: change })).status, 200, `${path} real change`);
    }
  });
});

describe("BUG-004: the Excel export carries a record's weights once", () => {
  test("a record with two cargo lines: tare, gross, net and the document weight stand on the first row only", () => {
    const record: any = {
      entryAt: new Date("2026-11-24T08:00:00Z"), exitAt: null, operationDate: null, createdAt: new Date("2026-11-24T08:00:00Z"),
      operationType: "invoice", direction: "in", plateNumber: "QM-1", vehicleMake: null, driverName: null, senderCompanyName: null,
      receiverCompanyName: null, projectName: null, documentNo: "D-1", receiptNo: null, originalReceiptNo: null,
      tareKg: 1000, grossKg: 3600, netKg: 2600, documentWeightKg: 2600, receivedBy: null, status: "active", cancelReason: null, note: null,
    };
    const lines: any[] = [
      { productName: "A", quantity: 1, unit: "ton", unitText: null, documentWeightKg: null },
      { productName: "B", quantity: 2, unit: "ton", unitText: null, documentWeightKg: null },
    ];
    const rows = recordTemplateRows(record, lines);
    assert.equal(rows.length, 2);
    const w = (r: unknown[]) => r.slice(r.length - 6, r.length - 2);
    assert.deepEqual(w(rows[0]!), [1000, 3600, 2600, 2600]);
    assert.deepEqual(w(rows[1]!), [null, null, null, null]);
    const sum = (i: number) => rows.reduce((s, r) => s + (Number(r[r.length - 6 + i]) || 0), 0);
    assert.equal(sum(0), 1000);
    assert.equal(sum(1), 3600);
    assert.equal(sum(2), 2600);
    assert.equal(sum(3), 2600, "the document weight is counted once, not twice (5200)");
  });

  test("a line that has its own document weight keeps it; a record with no lines still gives one row with its weights", () => {
    const record: any = {
      entryAt: new Date("2026-11-24T08:00:00Z"), exitAt: null, operationDate: null, createdAt: new Date("2026-11-24T08:00:00Z"),
      operationType: "invoice", direction: "in", plateNumber: "QM-2", tareKg: null, grossKg: null, netKg: null, documentWeightKg: 900,
      status: "active", cancelReason: null, note: null, receiptNo: null, originalReceiptNo: null,
    };
    const two = recordTemplateRows(record, [
      { productName: "A", quantity: 1, unit: "ton", unitText: null, documentWeightKg: 400 },
      { productName: "B", quantity: 1, unit: "ton", unitText: null, documentWeightKg: 500 },
    ] as any);
    assert.deepEqual(two.map((r) => r[r.length - 3]), [400, 500]);
    const none = recordTemplateRows(record, []);
    assert.equal(none.length, 1);
    assert.equal(none[0]![none[0]!.length - 3], 900);
  });
});

describe("BUG-005: an account cannot change its own role, and the last active Admin stays", () => {
  test("an Admin cannot change his own role; deactivating himself is still refused", async () => {
    const role = await call("PATCH", `/api/users/${users.admin.id}`, { as: "admin", body: { role: "manager" } });
    assert.equal(role.status, 400, role.text);
    assert.match(role.json.error, /rolunuzu/);
    assert.equal((await call("PATCH", `/api/users/${users.admin.id}`, { as: "admin", body: { isActive: false } })).status, 400);
    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, users.admin.id));
    assert.equal(row!.role, "admin");
    // the same role sent again is no change
    assert.equal((await call("PATCH", `/api/users/${users.admin.id}`, { as: "admin", body: { role: "admin" } })).status, 200);
  });

  test("with two active Admins one can be demoted; the last one cannot be switched off or given another role", async () => {
    assert.equal((await call("PATCH", `/api/users/${users.adm2.id}`, { as: "admin", body: { role: "manager" } })).status, 200);
    const off = await call("PATCH", `/api/users/${users.admin.id}`, { as: "root", body: { isActive: false } });
    assert.equal(off.status, 400, off.text);
    assert.match(off.json.error, /Sonuncu aktiv Admin/);
    const other = await call("PATCH", `/api/users/${users.admin.id}`, { as: "root", body: { role: "audit" } });
    assert.equal(other.status, 400, other.text);
    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, users.admin.id));
    assert.deepEqual([row!.role, row!.isActive], ["admin", true]);
    // an ordinary edit of the last Admin (a name) is still allowed
    assert.equal((await call("PATCH", `/api/users/${users.admin.id}`, { as: "root", body: { fullName: "Sistem Admini 2" } })).status, 200);
    // with a second active Admin back, the first can be switched off again
    assert.equal((await call("PATCH", `/api/users/${users.adm2.id}`, { as: "root", body: { role: "admin" } })).status, 200);
    assert.equal((await call("PATCH", `/api/users/${users.adm2.id}`, { as: "root", body: { isActive: false } })).status, 200, "an inactive Admin does not count");
    assert.equal((await call("PATCH", `/api/users/${users.adm2.id}`, { as: "root", body: { isActive: true } })).status, 200);
  });
});

describe("BUG-007: settings limits", () => {
  test("an empty or very long company name and a very long footer are refused; good values are saved", async () => {
    for (const body of [{ companyName: "   " }, { companyName: "x".repeat(201) }, { checkpointName: " " }, { receiptFooter: "y".repeat(301) }]) {
      const r = await call("PATCH", "/api/settings", { as: "admin", body });
      assert.equal(r.status, 400, JSON.stringify(body) + r.text);
    }
    const before = await call("GET", "/api/settings", { as: "admin" });
    const ok = await call("PATCH", "/api/settings", { as: "admin", body: { companyName: "  Yeni Ad  ", receiptFooter: "z".repeat(300) } });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.companyName, "Yeni Ad");
    assert.equal(ok.json.receiptFooter.length, 300);
    assert.equal(before.json.checkpointName, ok.json.checkpointName, "the refused calls changed nothing");
    // an empty footer stays allowed
    assert.equal((await call("PATCH", "/api/settings", { as: "admin", body: { receiptFooter: "" } })).status, 200);
  });
});

describe("BUG-008: a bad date is an error, not an empty answer", () => {
  test("the records list, its export, the reports, the dashboard, the daily digest and the journal refuse it with 400", async () => {
    const bad = [
      "/api/records?dateFrom=abc",
      "/api/records?dateTo=2026-13-45",
      "/api/records?dateFrom=2026-02-30",
      "/api/records?dateFrom=2026-11-24&dateTo=2026-11-01",
      "/api/records/export?dateFrom=abc",
      "/api/reports/scale?kind=period&dateFrom=abc",
      "/api/reports/scale/export?kind=period&dateTo=nope",
      "/api/dashboard/summary?dateFrom=abc",
      "/api/reports/daily?date=abc",
      "/api/activity?dateFrom=abc",
    ];
    for (const path of bad) {
      const r = await call("GET", path, { as: "admin" });
      assert.equal(r.status, 400, `${path}: ${r.status} ${r.text.slice(0, 80)}`);
      assert.ok(typeof r.json?.error === "string" && r.json.error.length > 5, path);
    }
    const good = [
      "/api/records",
      "/api/records?dateFrom=2026-11-01&dateTo=2026-11-24",
      "/api/records?dateFrom=&dateTo=",
      "/api/reports/scale?kind=period&dateFrom=2026-11-24&dateTo=2026-11-24",
      "/api/dashboard/summary",
      "/api/dashboard/summary?dateFrom=2026-11-24&dateTo=2026-11-24",
      "/api/reports/daily?date=2026-11-24",
      "/api/activity?dateFrom=2026-11-01",
    ];
    for (const path of good) assert.equal((await call("GET", path, { as: "admin" })).status, 200, path);
  });
});

describe("BUG-010: the login lock belongs to a username as tried from one address", () => {
  const wrong = (username: string, ip: string) =>
    call("POST", "/api/auth/login", { body: { username, password: "yanlis-parol" }, headers: { "x-forwarded-for": ip } });
  const right = (username: string, ip: string) =>
    call("POST", "/api/auth/login", { body: { username, password: PASSWORD }, headers: { "x-forwarded-for": ip } });

  test("eight wrong passwords from one address lock that address for that name only; the colleague at his own address still signs in", async () => {
    const outsider = "93.184.216.34";
    const colleague = "93.184.216.99";
    for (let i = 0; i < 8; i++) assert.equal((await wrong("t_doc", outsider)).status, 401);
    const locked = await right("t_doc", outsider);
    assert.equal(locked.status, 401, "even the right password waits while the lock lasts");
    assert.match(locked.json.error, /Çox sayda uğursuz cəhd/);
    const own = await right("t_doc", colleague);
    assert.equal(own.status, 200, "the employee himself is not locked out by a stranger");
    // the same address can still try another name
    assert.equal((await right("t_scale", outsider)).status, 200);
  });

  test("the counters: lock after 8, expiry after the lock time, a right password clears the pair, one address trying many names is limited", () => {
    const { loginLocked, noteLoginFailure, clearLoginFailures, MAX_FAILURES, MAX_FAILURES_PER_ADDRESS, LOCK_MS } = authLib;
    const t0 = 1_000_000;
    for (let i = 0; i < MAX_FAILURES - 1; i++) noteLoginFailure("unit1", "1.1.1.1", t0 + i);
    assert.equal(loginLocked("unit1", "1.1.1.1", t0 + 10), false);
    noteLoginFailure("unit1", "1.1.1.1", t0 + 20);
    assert.equal(loginLocked("unit1", "1.1.1.1", t0 + 30), true);
    assert.equal(loginLocked("unit1", "2.2.2.2", t0 + 30), false);
    assert.equal(loginLocked("unit1", "1.1.1.1", t0 + 20 + LOCK_MS + 1), false);
    for (let i = 0; i < MAX_FAILURES - 1; i++) noteLoginFailure("unit2", "3.3.3.3", t0 + i);
    clearLoginFailures("unit2", "3.3.3.3");
    noteLoginFailure("unit2", "3.3.3.3", t0 + 50);
    assert.equal(loginLocked("unit2", "3.3.3.3", t0 + 60), false, "the count started again");
    for (let i = 0; i < MAX_FAILURES_PER_ADDRESS; i++) noteLoginFailure(`many${i}`, "4.4.4.4", t0 + i);
    assert.equal(loginLocked("another-name", "4.4.4.4", t0 + 100), true, "one address cannot guess endlessly across names");
    assert.equal(loginLocked("another-name", "5.5.5.5", t0 + 100), false);
  });
});

describe("directory read budgets", () => {
  test("fleet lists preserve nulls and trip times, without per-row database calls", async () => {
    const { companiesTable, driversTable, vehiclesTable } = await import("@workspace/db");
    const [owner] = await db.insert(companiesTable).values({ name: "Directory test" }).returning();
    const [driver] = await db.insert(driversTable).values({ fullName: "Demo Test", phone: "1234" }).returning();
    const [v] = await db.insert(vehiclesTable).values([
      { plateNumber: "90ZZ191", lastDriverId: driver!.id, ownerCompanyId: owner!.id },
      { plateNumber: "90ZZ192" }, { plateNumber: "90ZZ193", isActive: false },
    ]).returning();
    const at = new Date("2026-12-13T08:20:30Z");
    await db.insert(recordsTable).values({
      createdById: users.root.id, operationType: "scale", plateNumber: v!.plateNumber,
      vehicleId: v!.id, driverId: driver!.id, entryAt: at, direction: "in",
    });
    async function list(path: string) {
      let reads = 0;
      const acquired = () => { reads++; };
      pool.on("acquire", acquired);
      try {
        const r = await call("GET", "/api/" + path, { as: "root" });
        assert.equal(r.status, 200, r.text);
        assert.equal(reads, 2, path + " needs one live session check and one data query");
        return r.json;
      } finally {
        pool.off("acquire", acquired);
      }
    }
    const vehicles = await list("vehicles?q=90-ZZ-19");
    assert.equal(vehicles.length, 2);
    assert.deepEqual(vehicles.map((row: any) => [row.plateNumber, row.ownerCompanyName, row.lastDriverName, row.tripCount, row.lastTripAt]), [
      ["90ZZ191", owner!.name, driver!.fullName, 1, at.toISOString()],
      ["90ZZ192", null, null, 0, null],
    ]);
    const [d] = await list("drivers?q=Demo");
    assert.deepEqual([d.id, d.tripCount, d.lastTripAt], [driver!.id, 1, at.toISOString()]);
    assert.ok((await list("users")).some((u: any) => u.id === users.root.id));
    await list("users/bot-numbers");
  });
});
