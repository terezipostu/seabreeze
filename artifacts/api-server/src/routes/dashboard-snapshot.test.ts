import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import bcrypt from "bcryptjs";
import cookieParser from "cookie-parser";
import express from "express";
import { eq, sql } from "drizzle-orm";
import { CreateRecordResponse, GetDailyDigestResponse, GetScaleReportResponse } from "@workspace/api-zod";
import { bakuDateString } from "../lib/time";
import { prepareTestDatabase } from "@workspace/db/testing";

process.env.DATABASE_URL = await prepareTestDatabase({ label: "dashboard_snapshot" });
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.SESSION_SECRET = randomBytes(24).toString("hex");
process.env.SEABREEZE_ENTRY_READS = "0";

const {
  db, pool, usersTable, sessionsTable, recordsTable, recordLinesTable, userDevicesTable, botNumbersTable,
} = await import("@workspace/db");
const { default: app } = await import("../app");
const date = bakuDateString(new Date());
const range = `dateFrom=${date}&dateTo=${date}`;
const shift = `/dashboard/shift?${range}`;
const scale = `/dashboard/summary?${range}`;
const construction = `/dashboard/construction?${range}`;
const cargo = `/cargo/overview?${range}&page=1`;
const identities = {
  root: "super_admin", admin: "admin", boss: "manager", director: "top_manager", excel: "op_excel", first: "op_1c", second: "op_1c", store: "site_storekeeper",
} as const;
type Account = keyof typeof identities;
const cookies = new Map<Account, string>();
const ids = new Map<Account, number>();
let server: Server;
let base: string;
let reads = 0;

before(async () => {
  // Exercise the optional registration path with real HTTP permissions.
  await pool.query(readFileSync(new URL("../../../../local/registration-guard.sql", import.meta.url), "utf8"));
  process.env.SEABREEZE_REGISTRATION_GUARD = "1";
  const password = randomBytes(16).toString("hex");
  const passwordHash = await bcrypt.hash(password, 4);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  for (const name of Object.keys(identities) as Account[]) {
    const username = `snap_${name}`;
    const [user] = await db.insert(usersTable).values({
      username, fullName: name, role: identities[name], passwordHash, deviceApproval: name === "second",
    }).returning();
    ids.set(name, user!.id);
    const res = await fetch(base + "/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }),
    });
    await res.text();
    assert.equal(res.status, 200, name);
    cookies.set(name, res.headers.getSetCookie().map(v => v.split(";")[0]).join("; "));
  }

  const createdAt = new Date(`${date}T10:00:00Z`);
  const records = await db.insert(recordsTable).values((["first", "second"] as const).map((name, i) => ({
    operationType: "scale" as const, plateNumber: `TEST${i}`, netKg: 1000 + i,
    createdById: ids.get(name)!, createdAt, entryAt: createdAt,
  }))).returning();
  await db.insert(recordLinesTable).values({ recordId: records[0]!.id, productName: "Qum", quantity: 1, unit: "ton" });
  await pool.query(`with cargo as (
      insert into warehouse_cargo(number,origin,direction,created_at) values (1,'panel','incoming',$1) returning id
    ) insert into warehouse_cargo_records(cargo_id,record_id) select id,$2 from cargo`,
    [createdAt, records[0]!.id]);
  await pool.query(`insert into hauling_operations(primary_kind,primary_id,day,plate_number,plate_normalized,
    point_name,point_ext_id,unit_name,quantity,trips,has_excel)
    values ('excel',1,$1,'TEST0','TEST0','A','p1','m3',2.5,1,true)`, [date]);
  pool.on("acquire", () => { reads++; });
});

after(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  await pool.end();
});

async function get(path: string, cookie: string, enabled = true, headers: Record<string, string> = {}) {
  process.env.SEABREEZE_QUERY_SNAPSHOT = enabled ? "1" : "0";
  const start = reads;
  const response = await fetch(base + path, { headers: { cookie, ...headers } });
  const body = await response.json();
  return { status: response.status, body, queries: reads - start, cache: response.headers.get("cache-control") };
}

async function compare(path: string, account: Account, single = true) {
  const cookie = cookies.get(account)!;
  const normal = await get(path, cookie, false);
  const combined = await get(path, cookie);
  assert.equal(normal.status, 200, path);
  assert.equal(combined.status, normal.status, path);
  assert.deepEqual(combined.body, normal.body, path);
  assert.ok(normal.queries > 1, path);
  assert.equal(combined.queries, single ? 1 : normal.queries, path);
  return combined.body;
}

test("one live session read returns the same complete dashboards and linked records", async () => {
  const body = await compare(scale, "root") as { recordsToday: number };
  assert.equal(body.recordsToday, 2);
  await compare(`/hauling/dashboard?date=${date}`, "root");
  await compare(`/hauling/dashboard?${range}`, "root");
  await compare(cargo, "root");
  await compare(cargo + "&direction=incoming", "store");
});

test("annual point shifts and paged receipts share one authorized read, including ambiguous imports", async () => {
  const year = "dateFrom=2025-01-01&dateTo=2025-12-31";
  const activity = `/hauling/point-shift-activity?${year}`;
  const details = `/hauling/point-shift-receipts?${year}&part=total&pointKey=`;
  await pool.query(`
    insert into hauling_points(ext_id,name) values ('a','Ada'),('x','Twin'),('y','Twin');
    insert into hauling_operations(primary_kind,primary_id,day,unloaded_at,point_ext_id,point_name,
      plate_number,plate_normalized,unit_name,quantity,trips,has_excel)
    values
      ('excel',2,'2025-01-01','2025-01-01 08:00+04','a',null,'A-1','A1','m3',1.25,2,true),
      ('excel',3,'2025-12-31','2025-12-31 18:00+04',null,'Ada','A1','A1',null,3,1,true),
      ('excel',4,'2025-12-31','2025-12-31 23:59+04',null,'Twin','B','B','t',4,5,true),
      ('excel',5,'2025-12-31','2025-12-31 23:59+04',null,null,'C','C','t',2,1,true),
      ('excel',6,'2025-12-31',null,null,'Ada','D','D','t',6,2,true)`);
  try {
    // One operation has two matching contractors and both source flags.
    await pool.query(`update hauling_operations set has_live=true, contractor_names=array['A, B','Qala']
      where primary_kind='excel' and primary_id=4`);
    const receipts = `/hauling/receipts?${year}&point=Ada&point=Twin&point=Ada&source=excel&source=live`;
    const filtered = await get(receipts, cookies.get("root")!);
    assert.equal(filtered.status, 200);
    const { total, trips } = filtered.body as { total: number; trips: number };
    assert.deepEqual([total, trips], [3, 8]);
    const shared = await get(receipts + "&contractor=A%2C%20B&contractor=Qala", cookies.get("root")!);
    assert.equal((shared.body as { trips: number }).trips, 5);
    const isolated = await get(receipts + "&contractor=A%2C%20B&contractor=Unknown", cookies.get("root")!);
    assert.equal((isolated.body as { trips: number }).trips, 5);
    assert.equal((await get(receipts + "&source=invalid", cookies.get("root")!)).status, 400);
    assert.equal((await compare(details + "id:a&filterSource=excel&filterSource=live", "boss") as { trips: number }).trips, 3);
    const gaps = "2024-12-31:2024-12-31,2025-12-31:2025-12-31";
    const periods = `dateFrom=2024-12-31&dateTo=2025-12-31&dateRanges=${encodeURIComponent(gaps)}`;
    const days = await compare(`/hauling/point-shift-activity?${periods}`, "boss") as {
      dateRanges: string; points: { key: string; total: { trips: number } }[];
    };
    assert.equal(days.dateRanges, gaps);
    assert.equal(days.points.find(p => p.key === "id:a")!.total.trips, 1);
    const drill = await compare(`/hauling/point-shift-receipts?${periods}&part=total&pointKey=id:a`, "boss");
    assert.equal((drill as { trips: number }).trips, 1);
    const dash = await compare(`/hauling/dashboard?${periods}&point=Ada&point=Twin`, "boss");
    assert.equal((dash as { unloads: number }).unloads, 8);
    for (const invalid of ["bad", "2025-01-01:2025-02-30,2025-12-31:2025-12-31", "2025-01-01:2025-11-01,2025-10-01:2025-12-31"]) {
      assert.equal((await get(activity + "&dateRanges=" + invalid, cookies.get("boss")!)).status, 400);
    }
    const data = await compare(activity, "boss") as { points: { key: string; total: { trips: number } }[] };
    assert.equal(data.points.find(p => p.key === "id:a")!.total.trips, 3);
    for (const account of ["boss", "director"] as const) {
      const result = await compare(details + "id:a&pageSize=1&filterPoint=Ada", account) as {
        total: number; trips: number; vehicles: number; items: { unloadedAt: string }[];
      };
      assert.deepEqual([result.total, result.trips, result.vehicles], [2, 3, 1]);
      assert.equal(result.items[0]!.unloadedAt, "2025-12-31T14:00:00.000Z");
      const last = await compare(details + "id:a&page=3&pageSize=1", account);
      assert.deepEqual(last, { ...result, page: 3, items: [] });
    }
    for (const [key, trips] of [["id:x",0],["name:Twin",5],["name:Ada",0],["name:",1]] as const) {
      assert.equal((await compare(details + key, "boss") as { trips: number }).trips, trips);
    }
    const cookie = cookies.get("boss")!;
    for (const suffix of ["&page=0", "&filterTime=24:00", "&pageSize=101", "&part=open"]) {
      const invalid = await get(details + "id:a" + suffix, cookie);
      assert.equal(invalid.status, 400);
      assert.equal(invalid.queries, 1);
    }
    assert.match((await get(details + "id:a", cookie)).cache ?? "", /private, no-store/);
    assert.equal((await get(details + "id:a", "")).status, 401);
    assert.equal((await get(details + "id:a", cookies.get("root")!)).status, 403);
    assert.equal((await get(activity, cookies.get("store")!)).status, 403);
  } finally {
    await pool.query("delete from hauling_operations where primary_kind='excel' and primary_id between 2 and 6");
    await pool.query("delete from hauling_points where ext_id in ('a','x','y')");
  }
});

test("each operator sees just their own shift, including device-bound sessions", async () => {
  for (const [i, name] of (["first", "second"] as const).entries()) {
    const body = await compare(shift, name) as {
      recordsCount: number; netKg: number; openTrips: number; recentRecords: { plateNumber: string }[];
    };
    assert.equal(body.recordsCount, 1);
    assert.equal(body.netKg, 1000 + i);
    assert.equal(body.openTrips, 1);
    assert.deepEqual(body.recentRecords.map(r => r.plateNumber), [`TEST${i}`]);
  }
});

test("each prepared entry dashboard uses one checkout and matches the independent reads", async () => {
  const { entrySummaries } = await import("./entry-summary");
  const original = process.env.SEABREEZE_QUERY_SNAPSHOT;
  try {
    for (const [account, hint] of [
      ["root", "picker"], ["boss", "hauling"], ["director", "scale"], ["first", "scale"], ["second", "scale"], ["store", "warehouse"],
    ] as const) {
      const [user] = await db.select().from(usersTable).where(eq(usersTable.id, ids.get(account)!));
      const tasks = entrySummaries(user!, hint, new Date());
      assert.ok(tasks.length, account);
      for (const task of tasks) {
        process.env.SEABREEZE_QUERY_SNAPSHOT = "0";
        const expected = await task.run();
        process.env.SEABREEZE_QUERY_SNAPSHOT = "1";
        const start = reads;
        assert.deepEqual(await task.run(), expected, account);
        assert.equal(reads - start, 1, account);
      }
    }
  } finally {
    if (original === undefined) delete process.env.SEABREEZE_QUERY_SNAPSHOT;
    else process.env.SEABREEZE_QUERY_SNAPSHOT = original;
  }
});

test("later pages, transport filters and implicit shifts keep their regular reads", async () => {
  await compare(`/cargo/overview?${range}&page=2`, "root", false);
  await compare(`/hauling/dashboard?${range}&transportType=Qum`, "root", false);
  await compare("/dashboard/shift", "first", false);
  assert.equal((await get("/dashboard/summary?dateFrom=2026-11-22&dateTo=2026-11-21", cookies.get("root")!)).status, 400);
});

test("a matching prepared dashboard is consumed once and the next request reads live data", async () => {
  const { prepareSummary } = await import("../lib/shared-read");
  const { scaleSummary } = await import("./dashboard");
  const [session] = await db.select().from(sessionsTable).where(eq(sessionsTable.userId, ids.get("root")!));
  const task = scaleSummary("super_admin", date, date);
  const expected = await task.run();
  prepareSummary(session!.id, { key: task.key, run: async () => ({ ...expected, recordsToday: 123 }) });
  const cookie = cookies.get("root")!;
  const prepared = await get(scale, cookie);
  assert.equal(prepared.queries, 1);
  assert.equal((prepared.body as { recordsToday: number }).recordsToday, 123);
  const next = await get(scale, cookie);
  assert.equal(next.queries, 1);
  assert.equal((next.body as { recordsToday: number }).recordsToday, 2);
});

async function restore(account: Account, hint: string, language = "az", cookie = cookies.get(account)!, version = "1") {
  process.env.SEABREEZE_ENTRY_READS = "1";
  try {
    return await get("/auth/me", cookie, true, {
      "X-SB-Start": hint, "X-SB-Overview": version, "X-Language": language,
    });
  } finally {
    process.env.SEABREEZE_ENTRY_READS = "0";
  }
}

test("opt-in restore matches separate localized GETs for each permission and period", async () => {
  for (const [account, hint, kind, path] of [
    ["root", "scale", "scale", scale],
    ["boss", "scale", "construction", construction],
    ["director", "scale", "construction", construction],
    ["first", "scale", "shift", shift],
    ["second", "scale", "shift", shift],
    ["root", "hauling", "hauling", "/hauling/dashboard"],
    ["boss", "hauling", "hauling", `/hauling/dashboard?${range}`],
    ["store", "warehouse", "warehouse", cargo],
  ] as const) {
    const cookie = cookies.get(account)!;
    const plain = await get("/auth/me", cookie);
    assert.equal(plain.status, 200);
    assert.ok(!("firstDashboard" in (plain.body as object)));
    for (const language of ["az", "ru"]) {
      const direct = await get(path, cookie, false, { "X-Language": language });
      assert.equal(direct.status, 200);
      const result = await restore(account, hint, language);
      assert.equal(result.status, 200);
      assert.equal(result.cache, "private, no-store");
      assert.equal(result.queries, 1, hint);
      assert.deepEqual(result.body, {
        ...(plain.body as object), firstDashboard: { kind, day: date, language, data: direct.body },
      });
    }
  }
});

test("a hint cannot choose an unauthorized department, arbitrary path, date or account", async () => {
  for (const hint of ["hauling", "warehouse", "/dashboard/summary", "scale?date=2020-01-01", "transport"]) {
    const result = await restore("first", hint);
    assert.equal(result.status, 200);
    assert.ok(!("firstDashboard" in (result.body as object)));
  }
  const lost = cookies.get("second")!.split("; ").filter(c => !c.startsWith("sb_device=")).join("; ");
  assert.equal((await restore("second", "scale", "az", lost)).status, 401);
  assert.equal((await restore("root", "scale", "az", "")).status, 401);
  const disabled = await get("/auth/me", cookies.get("root")!, true, { "X-SB-Start": "scale", "X-SB-Overview": "1" });
  assert.ok(!("firstDashboard" in (disabled.body as object)));
});

test("a failed optional projection retries only the session and still enforces device approval", async () => {
  const { attachUser, requireAuth } = await import("../lib/auth");
  const isolated = express();
  isolated.use(cookieParser(process.env.SESSION_SECRET));
  isolated.use(attachUser(() => ({
    permissions: ["dashboard.shift"],
    query: {
      expression: sql`(select 1 / 0)`,
      decode: () => assert.fail("unavailable projection"),
      run: async () => assert.fail("no ordinary dashboard in the session retry"),
    },
  })));
  isolated.get("/api/auth/me", requireAuth, (req, res) => {
    res.json({ user: req.user!.id, extra: !!res.locals.summary });
  });
  const listener = isolated.listen(0, "127.0.0.1");
  await once(listener, "listening");
  try {
    const url = `http://127.0.0.1:${(listener.address() as AddressInfo).port}/api/auth/me`;
    const cookie = cookies.get("second")!;
    const before = reads;
    const result = await fetch(url, { headers: { cookie } });
    assert.deepEqual(await result.json(), { user: ids.get("second"), extra: false });
    assert.equal(reads - before, 2);
    const lost = cookie.split("; ").filter(c => !c.startsWith("sb_device=")).join("; ");
    const denied = await fetch(url, { headers: { cookie: lost } });
    assert.equal(denied.status, 401);
    await denied.text();
  } finally {
    await new Promise<void>(resolve => listener.close(() => resolve()));
  }
});

test("sidebar counters and on-site records obey the same per-account permissions in one read", async () => {
  await pool.query(`insert into correction_requests(record_id, field, reason, requested_by_id)
    select id, 'netKg', 'test', created_by_id from records where plate_number = 'TEST0'`);
  for (const [account, count] of [
    ["root", 1], ["first", 1], ["second", 0], ["excel", 0], ["boss", null],
  ] as const) {
    const nav = await compare("/dashboard/navigation", account) as { corrections: number | null; devices: number | null };
    assert.equal(nav.corrections, count, account);
    if (account !== "root") assert.equal(nav.devices, null, account);
    const onSite = await compare("/records/on-site", account) as unknown[];
    assert.equal(onSite.length, account === "excel" ? 0 : 2, account);
  }
  await compare("/hauling/match-reviews/count", "root");
  for (const path of ["/dashboard/navigation", "/records/on-site", "/hauling/match-reviews/count"]) {
    assert.equal((await get(path, "")).status, 401);
    assert.equal((await get(path, cookies.get("store")!)).status, 403);
  }
  assert.equal((await get("/hauling/match-reviews/count", cookies.get("boss")!)).status, 403);
});

test("one authorized record read includes lines, scoped history, requests, cargo, readings and prints", async () => {
  const { rows: [record] } = await pool.query("select id from records where plate_number = 'TEST0'");
  const path = "/records/" + record.id;
  const id = record.id;
  await pool.query(`insert into correction_requests(record_id, field, reason, requested_by_id)
    select id, 'projectName', 'test', created_by_id from records where id = $1`, [id]);
  await pool.query(`insert into record_versions (record_id, version, change_type, changed_by_name)
    values ($1, 1, 'create', 'test')`, [id]);
  await pool.query(`insert into scale_readings(record_id, kind, kg, read_at, operator_name, raw_hex, client_key)
    values ($1, 'gross', 2000, now(), 'test', '0102', 'test-snapshot')`, [id]);
  await pool.query(`insert into receipt_prints(record_id, printed_by_name) values ($1, 'test')`, [id]);
  for (const role of ["root", "boss", "first"] as const) {
    const result = await compare(path, role) as {
      lines: { productName: string }[]; history: unknown[]; readings: { rawHex: string | null }[];
      cargo: { number: number }; correctionRequests: { requestedByName: string }[]; receiptPrints: unknown[];
    };
    assert.equal(result.lines[0]?.productName, "Qum");
    assert.equal(result.history.length, role === "first" ? 0 : 1);
    assert.equal(result.readings[0]?.rawHex, role === "root" ? "0102" : null);
    assert.equal(result.cargo.number, 1);
    assert.equal(result.correctionRequests[0]?.requestedByName, "first");
    assert.equal(result.receiptPrints.length, 1);
  }
  assert.equal((await get(path, cookies.get("excel")!)).status, 404);
  assert.equal((await get(path, cookies.get("store")!)).status, 403);
  assert.equal((await get(path, "")).status, 401);
});

test("an early chooser shares one statement and returns only the live account's default dashboards", async () => {
  for (const [account, paths] of [
    ["root", { scale, hauling: "/hauling/dashboard", warehouse: cargo }],
    ["boss", { construction, hauling: `/hauling/dashboard?${range}`, warehouse: cargo }],
    ["second", { shift }],
    ["store", { warehouse: cargo }],
  ] as const) {
    const cookie = cookies.get(account)!;
    const plain = await get("/auth/me", cookie);
    for (const language of ["az", "ru"]) {
      const dashboardChoices = [];
      for (const [kind, path] of Object.entries(paths)) {
        const direct = await get(path, cookie, false, { "X-Language": language });
        assert.equal(direct.status, 200);
        dashboardChoices.push({ kind, day: date, language, data: direct.body });
      }
      for (const hint of ["picker", "scale", "hauling", "transport", "warehouse"]) {
        const reply = await restore(account, hint, language, cookie, "2");
        assert.equal(reply.queries, 1);
        assert.equal(reply.cache, "private, no-store");
        assert.deepEqual(reply.body, { ...(plain.body as object), dashboardChoices });
      }
    }
  }
  const lost = cookies.get("second")!.split("; ").filter(c => !c.startsWith("sb_device=")).join("; ");
  assert.equal((await restore("second", "picker", "az", lost, "2")).status, 401);
  const bad = await restore("root", "warehouse?page=2", "az", undefined, "2");
  assert.ok(!("dashboardChoices" in (bad.body as object)));
  process.env.SEABREEZE_SESSION_CHOICES = "0";
  try {
    const result = await restore("root", "warehouse", "az", undefined, "2");
    assert.deepEqual((result.body as { dashboardChoices: { kind: string }[] }).dashboardChoices.map(v => v.kind), ["warehouse"]);
  } finally { delete process.env.SEABREEZE_SESSION_CHOICES; }
});

test("the hauling status checks live access and returns only the public state in the session read", async () => {
  const path = "/hauling/status";
  const saved = { DASINMA_API_KEY: process.env.DASINMA_API_KEY, DASINMA_API_BASE_URL: process.env.DASINMA_API_BASE_URL };
  try {
    delete process.env.DASINMA_API_KEY;
    const disabled = await get(path, cookies.get("root")!);
    assert.deepEqual(disabled.body, { state: "not_configured" });
    assert.equal(disabled.queries, 1);
    process.env.DASINMA_API_KEY = "local-test";
    process.env.DASINMA_API_BASE_URL = "https://example.invalid";
    await pool.query("delete from hauling_integration where id = 1");
    assert.equal((await get(path, "")).status, 401);
    assert.equal((await get(path, cookies.get("store")!)).status, 403);
    assert.equal((await pool.query("select 1 from hauling_integration where id = 1")).rowCount, 0);
    assert.deepEqual((await get(path, cookies.get("root")!)).body, { state: "pending" });
    assert.deepEqual(await compare(path, "root"), { state: "pending" });
    await pool.query("update hauling_integration set last_success_at = now() where id = 1");
    assert.deepEqual(await compare(path, "root"), { state: "ok" });
    await pool.query("update hauling_integration set consecutive_failures = 2 where id = 1");
    assert.deepEqual(await compare(path, "root"), { state: "error" });
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("fleet and catalog lists keep scope, filters, inactive rows, dates and usage counts in one trip", async () => {
  await pool.query(`
    insert into companies(name,is_active) values ('Demo',true),('Hidden',false);
    insert into products(name,is_active) values ('Qum',true),('Hidden',false);
    insert into projects(name,is_active) values ('Project',true),('Hidden',false);
    insert into drivers(full_name,phone) values ('Driver 1','demo111'),('Driver 2','demo222');
    insert into vehicles(plate_number,owner_company_id,last_driver_id)
      select '90XX123',c.id,d.id from companies c,drivers d where c.name = 'Demo' and d.phone = 'demo111';
    update records set vehicle_id = (select id from vehicles where plate_number = '90XX123'),
      driver_id = (select id from drivers where phone = 'demo111'), project_id = (select id from projects where name='Project'),
      sender_company_id = (select id from companies where name = 'Demo') where plate_number='TEST0';
    update record_lines set product_id = (select id from products where name = 'Qum') where product_name = 'Qum';
  `);
  for (const [path, filter] of [
    ["/vehicles", "90-XX-123"], ["/drivers", "111"], ["/companies", "Demo"],
    ["/products", "Qum"], ["/projects", "Project"],
  ] as const) {
    await compare(path, "root");
    const fleet = path === "/drivers" || path === "/vehicles";
    const matches = await compare(path + "?q=" + filter, path === "/vehicles" ? "admin" : "first") as Record<string, unknown>[];
    assert.equal(matches.length, 1, path);
    if (fleet) {
      for (const operator of ["first", "excel"] as const) {
        for (const enabled of [true, false]) {
          assert.equal((await get(path, cookies.get(operator)!, enabled)).status, path === "/drivers" ? 200 : 403);
          assert.equal((await get(path + "/" + matches[0]!.id, cookies.get(operator)!, enabled)).status, 403);
        }
      }
      assert.equal(matches[0]!.tripCount, 1);
      assert.ok(matches[0]!.lastTripAt);
    } else {
      assert.equal(matches[0]!.usageCount, 1);
      const inactive = await compare(path + "?q=Hidden&includeInactive=true", "root") as unknown[];
      assert.equal(inactive.length, 1);
    }
    assert.deepEqual(await compare(path + "?q=no-match-123456", "root"), []);
    assert.equal((await get(path, cookies.get("store")!)).status, 403);
    assert.equal((await get(path, "")).status, 401);
  }
  for (const account of ["first", "excel"] as const) {
    const cookie = cookies.get(account)!;
    await compare("/drivers?q=111", account);
    for (const enabled of [true, false]) {
      assert.equal((await get("/bot/archive", cookie, enabled)).status, 403, account);
      assert.equal((await get("/vehicles/lookup?plate=90XX123", cookie, enabled)).status, 200);
    }
  }
});

test("construction dashboard scopes every figure and counts a mixed ticket only once", async () => {
  const { projectsTable } = await import("@workspace/db");
  const [current] = await db.insert(projectsTable).values({ name: "BUSINESS  DISTRICT" }).returning();
  const entryAt = new Date("2025-03-09T09:00:00+04:00");
  const base = { operationType: "scale" as const, entryAt, createdById: ids.get("first")!,
    plateNumber: "SCOPE", weightSource: "scale" as const, netKg: 900 };
  const [mixed, linked] = await db.insert(recordsTable).values([
    { ...base, projectName: " Caspian Mayer ", operationType: "invoice", weightSource: "document",
      documentWeightKg: 1100, exitAt: entryAt },
    { ...base, projectName: "Old name", projectId: current!.id },
    { ...base, projectName: "Busines District", exitAt: entryAt, entryAt: new Date("2025-03-08T23:56:00+04:00") },
    { ...base, projectName: "Villa 204" },
    { ...base, projectName: "Miami Residence" },
    { ...base, projectName: "Miami Residence (SeaBreeze Construction)", exitAt: entryAt },
    { ...base, projectName: "Prime Residence 20" },
    { ...base, projectName: "CaspiMayr", status: "cancelled" },
    { ...base, projectName: "CaspiMayr", origin: "historical_excel", exitAt: entryAt },
  ]).returning();
  await db.insert(recordLinesTable).values([
    { recordId: mixed!.id, productName: "Beton", documentWeightKg: 300, quantity: 1.25, unit: "m3" },
    { recordId: mixed!.id, productName: "Qum", documentWeightKg: 700, quantity: 7, unit: "sack" },
    { recordId: mixed!.id, productName: "Qum", documentWeightKg: 100, quantity: 1, unit: "sack" },
    { recordId: linked!.id, productName: "A" },
    { recordId: linked!.id, productName: "B" },
  ]);
  const path = "/dashboard/construction?dateFrom=2025-03-09&dateTo=2025-03-09";
  const data = await compare(path, "boss") as { rows: import("@workspace/scale").ConstructionGroup[] };
  assert.deepEqual(await compare(path, "director"), data);
  assert.deepEqual(data.rows.map(g => [g.project, g.entries, g.exits, g.onSite, g.scaleKg, g.documentKg]), [
    [20, 2, 1, 1, 1800, 0],
    [33, 1, 1, 0, 0, 0],
    [33, 1, 1, 0, 0, 1100],
    [63, 0, 1, 0, 0, 0],
    [63, 1, 0, 1, 900, 0],
  ]);
  assert.deepEqual(data.rows[2]!.materials.map(m => [m.name, m.documentKg]), [["Beton", 300], ["Qum", 800]]);
  assert.deepEqual(data.rows[2]!.materials.map(m => m.quantities), [{ m3: 1.25 }, { sack: 8 }]);
  assert.deepEqual(data.rows[4]!.materials.map(m => m.scaleKg), [0, 0]);
  assert.equal((await get(path, "")).status, 401);
  for (const account of ["root", "first", "store"] as const) {
    assert.equal((await get(path, cookies.get(account)!)).status, 403);
  }
  assert.equal((await get("/dashboard/construction?dateFrom=2025-03-09&dateTo=2025-03-08", cookies.get("boss")!)).status, 400);
});

test("all 72 approved names occupy distinct slots, even for an imported date without clock times", async () => {
  const { CONSTRUCTION_PROJECTS } = await import("@workspace/scale");
  const day = "2024-01-22";
  await db.insert(recordsTable).values(CONSTRUCTION_PROJECTS.map((projectName, i) => ({
    origin: "historical_excel" as const, operationType: "invoice" as const, projectName,
    operationDate: new Date(day + "T00:00:00+04:00"), plateNumber: "SITE-" + i,
  })));
  const path = "/dashboard/construction?dateFrom=" + day + "&dateTo=" + day;
  const data = await compare(path, "boss") as { rows: import("@workspace/scale").ConstructionGroup[] };
  assert.deepEqual(data.rows.filter(row => row.records).map(row => [row.project, row.records, row.entries, row.exits]),
    CONSTRUCTION_PROJECTS.map((_, i) => [i + 1, 1, 0, 0]));
});

test("both leadership views merge Skyline aliases, preserving units and counting each visit only once", async () => {
  const { projectsTable } = await import("@workspace/db");
  const [merged, prior] = await db.insert(projectsTable).values([
    { name: "Skyline" }, { name: "Sky Line", isActive: false },
  ]).returning();
  const day = "2025-03-10";
  const when = new Date(day + "T09:00:00+04:00");
  const ticket = { operationType: "invoice" as const, projectName: "Skyline", createdById: ids.get("excel")!,
    plateNumber: "QTY", entryAt: when, exitAt: when };
  const [current, cancelled, previous, historical, linked, surviving] = await db.insert(recordsTable).values([
    ticket, { ...ticket, status: "cancelled" }, { ...ticket, entryAt: new Date("2025-03-09T23:58:00+04:00") },
    { ...ticket, projectName: " SKY\u00a0\u00a0LİNE ", origin: "historical_excel", entryAt: null },
    { ...ticket, projectName: "before merge", projectId: prior!.id, documentWeightKg: 800 },
    { ...ticket, projectName: "Sky Line", projectId: merged!.id, documentWeightKg: 500 },
    { ...ticket, projectName: "Skyline 2" },
    { ...ticket, projectName: "Sky Park" },
  ]).returning();
  const line = { productName: "Şnek", recordId: current!.id };
  await db.insert(recordLinesTable).values([
    { ...line, quantity: 6, unit: "pcs" }, { ...line, quantity: 4, unit: "pcs" },
    { ...line, quantity: 2.5, unit: "m" },
    { ...line, recordId: cancelled!.id, quantity: 90, unit: "pcs" },
    { ...line, recordId: previous!.id, quantity: 80, unit: "m" },
    { ...line, recordId: historical!.id, quantity: 11, unit: "pcs" },
    { ...line, recordId: linked!.id, quantity: 2, unit: "m" },
    { ...line, recordId: surviving!.id, quantity: 4, unit: "m" },
  ]);
  const path = "/dashboard/construction?dateFrom=" + day + "&dateTo=" + day;
  for (const account of ["boss", "director"] as const) {
    const result = await compare(path, account) as { rows: import("@workspace/scale").ConstructionGroup[] };
    const groups = result.rows.filter(row => row.project === 15);
    assert.equal(groups.length, 1);
    const row = groups[0]!;
    assert.deepEqual([row.records, row.entries, row.exits, row.documents, row.scaleKg, row.documentKg], [4, 3, 5, 3, 0, 1300]);
    assert.deepEqual(row.materials, [{ name: "Şnek", scaleKg: 0, documentKg: 1300, quantities: { pcs: 21, m: 8.5 } }]);
    assert.equal(result.rows.filter(row => row.project === 16).length, 1);
  }
});

test("leadership home resolves old spellings once while both scale reports include every project", async () => {
  const { projectsTable } = await import("@workspace/db");
  const [legacy] = await db.insert(projectsTable).values({ name: "Casino" }).returning();
  const day = "2025-03-12";
  const dates = "dateFrom=" + day + "&dateTo=" + day;
  const entryAt = new Date(day + "T10:00:00+04:00");
  const exitAt = new Date(day + "T11:00:00+04:00");
  const ticket = { operationType: "scale" as const, entryAt, exitAt, createdById: ids.get("first")!,
    plateNumber: "LEAD", weightSource: "scale" as const, netKg: 800 };
  await db.insert(recordsTable).values([
    { ...ticket, projectName: "old", projectId: legacy!.id },
    { ...ticket, projectName: "  KAZİNO  " },
    { ...ticket, projectName: "Halfmoon Casino" },
    { ...ticket, projectName: "Royale Cas" },
    { ...ticket, projectName: "Royale Casnio" },
    { ...ticket, projectName: "Caspi Mayr" },
    { ...ticket, projectName: "Caspian Mayer" },
    { ...ticket, projectName: "Villa 204" },
    { ...ticket, projectName: "Rixos" },
    { ...ticket, projectName: "Park Residence 40" },
    { ...ticket, projectName: null },
    { ...ticket, projectName: "Casino", status: "cancelled" },
    { ...ticket, projectName: "Casino", entryAt: new Date("2025-03-11T23:00:00+04:00") },
    { ...ticket, projectName: "Villa 204", entryAt: new Date("2025-03-11T23:50:00+04:00") },
  ]);
  for (const account of ["boss", "director"] as const) {
    const home = await compare("/dashboard/construction?" + dates, account) as { rows: import("@workspace/scale").ConstructionGroup[] };
    const groups = home.rows.filter(g => g.entries || g.exits);
    assert.deepEqual(groups.map(g => [g.project, g.entries, g.exits, g.scaleKg]), [[2, 4, 5, 3200], [7, 1, 1, 800], [33, 2, 2, 1600]]);
    const cookie = cookies.get(account)!;
    const report = await get("/reports/scale?kind=period&" + dates, cookie);
    assert.equal(report.status, 200);
    const { totals } = GetScaleReportResponse.parse(report.body);
    assert.equal(totals.entries, 11);
    assert.equal(totals.exits, 13);
    assert.equal(totals.cancelled, 1);
    const daily = await get("/reports/daily?scope=scale&date=" + day, cookie);
    assert.equal(daily.status, 200);
    const digest = GetDailyDigestResponse.parse(daily.body);
    assert.equal(digest.scale?.total.entries, 11);
    assert.equal(digest.scale?.total.exits, 13);
    assert.equal(digest.hauling, null);
  }
});

test("operator posts a short project name and both leadership accounts read the canonical project", async t => {
  const stream = await fetch(base + "/live/changes", {
    headers: { cookie: cookies.get("boss")!, Accept: "text/event-stream" },
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(stream.status, 200);
  const reader = stream.body!.getReader();
  t.after(() => reader.cancel());
  const nextEvent = async () => new TextDecoder().decode((await reader.read()).value);
  assert.match(await nextEvent(), /data: ready/);
  const { projectsTable } = await import("@workspace/db");
  const [canonical] = await db.insert(projectsTable).values({ name: "Royale Casino" }).returning();
  const [alias] = await db.insert(projectsTable).values({ name: "Kazino" }).returning();
  const input = { operationType: "invoice", direction: "in", entryAt: new Date().toISOString(), plateNumber: "10-AA-013",
    driverName: "Test", senderCompanyName: "Test MMC", receiverCompanyName: "SeaBreeze Construction",
    lines: [{ productName: "Kabel", quantity: 300, unit: "m" }] };
  for (const [i, project] of [{ projectName: "Casino" }, { projectName: "Kazino", projectId: alias!.id },
    { projectName: "Caspian Mayer" }, { projectName: "Villa 204" }].entries()) {
    const res = await fetch(base + "/records", { method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookies.get("excel")! },
      body: JSON.stringify({ ...input, ...project, documentNo: "SHORT-" + i }) });
    const json = await res.json();
    assert.equal(res.status, 201, JSON.stringify(json));
    const body = CreateRecordResponse.parse(json);
    assert.equal(body.projectName, ["Royale Casino", "Royale Casino", "Caspian Mayr", "Villa 204"][i]);
    if (i < 2) assert.equal(body.projectId, canonical!.id);
    if (i === 0) assert.match(await nextEvent(), /data: scale(?:,|\n)/);
  }
  const dates = range;
  for (const account of ["boss", "director"] as const) {
    const { rows } = (await get("/dashboard/construction?" + dates, cookies.get(account)!)).body as {
      rows: import("@workspace/scale").ConstructionGroup[];
    };
    assert.deepEqual(rows.filter(g => g.entries).map(g => [g.project, g.entries]), [[2, 2], [33, 1]]);
    assert.deepEqual(rows.filter(g => g.entries).map(g => g.materials[0]?.quantities), [{ m: 600 }, { m: 300 }]);
    const report = await get("/reports/scale?kind=project&operationType=invoice&" + dates, cookies.get(account)!);
    const byProject = GetScaleReportResponse.parse(report.body);
    assert.equal(byProject.totals.records, 4);
    assert.deepEqual(byProject.rows.map(r => r.cells.name).sort(),
      ["Caspian Mayr", "Royale Casino", "Villa 204"]);
  }
});

test("fast registration returns the persisted goods in order and preserves the duplicate guard", async () => {
  const { productsTable } = await import("@workspace/db");
  const [known] = await db.insert(productsTable).values({ name: "Armatur A500" }).returning();
  const input = {
    operationType: "invoice", direction: "in", entryAt: new Date().toISOString(), plateNumber: "10-AA-014",
    driverName: "Test", senderCompanyName: "Test MMC", receiverCompanyName: "SeaBreeze Construction",
    projectName: "Casino", documentNo: "FAST-1",
    lines: [
      { productName: "Item A", quantity: 5, unit: "kg" },
      { productId: known!.id, productName: "Old name", quantity: 7, unit: "kg" },
      { productName: "armatur a500", quantity: 2, unit: "kg" },
      { productName: "Item B", quantity: 3, unit: "kg" },
    ],
  };
  const submit = (documentNo: string) => fetch(base + "/records", {
    method: "POST", headers: { "Content-Type": "application/json", cookie: cookies.get("excel")! },
    body: JSON.stringify({ ...input, documentNo }),
  });
  const response = await submit(input.documentNo);
  const json = await response.json();
  assert.equal(response.status, 201, JSON.stringify(json));
  const created = CreateRecordResponse.parse(json);
  assert.deepEqual(created.lines.map(line => line.productName), ["Item A", "Armatur A500", "Armatur A500", "Item B"]);
  assert.equal(created.lines[1]!.productId, known!.id);
  assert.equal(created.lines[2]!.productId, known!.id);
  const saved = await compare("/records/" + created.id, "excel");
  assert.deepEqual(CreateRecordResponse.parse(saved), created);
  const duplicate = await submit("fast-1");
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json() as { existingRecordId: number }).existingRecordId, created.id);
});

test("ordinary save returns exactly the authorized card including the first version, cargo and repeated products", async () => {
  const post = (account: Account, documentNo: string, detail = true) => fetch(base + "/records", {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: cookies.get(account)!,
      ...(detail && { "X-SB-Record-Detail": "1" }) },
    body: JSON.stringify({ operationType: "invoice", direction: "in", entryAt: new Date(), plateNumber: "10-AA-884",
      vehicleMake: "KamAZ", driverName: "New driver", senderCompanyName: "New sender", receiverCompanyName: "Mərkəzi Anbar",
      projectName: "Casino", documentNo, lines: [
        { productName: "New material", quantity: 1, unit: "ton" },
        { productName: "new Material", quantity: 500, unit: "kg" },
      ] }),
  });
  for (const account of ["excel", "admin", "root"] as const) {
    process.env.SEABREEZE_QUERY_SNAPSHOT = "1";
    const before = reads;
    const response = await post(account, "SAVE-" + account);
    const card = await response.json() as { id: number; history: unknown[]; lines: { productId: number }[] };
    assert.equal(response.status, 201, JSON.stringify(card));
    assert.equal(reads - before, account === "excel" ? 3 : 2, "session, optional catalog batch, transaction");
    assert.ok(card.lines[0]?.productId);
    assert.equal(card.lines[0].productId, card.lines[1]?.productId);
    assert.equal(card.history.length, account === "admin" ? 1 : 0);
    assert.deepEqual(card, await compare("/records/" + card.id, account));
    const links = await pool.query("select details from activity_log where record_id=$1 and action='cargo.link'", [card.id]);
    assert.equal(links.rowCount, account === "root" ? 0 : 1);
    if (account !== "root") assert.equal(links.rows[0].details.opened, true);
  }
  assert.equal((await post("first", "SAVE-no-access")).status, 403);
  assert.equal((await post("boss", "SAVE-no-access")).status, 403);
  const basic = await post("excel", "SAVE-basic", false);
  assert.equal(basic.status, 201);
  assert.equal("history" in (await basic.json() as object), false);
  const duplicate = await post("excel", "save-basic");
  assert.equal(duplicate.status, 409);
  assert.equal("history" in (await duplicate.json() as object), false);
});

test("fast weighbridge delivery checks owner and readings and never reuses a creation snapshot on replay", async () => {
  const { stableGrossHex } = await import("@workspace/scale/testing");
  const { confirmConnection } = await import("../lib/scale-connection");
  const { issueReceiptRange } = await import("../lib/offline");
  const [admin] = await db.select().from(usersTable).where(eq(usersTable.id, ids.get("admin")!));
  await confirmConnection({ rawHex: stableGrossHex(25000), weightKg: 25000 }, admin!);
  const deviceKey = "fast-registration-test-device";
  const block = await issueReceiptRange(deviceKey, "fast-registration-test-block", admin!);
  const send = (account: Account, payload: unknown) => fetch(base + "/offline/operations", {
    method: "POST", headers: { "Content-Type": "application/json", "X-SB-Record-Detail": "1", cookie: cookies.get(account)! },
    body: JSON.stringify(payload),
  });
  for (const [i, account] of (["first", "admin"] as const).entries()) {
    process.env.SEABREEZE_QUERY_SNAPSHOT = "1";
    const entryAt = new Date();
    const payload = { deviceKey, kind: "record", userId: ids.get(account), onConflict: "reject", occurredAt: entryAt,
      clientKey: "fast-registration-record-" + i, receiptNo: date.slice(2, 4) + "-" + String(block.from + i).padStart(6, "0"),
      record: { operationType: "scale", direction: "in", plateNumber: "10-AA-885", entryAt, vehicleMake: "KamAZ",
        driverName: "Test weigh driver", senderCompanyName: "Test weigh sender", projectName: "Test weigh site",
        receiverCompanyName: i ? "SeaBreeze Construction" : "Mərkəzi Anbar", lines: [{ productName: "Weighed item" }],
        readings: [{ kind: "gross", clientKey: "fast-registration-gross-" + i, readAt: entryAt,
          rawHex: stableGrossHex(22000), weightKg: 22000 }] } };
    const refused = await send("second", payload);
    assert.equal(refused.status, 409);
    assert.equal((await refused.json() as {code: string}).code, "wrong_account");
    const before = reads;
    const response = await send(account, payload);
    const body = await response.json() as { recordId: number; detail: { readings: { rawHex: string | null }[] } };
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(reads - before, i ? 2 : 3);
    assert.deepEqual(body.detail, await compare("/records/" + body.recordId, account));
    assert.equal(body.detail.readings[0]?.rawHex != null, account === "admin");
    const replay = await send(account, payload);
    const duplicate = await replay.json() as { duplicate: boolean; recordId: number };
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.recordId, body.recordId);
    assert.equal("detail" in duplicate, false);
  }
});

test("the next read respects role, bot link, device, active flag and expiration changes", async () => {
  for (const path of [scale, cargo, "/hauling/dashboard"]) {
    assert.equal((await get(path, "")).status, 401);
    assert.equal((await get(path, cookies.get("first")!)).status, 403);
  }
  const [bot] = await db.insert(botNumbersTable).values({
    phone: "+994500000003", firstName: "Test", lastName: "Store", company: "Test", position: "Store", kind: "storekeeper",
  }).returning();
  await db.update(usersTable).set({ botNumberId: bot!.id }).where(eq(usersTable.id, ids.get("store")!));
  assert.equal((await get(cargo, cookies.get("store")!)).status, 403);
  assert.ok(!("firstDashboard" in ((await restore("store", "warehouse")).body as object)));
  const linked = await restore("store", "picker", "az", undefined, "2");
  assert.ok(!("dashboardChoices" in (linked.body as object)));
  const bound = cookies.get("second")!;
  assert.equal((await get(shift, bound.split("; ").filter(c => !c.startsWith("sb_device=")).join("; "))).status, 401);
  await db.delete(userDevicesTable).where(eq(userDevicesTable.userId, ids.get("second")!));
  assert.equal((await get(shift, bound)).status, 401);
  assert.equal((await restore("second", "scale")).status, 401);
  await db.update(usersTable).set({ isActive: false }).where(eq(usersTable.id, ids.get("first")!));
  assert.equal((await get(shift, cookies.get("first")!)).status, 401);
  await db.update(sessionsTable).set({ expiresAt: new Date(0) }).where(eq(sessionsTable.userId, ids.get("root")!));
  assert.equal((await get(scale, cookies.get("root")!)).status, 401);
  assert.equal((await restore("root", "scale")).status, 401);
});
