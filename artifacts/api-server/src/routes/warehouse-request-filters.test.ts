/** Role-specific Mərkəzi Anbar request filters, on an isolated database. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "warehousefilters" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");

const { db, pool, usersTable, botRequestsTable } = await import("@workspace/db");
const { eq } = await import("drizzle-orm");
const { default: app } = await import("../app");

const roles = ["admin", "super_admin", "chief_storekeeper", "manager", "top_manager"] as const;
type TestRole = typeof roles[number];
const cookies = new Map<TestRole, string>();
let server: Server, base: string;
let hiddenActId: number;
const sender = { phone: "+994500000099", firstName: "Test", lastName: "Sender", position: "Test", company: "Test" };
const document = { area: "Mərkəzi Anbar", responsible: "Test", purposes: ["sale"], purposeOther: "", items: [{ name: "Qum", quantity: 2, unit: "ton", note: "" }], obligationAcceptedAt: null };
const shared = { sender, rawText: "filter fixture", centralRelated: true, createdAt: new Date("2026-01-15T10:00:00Z") };

before(async () => {
  const password = randomBytes(12).toString("hex");
  const passwordHash = await bcrypt.hash(password, 4);
  await db.insert(usersTable).values(roles.map(role => ({ username: `wf_${role}`, fullName: role, role, passwordHash })));
  const rows = await db.insert(botRequestsTable).values([
    { ...shared, number: 10001, kind: "entry", requestType: "regular", sourceKind: "warehouse" },
    { ...shared, number: 10002, kind: "exit", requestType: "regular" },
    { ...shared, number: 10003, kind: "entry", requestType: "declaration", document, documentNumber: 10003 },
    { ...shared, number: 10004, kind: "exit", requestType: "release_act", document, documentNumber: 10004, sourceKind: "warehouse" },
    { ...shared, number: 10005, kind: "exit", requestType: "leadership_act", document, documentNumber: 10005 },
    { ...shared, number: 10006, kind: "exit", requestType: "release_act", document, documentNumber: 10006, centralRelated: false },
    { ...shared, number: 10007, kind: "exit", requestType: "leadership_act", document, documentNumber: 10007, status: "approved" },
  ]).returning();
  hiddenActId = rows.find(r => r.number === 10005)!.id;
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const role of roles) {
    const res = await fetch(`${base}/api/auth/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: `wf_${role}`, password }),
    });
    assert.equal(res.status, 200, role);
    cookies.set(role, res.headers.getSetCookie().map(v => v.split(";")[0]).join("; "));
  }
});
after(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  await pool.end();
});
async function call(role: TestRole, path: string) {
  const res = await fetch(`${base}/api${path}`, { headers: { cookie: cookies.get(role)! } });
  assert.equal(res.status, 200, `${role}: ${path}`);
  return await res.json() as any;
}
async function list(role: TestRole, filter = "") {
  return await call(role, `/warehouse/requests?status=pending&dateFrom=2026-01-15&dateTo=2026-01-15${filter}`);
}
const numbers = (page: any) => page.items.map((r: any) => r.number).sort((a: number,b: number) => a-b);

test("warehouse filters separate ordinary directions, declarations and both act types", async () => {
  for (const role of ["admin", "super_admin", "chief_storekeeper"] as const) {
    for (const [filter, expected] of [
      ["&kind=entry", [10001]], ["&kind=exit", [10002]],
      ["&requestType=declaration", [10003]], ["&requestType=release_act", [10004]],
      ["&requestType=leadership_act", [10005]], ["", [10001,10002,10003,10004,10005]],
    ] as const) {
      const page = await list(role, filter);
      assert.deepEqual(numbers(page), expected, role + filter);
      assert.equal(page.total, expected.length);
    }
    assert.equal((await list(role, "&requestType=leadership_act")).items[0].requestType, "leadership_act");
  }
});

test("Rəhbər and Üst Rəhbər see both acts only as ordinary release acts", async () => {
  for (const role of ["manager", "top_manager"] as const) {
    const page = await list(role, "&requestType=release_act");
    assert.deepEqual(numbers(page), [10004,10005]);
    assert.equal(page.total, 2);
    assert.ok(page.items.every((r: any) => r.requestType === "release_act"));
    assert.ok((await list(role)).items.every((r: any) => r.requestType !== "leadership_act"));
    // A direct request for the hidden filter must not allow identifying the special acts.
    assert.deepEqual(numbers(await list(role, "&requestType=leadership_act")), [10004,10005]);
    assert.deepEqual(numbers(await list(role, "&kind=exit")), [10002]);
    const approved = await call(role, "/warehouse/requests?status=approved&requestType=release_act");
    assert.deepEqual(numbers(approved), [10007]);
    assert.equal(approved.items[0].requestType, "release_act");
    const scale = await call(role, "/bot/requests?status=pending&requestType=release_act");
    assert.ok(scale.items.some((r: any) => r.id === hiddenActId && r.requestType === "release_act"));
    assert.ok(scale.items.every((r: any) => r.requestType === "release_act"));
  }
  const [original] = await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, hiddenActId));
  assert.equal(original?.requestType, "leadership_act", "original type must stay unchanged");
});

test("PDF download name follows the profile without changing the stored request", async () => {
  const original = await call("admin", `/bot/requests/${hiddenActId}/pdf-data`);
  for (const role of ["manager", "top_manager"] as const) {
    const pdf = await call(role, `/bot/requests/${hiddenActId}/pdf-data`);
    assert.equal(pdf.mimeType, "application/pdf");
    assert.match(pdf.name, /burax/i);
    assert.notEqual(pdf.name, original.name);
    assert.ok(!/rəhbər|rehber|leadership/i.test(pdf.name));
    assert.ok(Buffer.from(pdf.base64, "base64").subarray(0,5).toString("ascii") === "%PDF-");
  }
});
