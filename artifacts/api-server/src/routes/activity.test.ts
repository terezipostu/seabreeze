/**
 * Journal «Gizlət» / «Göstər» on a single row.
 * Fixture: two rows with the action «test.row» (ids a, b), one Admin, one Super Admin.
 * Expected: hiding a marks it — Admin stops seeing it, Super Admin still sees it with a «hidden» mark;
 * nothing is deleted; showing it again brings it back for Admin; Admin cannot hide or show.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "activity" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, usersTable, activityLogTable } = await import("@workspace/db");
const { eq } = await import("drizzle-orm");
const { default: app } = await import("../app");

let server: Server, base = "";
const cookies: Record<string, string> = {};
let a = 0, b = 0;

async function api(path: string, as: string, method = "GET") {
  const response = await fetch(`${base}/api${path}`, { method, headers: { cookie: cookies[as]! } });
  return { status: response.status, json: response.headers.get("content-type")?.includes("application/json") ? await response.json() as any : null };
}
const rows = async (as: string) => (await api("/activity?action=test.row&pageSize=100", as)).json.items as { id: number; details: Record<string, unknown> }[];

before(async () => {
  const password = randomBytes(12).toString("hex");
  const passwordHash = await bcrypt.hash(password, 4);
  for (const [key, role] of [["admin", "admin"], ["root", "super_admin"]] as const) {
    await db.insert(usersTable).values({ username: `act_${key}`, fullName: key, role, passwordHash });
  }
  const inserted = await db.insert(activityLogTable).values([
    { actorName: "Sistem", action: "test.row", entityType: "test", summary: "birinci", details: {} },
    { actorName: "Sistem", action: "test.row", entityType: "test", summary: "ikinci", details: {} },
  ]).returning();
  [a, b] = [inserted[0]!.id, inserted[1]!.id];
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const key of ["admin", "root"]) {
    const response = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: `act_${key}`, password }) });
    assert.equal(response.status, 200);
    cookies[key] = response.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
  }
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

test("hiding a row hides it from Admin only, keeps it in the database, persists, and showing it again restores it", async () => {
  assert.deepEqual((await rows("admin")).map((r) => r.id).sort(), [a, b].sort());
  assert.equal((await api(`/activity/${a}/hide`, "admin", "POST")).status, 403); // Admin cannot hide
  assert.equal((await api(`/activity/${a}/hide`, "root", "POST")).status, 204);
  // Admin no longer sees it; Super Admin does, marked as hidden.
  assert.deepEqual((await rows("admin")).map((r) => r.id), [b]);
  const forRoot = await rows("root");
  assert.deepEqual(forRoot.map((r) => [r.id, r.details["hidden"] === true]).sort(), [[a, true], [b, false]].sort());
  // Hidden, not deleted — and the mark is in the database, so a reload keeps it.
  assert.equal((await db.select().from(activityLogTable).where(eq(activityLogTable.id, a)))[0]!.isHidden, true);
  assert.deepEqual((await rows("admin")).map((r) => r.id), [b]);
  // Hiding twice is harmless.
  assert.equal((await api(`/activity/${a}/hide`, "root", "POST")).status, 204);
  assert.equal((await api(`/activity/${a}/unhide`, "admin", "POST")).status, 403);
  assert.equal((await api(`/activity/${a}/unhide`, "root", "POST")).status, 204);
  assert.deepEqual((await rows("admin")).map((r) => r.id).sort(), [a, b].sort());
  assert.equal((await rows("root")).every((r) => r.details["hidden"] !== true), true);
  assert.equal((await api("/activity/999999/hide", "root", "POST")).status, 404);
});
