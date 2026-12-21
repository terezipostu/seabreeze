import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import bcrypt from "bcryptjs";
import { CreateRecordResponse, ListRecordsResponse, GetScaleReportResponse } from "@workspace/api-zod";
import { prepareTestDatabase } from "@workspace/db/testing";
import { stableGrossHex } from "@workspace/scale/testing";

process.env.DATABASE_URL = await prepareTestDatabase({ label: "record_admin" });
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.SESSION_SECRET = randomBytes(24).toString("hex");

const { db, pool, usersTable, recordsTable, recordLinesTable } = await import("@workspace/db");
const { default: app } = await import("../app");
const roles = ["admin", "super_admin", "manager", "op_excel", "op_1c"] as const;
type Role = typeof roles[number];
const cookies = new Map<Role, string>();
let server: Server;
let base: string;

before(async () => {
  const password = randomBytes(16).toString("hex");
  const passwordHash = await bcrypt.hash(password, 4);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  for (const role of roles) {
    const username = "local_" + role;
    await db.insert(usersTable).values({ username, fullName: role, role, passwordHash, deviceApproval: false });
    const res = await fetch(base + "/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }),
    });
    await res.text();
    assert.equal(res.status, 200, role);
    cookies.set(role, res.headers.getSetCookie().map(v => v.split(";")[0]).join("; "));
  }
});

after(async () => {
  server?.close();
  await pool.end();
});

const get = (path: string, role: Role = "admin") => fetch(base + path, { headers: { cookie: cookies.get(role)! } });
const post = (path: string, body: unknown, role: Role = "admin") => fetch(base + path, {
  method: "POST", headers: { "Content-Type": "application/json", cookie: cookies.get(role)! }, body: JSON.stringify(body),
});
const day = "2021-06-30";
const range = `dateFrom=${day}&dateTo=${day}`;
const invoice = {
  operationType: "invoice", direction: "in", entryAt: day + "T00:01:00+04:00", plateNumber: "10-AA-884",
  vehicleMake: "KamAZ", driverName: "Test", senderCompanyName: "Sınaq MMC", receiverCompanyName: "İnşaat",
  projectName: "Sınaq layihəsi", documentNo: "INV-1", lines: [{ productName: "Çınqıl", quantity: 3, unit: "kg" }],
};
const reading = {
  kind: "gross", clientKey: "admin-test-scale-00001", weightKg: 25000, rawHex: stableGrossHex(25000), readAt: new Date(),
};
const scale = { ...invoice, operationType: "scale", documentNo: undefined, readings: [reading], lines: [{ productName: "Qum" }] };

async function create(input: object, role: Role = "admin") {
  const res = await post("/records", input, role);
  const json = await res.json();
  assert.equal(res.status, 201, JSON.stringify(json));
  return CreateRecordResponse.parse(json);
}
async function pdf(id: number, role: Role, pages = 1) {
  const res = await get(`/records/${id}/pdf`, role);
  const buffer = Buffer.from(await res.arrayBuffer());
  assert.equal(res.status, 200, res.status === 200 ? undefined : buffer.toString());
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  assert.match(res.headers.get("content-disposition") ?? "", new RegExp(`attachment;.*SeaBreeze-${id}\\.pdf`));
  assert.equal(buffer.subarray(0, 5).toString(), "%PDF-");
  assert.equal(buffer.toString("latin1").match(/\/Type \/Page\b/g)?.length, pages);
}

test("only administrators can register missing entries for past dates; filter, order, and reports use Baku event time", async () => {
  const confirmed = await post("/scale/connection/confirm", reading);
  assert.equal(confirmed.status, 200, await confirmed.text());
  for (const [role, record] of [["op_excel", invoice], ["op_1c", scale]] as const) {
    const res = await post("/records", record, role);
    assert.equal(res.status, 400);
    assert.match(await res.text(), /Bakı tarixi/);
  }
  const oldDenied = await post("/records", { ...invoice, entryAt: "1970-01-01T08:00:00Z" }, "op_excel");
  assert.equal(oldDenied.status, 400);
  assert.match(await oldDenied.text(), /Giriş vaxtı düzgün deyil/);
  // Deliberately create in the opposite order from the required display order.
  const late = await create({ ...invoice, operationType: "scale_receipt", documentNo: "PAPER-1", direction: "out",
    entryAt: undefined, exitAt: day + "T23:59:00+04:00" });
  const early = await create(invoice, "super_admin");
  const midday = await create({ ...scale, entryAt: day + "T12:10:00+04:00" });
  assert.equal(late.entryAt, null);
  assert.equal(new Date(late.exitAt!).toISOString(), "2021-06-30T19:59:00.000Z");
  assert.equal(new Date(early.entryAt!).toISOString(), "2021-06-29T20:01:00.000Z");
  assert.ok(new Date(early.createdAt).getTime() > new Date(early.entryAt!).getTime());
  const list = ListRecordsResponse.parse(await (await get("/records?" + range)).json());
  assert.deepEqual(list.items.map(r => r.id), [late.id, midday.id, early.id]);
  const report = GetScaleReportResponse.parse(await (await get("/reports/scale?kind=project&" + range)).json());
  assert.equal(report.totals.records, 3);
  const old = await create({ ...invoice, entryAt: "1999-12-31T21:00:00+04:00", documentNo: "OLDER" });
  const oldList = ListRecordsResponse.parse(await (await get("/records?dateFrom=1999-12-31&dateTo=1999-12-31")).json());
  assert.deepEqual(oldList.items.map(r => r.id), [old.id]);
  await pdf(late.id, "admin");
  await pdf(early.id, "super_admin");
  await pdf(midday.id, "admin");
});

test("all remaining paper categories use the selected event and can be downloaded", async () => {
  for (const operationType of ["act", "machinery", "customs", "entry_decl", "release_act"]) {
    const direction = operationType === "release_act" ? "out" : "in";
    const timestamp = "2020-02-29T00:30:00+04:00";
    const record = await create({
      ...invoice, operationType, direction, documentNo: operationType === "machinery" ? undefined : "TEST-" + operationType,
      entryAt: direction === "in" ? timestamp : undefined, exitAt: direction === "out" ? timestamp : undefined,
    });
    assert.equal(new Date((record.entryAt ?? record.exitAt)!).toISOString(), "2020-02-28T20:30:00.000Z");
    await pdf(record.id, "admin");
  }
});

test("official record PDFs require admin access and also support long archived, cancelled documents", async () => {
  const [archive] = await db.insert(recordsTable).values({
    operationType: "unassigned", origin: "historical_excel", operationDate: new Date("2022-01-01T12:00:00Z"),
    status: "cancelled", cancelReason: "Sınaq", plateNumber: "10BB777", originalReceiptNo: "TEST-2",
  }).returning();
  const id = archive!.id;
  await db.insert(recordLinesTable).values(Array.from({ length: 20 }, (_, i) => ({
    recordId: id, productName: "Məhsul " + i, quantity: i + 1, unit: "kg" as const,
  })));
  const path = `/records/${id}/pdf`;
  assert.equal((await fetch(base + path)).status, 401);
  for (const role of ["manager", "op_excel", "op_1c"] as const) {
    assert.equal((await get(path, role)).status, 403);
  }
  assert.equal((await get("/records/2147483647/pdf")).status, 404);
  await pdf(id, "admin", 2);
});
