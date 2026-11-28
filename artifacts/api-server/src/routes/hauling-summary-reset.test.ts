/**
 * Daşınma › Podratçı hesabatları › «Xülasəni sıfırla» through the real routes.
 * Expected: only a role with Daşınma management may reset or restore; the mark is returned by the
 * summary afterwards (it is stored in the database) and the activity journal records who did it.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "summaryreset" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, usersTable, activityLogTable } = await import("@workspace/db");
const { eq } = await import("drizzle-orm");
const { default: app } = await import("../app");

let server: Server, base = "";
const cookies: Record<string, string> = {};
async function api(path: string, as: string, method = "GET") {
  const response = await fetch(`${base}/api${path}`, { method, headers: { cookie: cookies[as]! } });
  return { status: response.status, json: response.headers.get("content-type")?.includes("application/json") ? await response.json() as any : null };
}

before(async () => {
  const password = randomBytes(12).toString("hex");
  const passwordHash = await bcrypt.hash(password, 4);
  for (const [key, role] of [["admin", "admin"], ["manager", "manager"]] as const) {
    await db.insert(usersTable).values({ username: `sr_${key}`, fullName: key, role, passwordHash });
  }
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const key of ["admin", "manager"]) {
    const response = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: `sr_${key}`, password }) });
    assert.equal(response.status, 200);
    cookies[key] = response.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
  }
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

test("reset and restore of the contractor summary", async () => {
  const path = "/hauling/contractor-reports/summary";
  assert.equal((await api(path, "admin")).json.resetAt, null);
  assert.equal((await api(`${path}/reset`, "manager", "POST")).status, 403);
  const reset = await api(`${path}/reset`, "admin", "POST");
  assert.equal(reset.status, 200);
  assert.ok(reset.json.resetAt);
  assert.deepEqual([reset.json.rows, reset.json.trips, reset.json.volume], [0, 0, 0]);
  assert.ok((await api(path, "manager")).json.resetAt); // everyone who reads the summary sees the same figures
  assert.equal((await db.select().from(activityLogTable).where(eq(activityLogTable.action, "hauling.summary.reset"))).length, 1);
  const restored = await api(`${path}/restore`, "admin", "POST");
  assert.equal(restored.status, 200);
  assert.equal(restored.json.resetAt, null);
  assert.equal((await api(`${path}/restore`, "manager", "POST")).status, 403);
});
