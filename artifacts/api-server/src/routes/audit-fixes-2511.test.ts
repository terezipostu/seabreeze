/**
 * The fixes of the 25.11.2026 audit (BUG-009, 011–016), against a dedicated test database (`<db>_auditfix2_test`):
 * a second entry of a truck that is still on site, a negative document weight, over-long names, a year-2999 time,
 * a phone written as «abc», the 50-row cap of a declaration, and the WhatsApp button of a preliminary release act.
 *
 *   key   | username  | role      | what it is for
 *   ------+-----------+-----------+------------------------------------
 *   admin | t_admin   | admin     | catalogs, drivers, vehicles, invoices
 *   scale | t_scale   | op_1c     | weighbridge operator
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { Role, User } from "@workspace/db";
import { stableGrossHex } from "@workspace/scale/testing";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "auditfix2" });
process.env["LOG_LEVEL"] ??= "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");

const { db, pool, usersTable, settingsTable, recordsTable } = await import("@workspace/db");
const { eq } = await import("drizzle-orm");
const { default: app } = await import("../app");
const records = await import("../lib/records");
const limits = await import("../lib/field-limits");
const documents = await import("../lib/bot-document");

type Key = "admin" | "scale";
const FIXTURE: { key: Key; username: string; role: Role; fullName: string }[] = [
  { key: "admin", username: "t_admin", role: "admin", fullName: "Sistem Admini" },
  { key: "scale", username: "t_scale", role: "op_1c", fullName: "Tərəzi Operatoru" },
];
const PASSWORD = randomBytes(12).toString("hex");
const users = {} as Record<Key, User>;
const cookie = {} as Record<Key, string>;
let server: Server;
let base = "";

async function call(method: string, path: string, options: { as?: Key; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (options.as) headers["cookie"] = cookie[options.as];
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}${path}`, { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}

before(async () => {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const rows = await db.insert(usersTable).values(FIXTURE.map((u) => ({ username: u.username, fullName: u.fullName, role: u.role, passwordHash }))).returning();
  FIXTURE.forEach((u, i) => { users[u.key] = rows[i]!; });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const u of FIXTURE) {
    const res = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: u.username, password: PASSWORD }),
    });
    assert.equal(res.status, 200, `login ${u.key}`);
    cookie[u.key] = res.headers.getSetCookie().map((c) => c.split(";")[0]!).find((c) => c.startsWith("sb_session="))!;
  }
  // The weighbridge connection is confirmed, so a weighing is accepted.
  await db.insert(settingsTable).values({ id: 1, scaleConfirmedAt: new Date(), scaleConfirmedByName: "Test", scaleConfirmedKg: 1000 }).onConflictDoUpdate({
    target: settingsTable.id,
    set: { scaleConfirmedAt: new Date(), scaleConfirmedByName: "Test", scaleConfirmedKg: 1000 },
  });
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

const invoice = (extra: Record<string, unknown> = {}) => ({
  operationType: "invoice",
  direction: "in",
  entryAt: new Date().toISOString(),
  plateNumber: "10-AA-100",
  driverName: "Sürücü Bir",
  senderCompanyName: "Satıcı MMC",
  receiverCompanyName: "Alıcı MMC",
  projectName: "Layihə A",
  documentNo: `Q-${randomBytes(4).toString("hex")}`,
  lines: [{ productName: "Qum", quantity: 5, unit: "ton" }],
  ...extra,
});

describe("BUG-012: a negative document weight is refused", () => {
  test("on a new record, on a line and on an edit; zero and a plain value stay", async () => {
    const neg = await call("POST", "/api/records", { as: "admin", body: invoice({ documentWeightKg: -10 }) });
    assert.equal(neg.status, 400);
    assert.match(neg.json.error, /Sənəd üzrə çəki \(kq\) mənfi ola bilməz/);
    const lineNeg = await call("POST", "/api/records", { as: "admin", body: invoice({ lines: [{ productName: "Qum", quantity: 5, unit: "ton", documentWeightKg: -1 }] }) });
    assert.equal(lineNeg.status, 400);
    assert.match(lineNeg.json.error, /1-ci sətir: Sənəd üzrə çəki mənfi ola bilməz/);
    const ok = await call("POST", "/api/records", { as: "admin", body: invoice({ documentWeightKg: 0 }) });
    assert.equal(ok.status, 201);
    const patch = await call("PATCH", `/api/records/${ok.json.id}`, { as: "admin", body: { version: ok.json.version, documentWeightKg: -5 } });
    assert.equal(patch.status, 400);
    const good = await call("PATCH", `/api/records/${ok.json.id}`, { as: "admin", body: { version: ok.json.version, documentWeightKg: 12.5 } });
    assert.equal(good.status, 200);
  });
});

describe("BUG-013: names and notes have a length limit", () => {
  test("record: driver 10 000 characters and company 5 000 are refused, 200 is accepted", async () => {
    const driver = await call("POST", "/api/records", { as: "admin", body: invoice({ driverName: "A".repeat(10_000) }) });
    assert.equal(driver.status, 400);
    assert.match(driver.json.error, /^Sürücü ən çoxu 200 simvol ola bilər$/);
    const company = await call("POST", "/api/records", { as: "admin", body: invoice({ senderCompanyName: "B".repeat(5_000) }) });
    assert.equal(company.status, 400);
    assert.match(company.json.error, /^Göndərən şirkət ən çoxu 200 simvol ola bilər$/);
    const edge = await call("POST", "/api/records", { as: "admin", body: invoice({ driverName: "C".repeat(200) }) });
    assert.equal(edge.status, 201);
  });

  test("catalog and cards: company, project, product, driver, vehicle", async () => {
    for (const [path, body, re] of [
      ["/api/companies", { name: "B".repeat(201) }, /^Şirkət adı ən çoxu 200 simvol ola bilər$/],
      ["/api/projects", { name: "P".repeat(201) }, /^Layihə adı ən çoxu 200 simvol ola bilər$/],
      ["/api/products", { name: "M".repeat(201) }, /^Malın adı ən çoxu 200 simvol ola bilər$/],
      ["/api/drivers", { fullName: "D".repeat(201) }, /^Sürücünün adı ən çoxu 200 simvol ola bilər$/],
      ["/api/vehicles", { plateNumber: "10AA200", make: "X".repeat(101) }, /^NV markası ən çoxu 100 simvol ola bilər$/],
    ] as const) {
      const r = await call("POST", path, { as: "admin", body });
      assert.equal(r.status, 400, path);
      assert.match(r.json.error, re, path);
    }
    const company = await call("POST", "/api/companies", { as: "admin", body: { name: "Q".repeat(200) } });
    assert.equal(company.status, 201);
    const rename = await call("PATCH", `/api/companies/${company.json.id}`, { as: "admin", body: { name: "Q".repeat(201) } });
    assert.equal(rename.status, 400);
  });
});

describe("BUG-014: future dates are refused; only admins can create historical records before 2000", () => {
  test("entry and exit time of a new record; yesterday and tomorrow stay", async () => {
    const far = await call("POST", "/api/records", { as: "admin", body: invoice({ entryAt: "2999-01-01T08:00:00Z" }) });
    assert.equal(far.status, 400);
    assert.match(far.json.error, /^Giriş vaxtı gələcəkdə ola bilməz$/);
    const old = await call("POST", "/api/records", { as: "admin", body: invoice({ entryAt: "1970-01-01T08:00:00Z" }) });
    assert.equal(old.status, 201);
    assert.equal(new Date(old.json.entryAt).toISOString(), "1970-01-01T08:00:00.000Z");
    const invalid = await call("POST", "/api/records", { as: "admin", body: invoice({ entryAt: "2021-02-29T08:00:00Z" }) });
    assert.equal(invalid.status, 400);
    const exit = await call("POST", "/api/records", { as: "admin", body: invoice({ direction: "out", entryAt: undefined, exitAt: "2999-01-01T08:00:00Z" }) });
    assert.equal(exit.status, 400);
    assert.match(exit.json.error, /Çıxış vaxtı gələcəkdə ola bilməz/);
    const near = await call("POST", "/api/records", { as: "admin", body: invoice({ entryAt: new Date(Date.now() - 86_400_000).toISOString() }) });
    assert.equal(near.status, 201);
  });

  test("the unit: now, 23 hours ahead, 25 hours ahead, 1999", () => {
    const now = Date.UTC(2026, 10, 25, 12);
    assert.equal(limits.timeProblem("T", new Date(now), now), null);
    assert.equal(limits.timeProblem("T", new Date(now + 23 * 3_600_000), now), null);
    assert.equal(limits.timeProblem("T", new Date(now + 25 * 3_600_000), now), "T gələcəkdə ola bilməz");
    assert.equal(limits.timeProblem("T", new Date(Date.UTC(1999, 11, 31)), now), "T düzgün deyil");
    assert.equal(limits.timeProblem("T", null, now), null);
  });
});

describe("BUG-015: a phone number is a phone number", () => {
  test("the unit: what is written by people passes, letters and short strings do not", () => {
    for (const ok of ["+994 50 123 45 67", "050-123-45-67", "(012) 123 45 67", "0501234567 / 0551234567"])
      assert.equal(limits.phoneProblem("T", ok), null, ok);
    for (const bad of ["abc", "12345", "+994abc5012345", "050 123 45 6x", "1".repeat(31)])
      assert.notEqual(limits.phoneProblem("T", bad), null, bad);
    assert.equal(limits.phoneProblem("T", null), null);
  });

  test("record, driver card create and edit", async () => {
    const rec = await call("POST", "/api/records", { as: "admin", body: invoice({ driverPhone: "abc" }) });
    assert.equal(rec.status, 400);
    assert.match(rec.json.error, /^Sürücü telefonu düzgün deyil/);
    assert.equal((await call("POST", "/api/records", { as: "admin", body: invoice({ driverPhone: "+994 50 123 45 67" }) })).status, 201);
    const bad = await call("POST", "/api/drivers", { as: "admin", body: { fullName: "Telefonsuz Sürücü", phone: "abc" } });
    assert.equal(bad.status, 400);
    assert.match(bad.json.error, /^Telefon nömrəsi düzgün deyil/);
    const driver = await call("POST", "/api/drivers", { as: "admin", body: { fullName: "Telefonlu Sürücü", phone: "050 123 45 67" } });
    assert.equal(driver.status, 201);
    assert.equal((await call("PATCH", `/api/drivers/${driver.json.id}`, { as: "admin", body: { phone: "abc" } })).status, 400);
    assert.equal((await call("PATCH", `/api/drivers/${driver.json.id}`, { as: "admin", body: { phone: "" } })).status, 200);
  });
});

describe("BUG-009: a truck that is still on site is not entered a second time", () => {
  const scaleInput = (plate: string, key: string, extra: Record<string, unknown> = {}) => ({
    operationType: "scale" as const,
    direction: "in" as const,
    entryAt: new Date(),
    plateNumber: plate,
    driverName: "Sürücü Bir",
    senderCompanyName: "Satıcı MMC",
    projectName: "Layihə A",
    readings: [{ kind: "gross" as const, rawHex: stableGrossHex(30_000), weightKg: 30_000, readAt: new Date(), clientKey: `${key}/gross` }],
    lines: [{ productName: "Qum" }],
    ...extra,
  });

  test("the second entry of the same plate is refused with 409 and names the open record; another plate, or the same plate after its exit, is accepted", async () => {
    const first = await records.createRecord(scaleInput("10-BB-001", "a1") as any, users.scale);
    await assert.rejects(
      records.createRecord(scaleInput("10 bb 001", "a2") as any, users.scale),
      (err: any) => err.status === 409 && err.message.includes(`qeyd №${first.id}`) && /artıq ərazidədir/.test(err.message),
    );
    assert.equal((await records.createRecord(scaleInput("10-BB-002", "a3") as any, users.scale)).plateNumber.length > 0, true);
    await db.update(recordsTable).set({ exitAt: new Date() }).where(eq(recordsTable.id, first.id));
    const again = await records.createRecord(scaleInput("10-BB-001", "a4") as any, users.scale);
    assert.notEqual(again.id, first.id);
  });

  test("two entries of one plate sent at the same moment: one is stored", async () => {
    const results = await Promise.allSettled([
      records.createRecord(scaleInput("10-CC-003", "b1") as any, users.scale),
      records.createRecord(scaleInput("10-CC-003", "b2") as any, users.scale),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  });

  test("an entry delivered from a post computer is stored even when the plate is on site (the weighing was done)", async () => {
    await records.createRecord(scaleInput("10-DD-004", "c1") as any, users.scale);
    const origin = { clientKey: "offline-1", at: new Date(), receiptNo: "26-900001", receivedAt: new Date() };
    const late = await records.createRecord(scaleInput("10-DD-004", "c2") as any, users.scale, origin);
    assert.equal(late.receiptNo, "26-900001");
  });
});

describe("BUG-016: a declaration holds at most 12 rows (the paper form of 28.11.2026)", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Mal ${i + 1}`, quantity: "1", unit: "ədəd", note: "" }));
  const body = (n: number) => ({ area: "obyekt a", responsible: "ad soyad", obligation: true, organization: "Podratçı MMC", contactPhone: "+994 55 111 22 33", driverName: "sürücü ad", driverPhone: "+994 50 222 33 44", plate: "10 aa 123", items: rows(n) });

  test("13 rows are refused, 12 are accepted", () => {
    assert.equal(documents.DOCUMENT_LIMITS.items, 12);
    const thirteen = documents.validateDocument("declaration", body(13), null);
    assert.ok("errors" in thirteen);
    assert.equal(thirteen.errors["items"], "Cədvəldə ən çoxu 12 sətir ola bilər");
    assert.ok("document" in documents.validateDocument("declaration", body(12), null));
    assert.ok("document" in documents.validateDocument("declaration", body(1), null));
  });
});
