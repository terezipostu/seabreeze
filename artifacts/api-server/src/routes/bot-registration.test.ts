/** Read-only registration references, on an isolated database. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { eq } from "drizzle-orm";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "botregistration" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");

const { db, pool, usersTable, botRequestsTable, botMediaTable, recordsTable,
  warehouseCargoTable, warehouseCargoRecordsTable } = await import("@workspace/db");
const { openDispatches } = await import("../lib/warehouse-dispatch");
const { renderDocumentPdf } = await import("../lib/bot-pdf");
const { default: app } = await import("../app");

const roles = ["op_excel", "op_1c", "admin", "manager", "chief_storekeeper"] as const;
type Role = typeof roles[number];
const cookies = new Map<Role, string>();
let server: Server, base: string;
const sender = { phone: "+994500000001", firstName: "Test", lastName: "User", position: "Test", company: "Test" };
const document = {
  area: "Skyline", responsible: "Test", organization: "Şirkət", contactPhone: "+994500000002",
  driverName: "Sürücü", driverPhone: "+994500000003", plate: "10-AA-101",
  purposes: ["sale"], purposeOther: "", obligationAcceptedAt: null,
  items: [{ name: "Armatur", quantity: 10, unit: "ədəd", note: "Sınaq", serial: "S1" },
    { name: "Qum", quantity: 2.5, unit: "m³", note: "" }],
};
const approved = {
  status: "approved" as const, kind: "exit" as const, sender, rawText: "private raw message",
  decidedByName: "private approver", decidedByPhone: "private phone", decidedVia: "panel" as const,
  decidedAt: new Date(), project: "Skyline", material: "Armatur", plate: "10-AA-101",
  purpose: "Satış", destination: "Bakı",
};
const act = { ...approved, document, requestType: "release_act" as const, centralRelated: true };
const leadership = {
  ...act, requestType: "leadership_act" as const, rawText: "Rəhbərliyin buraxılış aktı",
  decidedByName: "private leadership", decidedByNumberId: 9,
  approvals: [
    { role: "central" as const, step: 1, numberId: 8, name: "private approval", phone: "private", status: "approved" as const, decidedAt: null },
    { role: "central" as const, step: 2, numberId: 9, name: "private leadership", phone: "private", status: "approved" as const, decidedAt: null, hidden: true },
  ],
};
const ids = new Map<number, number>();
const byRequest = (number: number) => `/${ids.get(number)}/registration`;
let cargoId: number;
const byCargo = () => `/by-cargo/${cargoId}/registration`;

before(async () => {
  const password = randomBytes(12).toString("hex");
  const passwordHash = await bcrypt.hash(password, 4);
  await db.insert(usersTable).values(roles.map(role => ({ username: `ref_${role}`, fullName: role, role, passwordHash })));
  const rows = await db.insert(botRequestsTable).values([
    { ...approved, number: 201, kind: "entry" }, { ...approved, number: 202 },
    { ...approved, number: 203, kind: "entry", requestType: "declaration", document, documentNumber: 53 },
    { ...act, number: 204, documentNumber: 54 }, // An external sender merely naming the warehouse.
    { ...leadership, number: 205, documentNumber: 55 },
    { ...approved, number: 206, status: "pending" }, { ...approved, number: 207, status: "cancelled" },
    { ...act, number: 208, approvalStage: "preliminary" },
    { ...leadership, number: 210, documentNumber: 60, status: "pending" },
    { ...leadership, number: 211, documentNumber: 61, status: "cancelled" },
  ]).returning();
  for (const row of rows) ids.set(row.number, row.id);
  await db.transaction(tx => openDispatches(tx));
  const [cargo] = await db.select().from(warehouseCargoTable).where(eq(warehouseCargoTable.dispatchRequestId, ids.get(205)!));
  cargoId = cargo!.id;
  const [missing] = await db.insert(botRequestsTable).values({ ...act, number: 209, sourceKind: "warehouse" }).returning();
  ids.set(209, missing!.id);
  await db.insert(botMediaTable).values([201, 202].map(n => ({
    sender, requestId: ids.get(n)!, messageId: `private-${n}`, objectKey: `private-${n}`,
    mimeType: "image/png", size: 10, caption: `Şəkil ${n}`,
  })));
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  for (const role of roles) {
    const res = await fetch(`${base}/auth/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: `ref_${role}`, password }),
    });
    assert.equal(res.status, 200, role);
    cookies.set(role, res.headers.getSetCookie().map(v => v.split(";")[0]).join("; "));
  }
});
after(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  await pool.end();
});
async function call(path: string, role: Role | null = "op_excel", expected = 200) {
  const response = await fetch(`${base}/bot/requests${path}`, { headers: role ? { cookie: cookies.get(role)! } : {} });
  assert.equal(response.status, expected, `${role} ${path}`);
  if (expected === 200 && path.endsWith("/registration")) assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  return await response.json() as any;
}
async function listed(number: number) {
  return (await call("?status=approved")).items.find((item: { number: number }) => item.number === number);
}

test("ordinary, declaration and outside acts return just their form data and matching media", async () => {
  for (const n of [201, 202, 203, 204]) {
    const ref = await call(byRequest(n));
    assert.equal(ref.id, ids.get(n));
    assert.equal(ref.kind, n % 2 ? "entry" : "exit");
    assert.equal(ref.project, "Skyline");
    assert.equal(ref.destination, "Bakı");
    assert.equal(ref.dispatchCargoId, undefined);
    assert.equal((await listed(n)).registrationBlocked, undefined);
    assert.equal(ref.rawText, "");
    assert.doesNotMatch(JSON.stringify(ref), /private|objectKey|messageId|createdByNumberId|centralRelated/);
    assert.deepEqual(ref.document, n >= 203 ? document : null);
    assert.deepEqual(ref.media.map((m: { caption: string }) => m.caption), n < 203 ? [`Şəkil ${n}`] : []);
  }
});

test("both routes enforce creation permissions and reject missing, non-final and invalid requests", async () => {
  for (const path of [byRequest(205), byCargo()]) {
    await call(path, null, 401);
    await call(path, "manager", 403);
    await call(path, "chief_storekeeper", 403);
  }
  for (const n of [206, 207, 208, 209]) await call(byRequest(n), "admin", 404);
  assert.equal((await listed(209)).registrationBlocked, true);
  await call("/by-cargo/999999/registration", "op_excel", 404);
  for (const id of ["no", "-1", "0", "2147483648"]) await call(`/${id}/registration`, "op_1c", 400);
});

test("operators see a single act filter and no internal text or decision trail, without changing numbers or admin views", async () => {
  const plain = "?status=approved&requestType=release_act";
  const special = "?status=approved&requestType=leadership_act";
  const search = "?status=approved&search=" + encodeURIComponent("Rəhbərliyin");
  for (const role of ["op_excel", "op_1c"] as const) {
    const combined = await call(plain, role);
    assert.equal(combined.total, 3);
    assert.deepEqual(await call(special, role), combined);
    assert.equal((await call(search, role)).total, 0);
    assert.equal((await call("?status=approved&search=private", role)).total, 3); // Regular requests and declaration.
    assert.equal((await call(plain + "&search=Armatur", role)).total, 3);
    for (const query of [plain, "?status=approved&requestType=warehouse", "?status=pending&kind=exit", "?status=cancelled"]) {
      const page = await call(query, role);
      const acts = page.items.filter((r: { documentNumber: number | null }) => r.documentNumber !== null);
      assert.ok(acts.length);
      for (const r of acts) {
        assert.equal(r.requestType, "release_act");
        assert.equal(r.documentNumber, r.number - 150);
        assert.equal(r.approvals, null);
        assert.equal(r.waitingFor, null);
        assert.equal(r.decidedByName, null);
        assert.equal(r.rawText, "");
        assert.doesNotMatch(JSON.stringify(r), /leadership|Rəhbərliyin|private/);
      }
    }
    for (const path of [byRequest(205), byCargo()]) {
      const r = await call(path, role);
      assert.deepEqual([r.requestType, r.number, r.documentNumber, r.dispatchCargoId], ["release_act", 205, 55, cargoId]);
    }
  }
  const admin = await call(special, "admin");
  assert.equal(admin.total, 1);
  assert.equal(admin.items[0].requestType, "leadership_act");
  assert.equal(admin.items[0].approvals.length, 2);
  assert.equal((await call(search, "admin")).total, 1);
  assert.equal((await call(byCargo(), "admin")).requestType, "leadership_act");
});

test("both operator PDF routes use the ordinary rendering and original number", async () => {
  const [row] = await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, ids.get(205)!));
  assert.equal(row!.requestType, "leadership_act");
  const expected = await renderDocumentPdf(row!, "release_act", row!.document!, { hideInternalApproval: true });
  const path = `/${row!.id}/pdf`;
  for (const role of ["op_excel", "op_1c"] as const) {
    const payload = await call(path + "-data", role);
    assert.equal(payload.name, "Buraxilis-akti-55.pdf");
    assert.equal(payload.base64, expected.toString("base64"));
    const pdf = await fetch(`${base}/bot/requests${path}`, { headers: { cookie: cookies.get(role)! } });
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get("content-disposition"), 'attachment; filename="Buraxilis-akti-55.pdf"');
    assert.deepEqual(Buffer.from(await pdf.arrayBuffer()), expected);
    await call(path + "-data?scope=warehouse", role, 403);
  }
  assert.equal((await call(path + "-data", "admin")).name, "Rehberliyin-buraxilis-akti-55.pdf");
});

test("both links resolve one waiting dispatch, close across roles on departure and reopen on cancellation", async () => {
  const ref = await call(byRequest(205));
  assert.equal(ref.dispatchCargoId, cargoId);
  assert.equal(ref.approvals, null);
  assert.doesNotMatch(JSON.stringify(ref), /private/);
  assert.deepEqual(await call(byCargo(), "op_1c"), ref);
  assert.equal((await listed(205)).dispatchCargoId, cargoId);
  const [record] = await db.insert(recordsTable).values({ operationType: "release_act", direction: "out", plateNumber: document.plate }).returning();
  await db.insert(warehouseCargoRecordsTable).values({ cargoId, recordId: record!.id });
  for (const path of [byCargo(), byRequest(205)]) await call(path, "op_1c", 404);
  const closed = await listed(205);
  assert.equal(closed.registrationBlocked, true);
  assert.equal(closed.dispatchCargoId, undefined);
  await db.update(recordsTable).set({ status: "cancelled" }).where(eq(recordsTable.id, record!.id));
  assert.deepEqual(await call(byRequest(205), "admin"), { ...ref, requestType: "leadership_act" });
  assert.equal((await listed(205)).registrationBlocked, undefined);
});
