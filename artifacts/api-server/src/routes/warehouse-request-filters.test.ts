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

const { db, pool, usersTable, botRequestsTable, botNumbersTable, centralStaffTable } = await import("@workspace/db");
const { eq } = await import("drizzle-orm");
const { default: app } = await import("../app");

const roles = ["admin", "super_admin", "chief_storekeeper", "material_coordinator", "warehouse_inspector", "work_executor", "storekeeper_assistant", "site_storekeeper", "manager", "top_manager"] as const;
type TestRole = typeof roles[number];
const cookies = new Map<TestRole, string>();
let server: Server, base: string;
let hiddenActId: number, outsiderActId: number;
const sender = { phone: "+994500000099", firstName: "Test", lastName: "Sender", position: "Test", company: "Test" };
const document = { area: "Mərkəzi Anbar", responsible: "Test", purposes: ["sale"], purposeOther: "", items: [{ name: "Qum", quantity: 2, unit: "ton", note: "" }], obligationAcceptedAt: null };
const shared = { sender, rawText: "filter fixture", centralRelated: true, createdAt: new Date("2026-01-15T10:00:00Z") };

before(async () => {
  const password = randomBytes(12).toString("hex");
  const passwordHash = await bcrypt.hash(password, 4);
  await db.insert(usersTable).values(roles.map(role => ({ username: `wf_${role}`, fullName: role, role, passwordHash })));
  const [chief, employee, outsider, former] = await db.insert(botNumbersTable).values([
    { ...sender, phone: "+994500001001", kind: "warehouse" },
    { ...sender, phone: "+994500001002", kind: "storekeeper" },
    { ...sender, phone: "+994500001003", kind: "request" },
    { ...sender, phone: "+994500001004", kind: "request" },
  ]).returning();
  await db.insert(centralStaffTable).values([
    { botNumberId: chief!.id, isChief: true },
    { botNumberId: employee!.id, chiefNumberId: chief!.id },
  ]);
  const stepOne = { role: "central" as const, numberId: chief!.id, name: "Chief", phone: chief!.phone, status: "approved" as const, decidedAt: "2026-01-15T10:01:00Z", step: 1 };
  const externalApproval = { role: "central" as const, numberId: chief!.id, name: "Chief", phone: chief!.phone, status: "approved" as const, decidedAt: "2026-01-15T10:01:00Z" };
  const rows = await db.insert(botRequestsTable).values([
    { ...shared, number: 10001, kind: "entry", requestType: "regular", sourceKind: "warehouse" },
    { ...shared, number: 10002, kind: "exit", requestType: "regular" },
    { ...shared, number: 10003, kind: "entry", requestType: "declaration", document, documentNumber: 10003 },
    { ...shared, number: 10004, kind: "exit", requestType: "release_act", document, documentNumber: 10004, createdByNumberId: employee!.id, approvals: [stepOne] },
    { ...shared, number: 10005, kind: "exit", requestType: "leadership_act", document, documentNumber: 10005, createdByNumberId: employee!.id },
    { ...shared, number: 10006, kind: "exit", requestType: "release_act", document, documentNumber: 10006, centralRelated: false },
    { ...shared, number: 10007, kind: "exit", requestType: "leadership_act", document, documentNumber: 10007, status: "approved", createdByNumberId: employee!.id },
    { ...shared, number: 10008, kind: "exit", requestType: "release_act", document, documentNumber: 10008, createdByNumberId: outsider!.id, approvals: [externalApproval] },
    { ...shared, number: 10009, kind: "exit", requestType: "release_act", document, documentNumber: 10009, createdByNumberId: former!.id, approvals: [stepOne], status: "cancelled" },
    { ...shared, number: 10010, kind: "exit", requestType: "release_act", document, documentNumber: 10010, createdByNumberId: outsider!.id, approvals: [externalApproval], status: "approved" },
    { ...shared, number: 10011, kind: "exit", requestType: "release_act", document, documentNumber: 10011, sourceKind: "warehouse", status: "approved", createdByNumberId: chief!.id },
    { ...shared, number: 10012, kind: "entry", requestType: "declaration", document, documentNumber: 10012, status: "cancelled" },
  ]).returning();
  hiddenActId = rows.find(r => r.number === 10005)!.id;
  outsiderActId = rows.find(r => r.number === 10008)!.id;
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

test("warehouse staff and admins retain separate original act numbers and filters", async () => {
  for (const role of roles.filter(r => r !== "manager" && r !== "top_manager")) {
    for (const [filter, expected] of [
      ["&kind=entry", []], ["&kind=exit", []],
      ["&requestType=regular", []], ["&requestType=declaration", []],
      ["&requestType=release_act", [10004]],
      ["&requestType=leadership_act", [10005]],
      ["", [10004,10005]],
    ] as const) {
      const page = await list(role, filter);
      assert.deepEqual(numbers(page), expected, role + filter);
      assert.equal(page.total, expected.length);
    }
    const leadership = (await list(role, "&requestType=leadership_act")).items[0];
    assert.equal(leadership.requestType, "leadership_act");
    assert.equal(leadership.documentNumber, 10005);
    assert.deepEqual(numbers(await call(role, "/warehouse/requests?status=approved&requestType=release_act")), [10011]);
    assert.deepEqual(numbers(await call(role, "/warehouse/requests?status=approved&requestType=leadership_act")), [10007]);
    assert.deepEqual(numbers(await call(role, "/warehouse/requests?status=approved")), [10007,10011]);
    assert.deepEqual(numbers(await call(role, "/warehouse/requests?status=cancelled")), [10009]);
    assert.deepEqual(await call(role, "/warehouse/requests/count"), { pending: 2 });
  }
});

test("management sees both warehouse acts as one register, with identical sequential request and act numbers", async () => {
  for (const role of ["manager", "top_manager"] as const) {
    const combined = await list(role, "&requestType=release_act");
    assert.deepEqual(combined.items.map((r: any) => r.number), [2,1]);
    assert.deepEqual(numbers(combined), [1,2]);
    assert.equal(combined.total, 2);
    const beyond = await list(role, "&requestType=release_act&page=2");
    assert.deepEqual(beyond.items, []);
    assert.equal(beyond.total, 2);
    assert.ok(combined.items.every((r: any) => r.requestType === "release_act" && r.documentNumber === r.number && r.waitingFor === null));
    assert.equal(combined.items[0].id, hiddenActId);
    for (const filter of ["", "&requestType=leadership_act"]) {
      assert.deepEqual(numbers(await list(role, filter)), [1,2]);
    }
    for (const filter of ["&kind=entry", "&kind=exit", "&requestType=regular", "&requestType=declaration"]) {
      assert.equal((await list(role, filter)).total, 0);
    }
    const approved = await call(role, "/warehouse/requests?status=approved&requestType=release_act");
    const cancelled = await call(role, "/warehouse/requests?status=cancelled&requestType=release_act");
    assert.deepEqual(approved.items.map((r: any) => r.number), [5,3]);
    assert.deepEqual(numbers(cancelled), [4]);
    for (const row of [...approved.items, ...cancelled.items]) {
      assert.equal(row.requestType, "release_act");
      assert.equal(row.number, row.documentNumber);
    }
    assert.deepEqual(numbers(await call(role, "/warehouse/requests?status=approved&requestType=leadership_act")), [3,5]);
    assert.deepEqual(await call(role, "/warehouse/requests/count"), { pending: 2 });
    // The date-filtered pending list and the unfiltered list share the series.
    assert.deepEqual(numbers(await call(role, "/warehouse/requests?status=pending")), [1,2]);
    const scale = await call(role, "/bot/requests?status=pending&requestType=release_act");
    assert.ok(scale.items.some((r: any) => r.id === hiddenActId && r.requestType === "release_act" && r.number === 10005));
    assert.ok(scale.items.every((r: any) => r.requestType === "release_act"));
  }
  const [original] = await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, hiddenActId));
  assert.equal(original?.requestType, "leadership_act");
  assert.equal(original?.number, 10005);
  assert.equal(original?.documentNumber, 10005);
});

test("warehouse-only profiles cannot open an outsider's central-area act directly", async () => {
  const res = await fetch(`${base}/api/bot/requests/${outsiderActId}/pdf-data`, { headers: { cookie: cookies.get("chief_storekeeper")! } });
  assert.equal(res.status, 403);
  // Global request access remains unchanged.
  const scale = await call("admin", "/bot/requests?status=pending&requestType=release_act");
  assert.ok(scale.items.some((r: any) => r.id === outsiderActId));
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
    const warehousePdf = await call(role, `/bot/requests/${hiddenActId}/pdf-data?scope=warehouse`);
    assert.equal(warehousePdf.name, "Buraxilis-akti-2.pdf");
    assert.equal(warehousePdf.mimeType, "application/pdf");
    assert.ok(Buffer.from(warehousePdf.base64, "base64").subarray(0,5).toString("ascii") === "%PDF-");
    const denied = await fetch(`${base}/api/bot/requests/${outsiderActId}/pdf-data?scope=warehouse`, { headers: { cookie: cookies.get(role)! } });
    assert.equal(denied.status, 403);
  }
});


test("Tərəzi Anbar filter includes both central act types and legacy warehouse requests, without widening approval visibility", async () => {
  // A new central act still in preliminary approval must not bypass the
  // existing final-stage condition merely because it belongs to the warehouse.
  const [preliminary] = await db.insert(botRequestsTable).values({
    ...shared, number: 10013, kind: "exit", requestType: "release_act",
    document, documentNumber: 10013, approvalStage: "preliminary",
  }).returning();
  try {
    const range = "&dateFrom=2026-01-15&dateTo=2026-01-15";
    for (const role of ["admin", "super_admin", "manager", "top_manager"] as const) {
      for (const [status, expected] of [
        ["pending", [10001, 10004, 10005, 10008]],
        ["approved", [10007, 10010, 10011]],
        ["cancelled", [10009]],
      ] as const) {
        const result = await call(role, `/bot/requests?requestType=warehouse&status=${status}${range}`);
        assert.deepEqual(numbers(result), expected, role + ": " + status);
        assert.equal(result.total, expected.length);
        assert.equal(new Set(result.items.map((r: any) => r.id)).size, expected.length);
      }
      const search = await call(role, "/bot/requests?requestType=warehouse&status=pending&search=10004" + range);
      assert.deepEqual(numbers(search), [10004]);
      assert.equal((await call(role, "/bot/requests?requestType=warehouse&status=pending&dateFrom=2001-01-01&dateTo=2001-01-01")).total, 0);
    }
    // The individual act filters still contain their original rows.
    const ordinary = await call("admin", "/bot/requests?requestType=release_act&status=pending" + range);
    const leadership = await call("admin", "/bot/requests?requestType=leadership_act&status=pending" + range);
    assert.deepEqual(numbers(ordinary), [10004, 10006, 10008]);
    assert.deepEqual(numbers(leadership), [10005]);
    assert.equal(ordinary.items.some((r: any) => r.id === preliminary!.id), false);
    // The warehouse department remains staff-created acts only.
    assert.deepEqual(numbers(await list("admin")), [10004, 10005]);
  } finally {
    await db.delete(botRequestsTable).where(eq(botRequestsTable.id, preliminary!.id));
  }
});

test("startup projects just the two finalized staff acts once for every warehouse reader", async () => {
  const { openDispatches } = await import("../lib/warehouse-dispatch");
  await Promise.all([db.transaction(tx => openDispatches(tx)), db.transaction(tx => openDispatches(tx))]);
  for (const role of roles) {
    const overview = await call(role, "/cargo/overview?direction=outgoing&dateFrom=2026-01-15&dateTo=2026-01-15");
    assert.deepEqual(overview.summary, { total: 2, incoming: 0, outgoing: 2 }, role);
    const numbers = overview.items.map((r: any) => r.dispatch.requestNumber);
    assert.deepEqual(numbers, role === "manager" || role === "top_manager" ? [5, 3] : [10011, 10007]);
    for (const row of overview.items) {
      assert.equal(row.dispatch.status, "waiting");
      const detail = await call(role, "/cargo/" + row.id);
      assert.deepEqual(detail.dispatch, row.dispatch);
      assert.equal(detail.history.length, 1);
      assert.equal(detail.records.length, 0);
    }
  }
});
