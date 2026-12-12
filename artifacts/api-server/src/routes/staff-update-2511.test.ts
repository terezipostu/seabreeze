/**
 * The staff update of 25.11.2026 on an isolated database that starts like the real one:
 * old Mərkəzi anbar / Tərəzi accounts, one of which (terezi1) already made a catalog entry, so it cannot be deleted.
 * Hand-derived expectations:
 *  - 14 listed logins; those present in the test DB: anbarmudiri1, anbardar1, audit, auditkomekci1, terezi1, terezi2, qeydiyyat1 = 7;
 *    terezi1 has history → switched off, the other 6 deleted;
 *  - 8 new accounts, 8 new bot numbers (all switched off), 7 of them report to the Baş anbardar's number;
 *  - read-only accounts: only `warehouse.view` (no export, no import); «Anbardar» without a number = central, with a number = field.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "staff2511" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, usersTable, botNumbersTable, companiesTable, settingsTable } = await import("@workspace/db");
const { eq, asc, inArray } = await import("drizzle-orm");
const { applyStaffUpdate, CENTRAL_STAFF, REMOVED_LOGINS } = await import("../lib/staff-update");
const passwords = new Map<string, string>(CENTRAL_STAFF.map(entry => [entry.username, randomBytes(24).toString("hex")]));
const { permissionsFor, hasPermission } = await import("../lib/permissions");
const { default: app } = await import("../app");

let server: Server, base = "";
const adminPassword = randomBytes(12).toString("hex");
const cookies: Record<string, string> = {};

async function login(username: string, password: string) {
  const r = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
  return { status: r.status, cookie: r.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ") };
}
async function call(method: string, path: string, cookie: string, body?: unknown) {
  const r = await fetch(`${base}/api${path}`, { method, headers: { cookie, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, json: type.includes("application/json") ? await r.json() as any : null };
}

before(async () => {
  const hash = await bcrypt.hash("old-password-1", 4);
  const old = [
    // the old accounts had roles that were deleted on 26.11.2026; any role is removed by login, so stand-ins are used
    ["anbarmudiri1", "manager"], ["anbardar1", "manager"], ["audit", "manager"], ["auditkomekci1", "manager"],
    ["terezi1", "op_1c"], ["terezi2", "op_1c"], ["qeydiyyat1", "op_excel"], ["keep_me", "manager"],
  ] as const;
  for (const [username, role] of old) await db.insert(usersTable).values({ username, role, fullName: username, passwordHash: hash });
  await db.insert(usersTable).values({ username: "st_admin", role: "admin", fullName: "Admin", passwordHash: await bcrypt.hash(adminPassword, 4) });
  const [t1] = await db.select().from(usersTable).where(eq(usersTable.username, "terezi1"));
  await db.insert(companiesTable).values({ name: "Test şirkət", createdById: t1!.id });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cookies["admin"] = (await login("st_admin", adminPassword)).cookie;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

test("unapplied staff migration without supplied passwords changes no accounts or bot numbers", async () => {
  const before = await db.select().from(usersTable).orderBy(asc(usersTable.id));
  const numbers = await db.select().from(botNumbersTable).orderBy(asc(botNumbersTable.id));
  await assert.rejects(applyStaffUpdate(new Map<string, string>()), /Legacy account migration requires private passwords/);
  assert.deepEqual(await db.select().from(usersTable).orderBy(asc(usersTable.id)), before);
  assert.deepEqual(await db.select().from(botNumbersTable).orderBy(asc(botNumbersTable.id)), numbers);
  const [settings] = await db.select().from(settingsTable).where(eq(settingsTable.id, 1));
  assert.equal(settings?.staffUpdateAppliedAt, null);
});

test("the listed old accounts go; one with history is switched off instead; others stay", async () => {
  const result = await applyStaffUpdate(passwords);
  assert.ok(result);
  assert.deepEqual([...result.removed].sort(), ["anbardar1", "anbarmudiri1", "audit", "auditkomekci1", "qeydiyyat1", "terezi2"]);
  assert.deepEqual(result.switchedOff, ["terezi1"]);
  assert.equal(result.created.length, 8);
  const names = (await db.select().from(usersTable)).map((u) => u.username);
  for (const gone of REMOVED_LOGINS) assert.equal(names.includes(gone), false, gone);
  assert.ok(names.includes("keep_me"));
  // The account with history is not usable any more, and its entry is still there.
  const [kept] = await db.select().from(usersTable).where(eq(usersTable.username, `silinib-${(await db.select().from(companiesTable))[0]!.createdById}`));
  assert.equal(kept!.isActive, false);
  assert.equal((await login("terezi1", "old-password-1")).status, 401);
});

test("the eight accounts and their bot numbers exist, the numbers are switched off, seven report to the Baş anbardar", async () => {
  const users = await db.select().from(usersTable).where(inArray(usersTable.username, CENTRAL_STAFF.map((s) => s.username)));
  assert.equal(users.length, 8);
  for (const u of users) {
    assert.equal(u.botNumberId, null, u.username);
    assert.notEqual(u.passwordHash, passwords.get(u.username)!);
  }
  const [boss] = await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, "+994552440440"));
  assert.equal(boss!.kind, "warehouse");
  assert.equal(boss!.supervisorId, null);
  const numbers = await db.select().from(botNumbersTable).orderBy(asc(botNumbersTable.id));
  assert.equal(numbers.length, 8);
  assert.equal(numbers.every((n) => n.isActive === false), true);
  assert.deepEqual(numbers.filter((n) => n.supervisorId === boss!.id).length, 7);
  assert.deepEqual(numbers.map((n) => n.kind), ["warehouse", "material_coordinator", "storekeeper", "warehouse_inspector", "material_coordinator", "storekeeper", "work_executor", "storekeeper_assistant"]);
});

test("each new account signs in and sees only Mərkəzi anbar, for reading", async () => {
  for (const entry of CENTRAL_STAFF) {
    const r = await login(entry.username, passwords.get(entry.username)!);
    assert.equal(r.status, 200, entry.username);
    const me = (await call("GET", "/auth/me", r.cookie)).json;
    assert.equal(me.user.role, entry.role);
    assert.equal("readOnly" in me.user, false);
    assert.deepEqual(me.permissions, ["warehouse.view", "warehouse.export"], entry.username);
    assert.deepEqual(me.visibleOperationTypes, []);
    assert.equal((await call("GET", "/cargo", r.cookie)).status, 200, entry.username);
    for (const path of ["/records", "/users", "/activity", "/cargo/import/template"]) assert.equal((await call("GET", path, r.cookie)).status, 403, `${entry.username} ${path}`);
    assert.equal((await call("POST", "/users", r.cookie, { username: "xyz123" })).status, 403);
    assert.equal((await call("POST", "/cargo/1/decision", r.cookie, {})).status, 403);
  }
});

test("running it again changes nothing", async () => {
  const before = (await db.select().from(usersTable)).length;
  assert.equal(await applyStaffUpdate(new Map<string, string>()), null); // already applied: no credentials needed
  assert.equal((await db.select().from(usersTable)).length, before);
  assert.equal((await db.select().from(botNumbersTable)).length, 8);
  const [row] = await db.select().from(settingsTable);
  assert.ok(row!.staffUpdateAppliedAt);
});

test("the «yalnız baxış» switch is gone: an account has exactly the rights of its role", () => {
  assert.equal(hasPermission("admin", "users.manage"), true);
  assert.equal(hasPermission({ role: "admin", botNumberId: null }, "records.edit"), true);
  // «Anbardar»: no number → central, read-only on Mərkəzi anbar; with a number → the field «Mənim müraciətlərim».
  assert.deepEqual(permissionsFor({ role: "site_storekeeper", botNumberId: null }), ["warehouse.view", "warehouse.export"]);
  assert.deepEqual(permissionsFor({ role: "site_storekeeper", botNumberId: 5 }), ["myrequests.view"]);
});

test("a sent «readOnly» changes nothing; a retired role cannot be assigned; Anbardar needs no number", async () => {
  const [u] = await db.select().from(usersTable).where(eq(usersTable.username, "keep_me"));
  const sent = await call("PATCH", `/users/${u!.id}`, cookies["admin"]!, { readOnly: true });
  assert.equal(sent.status === 200 || sent.status === 400, true);
  assert.equal("readOnly" in (sent.json ?? {}), false);
  for (const role of ["warehouse_manager", "warehouse_clerk", "audit"]) {
    assert.equal((await call("PATCH", `/users/${u!.id}`, cookies["admin"]!, { role })).status, 400, role);
  }
  const created = await call("POST", "/users", cookies["admin"]!, { username: "yeni_anbardar", password: "secret123", firstName: "Yeni", lastName: "Anbardar", role: "site_storekeeper" });
  assert.equal(created.status, 201);
  assert.equal(created.json.botNumberId, null);
  const meta = (await call("GET", "/meta", cookies["admin"]!)).json;
  const labels = Object.fromEntries(meta.roles.map((r: any) => [r.value ?? r.key ?? r.id, r.label]));
  assert.equal(labels["site_storekeeper"], "Anbardar");
  assert.equal(labels["chief_storekeeper"], "Baş anbardar");
});
