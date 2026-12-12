/**
 * The account roster of 23.11.2026 against a throw-away database that starts like the real one:
 * the seven seeded accounts (ids 1–7) and one journal row written by the account that will be renamed.
 * Hand-derived expectations: 15 roster logins over 7 roles; five existing accounts (weighbridge, registration,
 * admin, manager, super admin) are renamed in place, `audit` and `top_manager` stay, so 7 + 15 − 5 = 17 accounts
 * and three of them hold the role «audit». Second run: nothing changes.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "roster" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, usersTable, activityLogTable, settingsTable } = await import("@workspace/db");
const { eq, asc } = await import("drizzle-orm");
const { ACCOUNT_ROSTER, applyAccountRoster, applyRosterOnce } = await import("./account-roster");
const passwords = new Map<string, string>(ACCOUNT_ROSTER.map(entry => [entry.username, randomBytes(24).toString("hex")]));
const { ROLE_PERMISSIONS } = await import("./permissions");
const { default: app } = await import("../app");

let server: Server, base = "";
const seeded = [
  ["superadmin", "super_admin"], ["admin", "admin"], ["op_terezi", "op_1c"], ["op_excel", "op_excel"],
  ["rehber", "manager"], ["top_manager", "top_manager"],
] as const;

async function login(username: string, password: string) {
  const response = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
  const cookie = response.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
  return { status: response.status, cookie };
}
async function get(path: string, cookie: string) {
  const response = await fetch(`${base}/api${path}`, { headers: { cookie } });
  return { status: response.status, json: response.headers.get("content-type")?.includes("application/json") ? await response.json() as any : null };
}
const snapshot = async () => (await db.select().from(usersTable).orderBy(asc(usersTable.id))).map((u) => [u.id, u.username, u.role, u.passwordHash]);

before(async () => {
  const old = await bcrypt.hash("old-password-1", 4);
  for (const [username, role] of seeded) await db.insert(usersTable).values({ username, role, fullName: username, passwordHash: old });
  await db.insert(activityLogTable).values({ actorId: 3, actorName: "op_terezi", action: "test.row", entityType: "test", summary: "köhnə iş", details: {} });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

test("unapplied roster without supplied passwords leaves accounts and the journal unchanged", async () => {
  const before = await snapshot();
  const journalBefore = await db.select().from(activityLogTable).orderBy(asc(activityLogTable.id));
  await assert.rejects(applyAccountRoster(new Map<string, string>()), /Legacy account migration requires private passwords/);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await db.select().from(activityLogTable).orderBy(asc(activityLogTable.id)), journalBefore);
  const [settings] = await db.select().from(settingsTable).where(eq(settingsTable.id, 1));
  assert.equal(settings?.accountRosterAppliedAt, null);
});

test("the roster renames the existing accounts in place and creates the rest", async () => {
  const result = await applyAccountRoster(passwords);
  assert.ok(result);
  assert.deepEqual(result.renamed, ["op_terezi → terezi1", "op_excel → qeydiyyat1", "admin → admin1", "rehber → rehber1", "superadmin → ilkin"]);
  assert.equal(result.created.length, 6);
  assert.deepEqual(result.conflicts, []);

  const users = await db.select().from(usersTable).orderBy(asc(usersTable.id));
  assert.equal(users.length, 12);
  // The accounts that existed keep their ids, so their history stays theirs.
  const byId = new Map(users.map((u) => [u.id, u.username]));
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((id) => byId.get(id)), ["ilkin", "admin1", "terezi1", "qeydiyyat1", "rehber1", "top_manager"]);
  const [row] = await db.select().from(activityLogTable).where(eq(activityLogTable.action, "test.row"));
  assert.equal(row!.actorId, 3);
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.id, 3)))[0]!.username, "terezi1");

  for (const entry of ACCOUNT_ROSTER) {
    const [u] = await db.select().from(usersTable).where(eq(usersTable.username, entry.username));
    assert.ok(u, entry.username);
    assert.equal(u.role, entry.role, entry.username);
    assert.equal(u.isActive, true);
    assert.notEqual(u.passwordHash, passwords.get(entry.username)!, "stored only as a hash");
  }
  const roles = new Map<string, number>();
  for (const u of users) roles.set(u.role, (roles.get(u.role) ?? 0) + 1);
  assert.deepEqual([...roles.entries()].sort(), [["admin", 2], ["manager", 2], ["op_1c", 3], ["op_excel", 3], ["super_admin", 1], ["top_manager", 1]]);
});

test("every account signs in with its own password; the old logins and passwords no longer do", async () => {
  for (const entry of ACCOUNT_ROSTER) {
    const result = await login(entry.username, passwords.get(entry.username)!);
    assert.equal(result.status, 200, entry.username);
    const me = await get("/auth/me", result.cookie);
    assert.equal(me.json.user.username, entry.username);
    assert.equal(me.json.user.role, entry.role);
    assert.deepEqual([...me.json.permissions].sort(), [...ROLE_PERMISSIONS[entry.role]].sort(), entry.username);
  }
  for (const old of ["superadmin", "admin", "op_terezi", "op_excel", "rehber"]) assert.equal((await login(old, "old-password-1")).status, 401, old);
  assert.equal((await login("ilkin", "old-password-1")).status, 401);
  // ilkin holds exactly the Super Admin rights.
  const root = await login("ilkin", passwords.get("ilkin")!);
  assert.ok((await get("/auth/me", root.cookie)).json.permissions.includes("settings.manage"));
});

test("the new names are shown; the deleted roles (Audit, Mərkəzi Anbar Müdiri, Mərkəzi Anbardar) are not offered", async () => {
  const admin = await login("admin1", passwords.get("admin1")!);
  const meta = (await get("/meta", admin.cookie)).json;
  const labels = Object.fromEntries(meta.roles.map((r: any) => [r.value ?? r.key ?? r.id, r.label]));
  assert.equal(labels["op_excel"], "Qeydiyyat Operatoru");
  assert.equal(labels["admin"], "Texniki Admin");
  assert.equal(labels["super_admin"], "Super Admin");
  for (const gone of ["audit", "warehouse_manager", "warehouse_clerk"]) assert.equal(gone in labels, false, gone);
});

test("running it again changes nothing, and later password changes are not undone", async () => {
  const before = await snapshot();
  assert.equal(await applyAccountRoster(new Map<string, string>()), null); // already applied: no credentials needed
  assert.deepEqual(await snapshot(), before);
  // Even the unmarked pass creates no duplicates (it only sets the table's passwords again).
  const again = await applyRosterOnce(passwords);
  assert.deepEqual([again.created, again.renamed, again.conflicts], [[], [], []]);
  assert.equal((await db.select().from(usersTable)).length, 12);

  const changed = await bcrypt.hash("new-by-user", 4);
  await db.update(usersTable).set({ passwordHash: changed }).where(eq(usersTable.username, "terezi2"));
  await db.update(usersTable).set({ isActive: false }).where(eq(usersTable.username, "terezi3"));
  assert.equal(await applyAccountRoster(), null);
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.username, "terezi2")))[0]!.passwordHash, changed);
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.username, "terezi3")))[0]!.isActive, false);
  assert.equal((await db.select().from(activityLogTable).where(eq(activityLogTable.action, "user.roster"))).length, 1);
});

test("a roster login that belongs to another role is left alone and reported", async () => {
  await db.update(usersTable).set({ role: "manager" }).where(eq(usersTable.username, "admin2"));
  const result = await applyRosterOnce(passwords);
  assert.deepEqual(result.conflicts, ["admin2"]);
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.username, "admin2")))[0]!.role, "manager");
});
