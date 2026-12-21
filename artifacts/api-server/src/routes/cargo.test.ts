/**
 * One isolated database, real HTTP routes and signed Cloud API notifications.
 * Hand-derived fixture: cargo 1 = two incoming invoice pages, cargo 2 = one
 * outgoing page, cargo 3 = opened in the panel. One closed weighing is
 * 25,000 gross - 10,000 tare = 15,000 net kg, one invoice = 2,600 document kg.
 * Linking, relinking, cancelling cargo and unlinking must not change reports.
 * Warehouse manager reads the same cargo but cannot change anything or read
 * unlinked records, unrelated media, colleagues, or any other department.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { stableGrossHex } from "@workspace/scale/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";
import { baku, reading, receiptNo } from "../test/records-fixture";
import { rowCells } from "../test/xlsx";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "cargo" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, usersTable, botNumbersTable, botMediaTable, warehouseCargoTable,
  warehouseCargoRecordsTable, warehouseCargoHistoryTable, activityLogTable } = await import("@workspace/db");
const { eq, count } = await import("drizzle-orm");
const { ROLE_PERMISSIONS } = await import("../lib/permissions");
const { botServices } = await import("../lib/bot-intake");
const { default: router } = await import("./index");
const { default: writingRouter } = await import("./writing");
const { default: app } = await import("../app");
const fake = new WhatsAppTestServer();
const files = new Map<string, Buffer>();
const oldStorage = botServices.storage;
const cookies: Record<string, string> = {};
const ids: Record<string, number> = {};
let server: Server, base = "", messageNo = 0;
let incoming = 0, outgoing = 0, panel = 0, scaleRecord = 0, invoiceRecord = 0;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const password = randomBytes(16).toString("hex");
const text = (body: string) => ({ type: "text", text: { body } });
const button = (id: string) => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id } } });
const image = { type: "image", image: { id: "page", caption: "Qaimə" } };
async function api(path: string, as = "admin", body?: unknown, method = body === undefined ? "GET" : "POST") {
  const response = await fetch(`${base}/api${path}`, {
    method, headers: { cookie: cookies[as] ?? "", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = response.headers.get("content-type")?.includes("application/json") ? await response.json() as any : null;
  return { status: response.status, json, response };
}
async function ok(path: string, as = "admin", body?: unknown, method?: string, status = 200) {
  const result = await api(path, as, body, method);
  assert.equal(result.status, status, `${method ?? "GET"} ${path}: ${JSON.stringify(result.json)}`);
  return result.json;
}
async function send(content: Record<string, unknown>, from = "994500000003", id = `cargo-message-${++messageNo}`) {
  const response = await fake.notify(`${base}/api/bot/webhook`, fake.envelope(from, id, content));
  assert.equal(response.status, 200, await response.text());
}
async function sameCargo(id: number) {
  const a = await ok(`/cargo/${id}`);
  for (const role of ["warehouse", "scale", "doc", "manager", "top", "root"]) {
    const b = await ok(`/cargo/${id}`, role);
    assert.equal(b.number, a.number);
    assert.equal(b.status, a.status);
    assert.equal(b.list, a.list);
    assert.deepEqual(b.media, a.media);
    if (["warehouse", "root", "manager", "top"].includes(role)) assert.deepEqual(b, a);
  }
  return a;
}
const invoice = () => ({
  operationType: "invoice", direction: "in", entryAt: baku("16.03.2026 09:00").toISOString(),
  plateNumber: "20-BB-010", vehicleMake: "Ford Transit", driverName: "Səbuhi Rzayev",
  senderCompanyName: "Tikinti Təchizat MMC", receiverCompanyName: "SeaBreeze Construction",
  projectName: "Ada layihəsi", documentNo: "QM-1001", documentWeightKg: 2600,
  lines: [{ productName: "Armatur", quantity: 2.6, unit: "ton" }],
});
const scale = (key: string) => ({
  operationType: "scale", direction: "in", entryAt: baku("16.03.2026 08:10").toISOString(),
  plateNumber: "10-AA-001", vehicleMake: "KamAZ", driverName: "Rəşad Əliyev",
  senderCompanyName: "Qum Karxanası MMC", projectName: "Ada layihəsi",
  readings: [reading(key, "gross", 25000, "16.03.2026 08:10")], lines: [{ productName: "Qum" }],
});
const reportPath = "/reports/scale?kind=period&dateFrom=2026-03-16&dateTo=2026-03-16";
let reportBefore: unknown;

before(async () => {
  await fake.start();
  process.env["WHATSAPP_APP_SECRET"] = fake.secret;
  process.env["WHATSAPP_VERIFY_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_ACCESS_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_TEST_API_URL"] = fake.url;
  fake.files.set("page", png);
  botServices.storage = {
    configured: () => true, async put(key, bytes) { files.set(key, bytes); },
    async get(key) { return files.get(key)!; }, async remove(key) { files.delete(key); },
  };
  const passwordHash = await bcrypt.hash(password, 4);
  for (const [key, role] of [["admin", "admin"], ["root", "super_admin"], ["scale", "op_1c"],
    ["doc", "op_excel"], ["manager", "manager"], ["top", "top_manager"]] as const) {
    const [user] = await db.insert(usersTable).values({ username: `cargo_${key}`, fullName: key, role, passwordHash }).returning();
    ids[key] = user!.id;
  }
  await db.insert(botNumbersTable).values([
    { phone: "+994500000003", firstName: "Anbar", lastName: "Müdiri", position: "Müdir", company: "Şirkət", kind: "warehouse" },
    { phone: "+994500000004", firstName: "İkinci", lastName: "Müdir", position: "Müdir", company: "Şirkət", kind: "warehouse" },
    { phone: "+994500000001", firstName: "Digər", lastName: "Göndərən", position: "İşçi", company: "Şirkət", kind: "standard" },
  ]);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const key of Object.keys(ids)) {
    const result = await api("/auth/login", key, { username: `cargo_${key}`, password });
    assert.equal(result.status, 200);
    cookies[key] = result.response.headers.getSetCookie().map(v => v.split(";")[0]).join("; ");
  }
  // The Mərkəzi anbar department account: «Baş anbardar» (26.11.2026: the old «Mərkəzi Anbar Müdiri» role was deleted); it only views.
  const [user] = await db.insert(usersTable).values({ username: "cargo_warehouse", fullName: "Anbar Müdiri", firstName: "Anbar", lastName: "Müdiri", role: "chief_storekeeper", passwordHash }).returning();
  ids.warehouse = user!.id;
  const login = await api("/auth/login", "warehouse", { username: "cargo_warehouse", password });
  assert.equal(login.status, 200);
  cookies.warehouse = login.response.headers.getSetCookie().map(v => v.split(";")[0]).join("; ");
});
after(async () => {
  botServices.storage = oldStorage;
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close();
  await pool.end();
});

test("the new role is denied by default across every registered route", async () => {
  assert.deepEqual(ROLE_PERMISSIONS.chief_storekeeper, ["warehouse.view", "warehouse.export"]);
  const exceptions = new Map([
    ["get /live/changes", 406], ["get /healthz", 200], ["post /auth/login", 400], ["get /auth/device-status", 400],
    ["post /auth/device-location", 400], ["get /auth/me", 200],
    ["get /meta", 200], ["get /notices/current", 200], ["put /auth/language", 400],
    ["get /bot/media/:id", 404], ["get /bot/media/:id/download", 404], ["get /bot/form/:token", 404], ["get /bot/form/:token/people", 404], ["get /bot/form/:token/suggest/:field", 404], ["post /bot/form/:token", 404], ["get /bot/pdf/:token", 404],
    ["get /cargo", 200], ["get /cargo/count", 200], ["get /cargo/overview", 200], ["get /cargo/:id", 404],
    ["get /warehouse/requests", 200], ["get /warehouse/requests/count", 200], ["get /cargo/export", 200], ["get /bot/requests/:id/pdf", 404], ["get /bot/requests/:id/pdf-data", 404],
  ]);
  let checked = 0;
  const walk = async (stack: any[], prefix = "") => {
    for (const layer of stack) {
      if (!layer.route) {
        if (layer.handle?.stack) await walk(layer.handle.stack, layer.handle === writingRouter ? "/writing" : prefix);
        continue;
      }
      const paths: string[] = [layer.route.path].flat().map(path => prefix + path);
      for (const path of paths) for (const method of Object.keys(layer.route.methods)) {
        if (path === "/auth/logout") continue;
        const expected = exceptions.get(`${method} ${path}`) ?? 403;
        const response = await api(path.replace(/:[A-Za-z]+/g, "999999"), "warehouse",
          ["get", "head"].includes(method) ? undefined : {}, method.toUpperCase());
        assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(response.json)}`);
        if (expected === 403) assert.equal(response.json.error, path === "/auth/password"
          ? "Şifrəni yalnız administrator dəyişə bilər" : "Bu əməliyyat üçün icazəniz yoxdur");
        checked++;
      }
    }
  };
  await walk(router.stack);
  assert.ok(checked > 130, `only ${checked} routes checked`);
  assert.equal((await ok("/auth/me", "warehouse")).user.role, "chief_storekeeper");
  await ok(`/users/${ids.warehouse}/profile`, "warehouse");
  assert.equal((await api(`/users/${ids.warehouse}/photo`, "warehouse")).status, 404);
});

test("cargo opened by the earlier invoice flow keeps its pages, directions and ownership (the bot no longer creates new ones)", async () => {
  // The invoice conversation was replaced by the standard request flow; cargo already stored stays readable and decidable.
  const [sender] = await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, "+994500000003"));
  const who = { phone: sender!.phone, firstName: sender!.firstName, lastName: sender!.lastName, position: sender!.position, company: sender!.company };
  await db.update(botNumbersTable).set({ phoneId: "10001", lastInboundAt: new Date() }).where(eq(botNumbersTable.id, sender!.id));
  const open = async (number: number, direction: "incoming" | "outgoing", pages: number) => {
    const [row] = await db.insert(warehouseCargoTable).values({ number, direction, origin: "bot", status: "pending", statusAt: new Date(), sender: who, lastPageAt: new Date() }).returning();
    for (let page = 1; page <= pages; page += 1) {
      const key = `cargo-${number}-${page}`;
      files.set(key, png);
      await db.insert(botMediaTable).values({ messageId: key, objectKey: key, mimeType: "image/png", size: png.length, caption: "Qaimə", archive: false, sender: who, cargoId: row!.id });
    }
    return row!.id;
  };
  incoming = await open(1, "incoming", 2);
  outgoing = await open(2, "outgoing", 1);
  assert.equal((await sameCargo(incoming)).direction, "incoming");
  assert.equal((await sameCargo(outgoing)).direction, "outgoing");
  assert.equal((await sameCargo(outgoing)).status, "pending");
  assert.equal((await sameCargo(incoming)).pageCount, 2);
  assert.deepEqual(await ok("/cargo/count", "warehouse"), { pending: 2, inReview: 0, cancelled: 0, panel: 0 });
  const card = await ok(`/cargo/${incoming}`, "warehouse");
  const media = await api(`/bot/media/${card.media[0].id}`, "warehouse");
  assert.equal(media.status, 200);
  assert.deepEqual(Buffer.from(await media.response.arrayBuffer()), png);
  const [unrelated] = await db.insert(botMediaTable).values({ messageId: "unrelated", objectKey: "unrelated",
    mimeType: "image/png", size: png.length, caption: "", archive: true, sender: who }).returning();
  assert.equal((await api(`/bot/media/${unrelated!.id}`, "warehouse")).status, 403);
  // A person writing "Salam" gets the standard greeting, never the old invoice prompt.
  await send(text("Salam"));
  assert.equal(fake.lastText(), "Salam, Anbar Müdiri!");
  assert.equal((await db.select({ n: count() }).from(warehouseCargoTable))[0]!.n, 2);
});

test("scale navigation only returns permitted counters, matching the full endpoints", async () => {
  assert.equal((await api("/dashboard/navigation", "anonymous")).status, 401);
  assert.equal((await api("/dashboard/navigation", "warehouse")).status, 403);
  for (const account of ["admin", "root", "manager", "scale", "doc"]) {
    const nav = await ok("/dashboard/navigation", account);
    const permissions = (await ok("/auth/me", account)).permissions;
    const correction = permissions.includes("corrections.create") || permissions.includes("corrections.review");
    assert.deepEqual(nav, {
      devices: permissions.includes("devices.review") ? (await ok("/devices/count", account)).pending : null,
      corrections: correction ? (await ok("/correction-requests?pageSize=1", account)).pendingCount : null,
      requests: (await ok("/bot/requests/count", account)).pending,
      cargo: (await ok("/cargo/count", account)).pending,
    });
    assert.equal(nav.cargo, 2);
  }
});

test("receipt and invoice are read from linked records, never copied", async t => {
  // Operators may only register today's tickets. Keep the fixture's Baku day.
  t.mock.timers.enable({ apis: ["Date"], now: baku("16.03.2026 09:10") });
  await ok("/scale/connection/confirm", "admin", { rawHex: stableGrossHex(25000), weightKg: 25000 });
  const created = await ok("/records", "scale", { ...scale("cargo-scale"), cargo: { cargoId: incoming } }, undefined, 201);
  scaleRecord = created.id;
  await ok(`/records/${scaleRecord}/exit`, "scale", { exitAt: baku("16.03.2026 09:05").toISOString(),
    readings: [reading("cargo-exit", "tare", 10000, "16.03.2026 09:05")] });
  const cargo = await sameCargo(incoming);
  assert.equal(cargo.records.length, 1);
  assert.deepEqual(
    [cargo.records[0].recordId, cargo.records[0].receiptNo, cargo.records[0].grossKg, cargo.records[0].tareKg, cargo.records[0].netKg],
    [scaleRecord, receiptNo(1), 25000, 10000, 15000],
  );
  // The operator form accepts document weight only on a paper scale
  // receipt. An admin invoice still carries its historical document weight.
  const weighted = { ...invoice(), cargo: { direction: "outgoing" } };
  assert.equal((await api("/records", "doc", weighted)).status, 400);
  const doc = await ok("/records", "admin", weighted, undefined, 201);
  invoiceRecord = doc.id;
  panel = (await ok(`/records/${invoiceRecord}`, "doc")).cargo.id;
  const p = await sameCargo(panel);
  assert.equal(p.number, 3);
  assert.equal(p.status, null);
  assert.equal(p.list, "panel");
  reportBefore = (await ok(reportPath)).totals;
  assert.equal((reportBefore as any).records, 2);
  assert.equal((reportBefore as any).scaleKg, 15000);
  assert.equal((reportBefore as any).documentKg, 2600);
  assert.equal((await api(`/records/${scaleRecord}/cargo`, "scale", { cargoId: outgoing }, "PUT")).status, 403);
  assert.equal((await api(`/records/${invoiceRecord}/cargo`, "doc", undefined, "DELETE")).status, 403);
});

test("decisions move a single cargo between lists in both departments", async () => {
  for (const role of ["warehouse", "scale", "doc", "manager", "top"]) {
    assert.equal((await api(`/cargo/${incoming}/decision`, role, { action: "review" })).status, 403);
  }
  // Merely looking at a request changes no status and writes no history.
  const historyBefore = (await db.select().from(warehouseCargoHistoryTable)).length;
  for (const id of [incoming, outgoing, panel]) { await ok(`/cargo/${id}`); await ok(`/cargo/${id}`, "warehouse"); }
  assert.equal((await db.select().from(warehouseCargoHistoryTable)).length, historyBefore);
  assert.equal((await ok(`/cargo/${incoming}`)).status, "pending");
  const noticesBefore = fake.replies.length;
  await ok(`/cargo/${incoming}/decision`, "admin", { action: "review" });
  await ok(`/cargo/${outgoing}/decision`, "admin", { action: "cancel" });
  // The sender of each invoice is told once, with the cargo number, after the status was stored.
  const [inNo, outNo] = [(await sameCargo(incoming)).number, (await sameCargo(outgoing)).number];
  const told = fake.replies.slice(noticesBefore).filter((r) => r.to === "994500000003").map((r) => r.text?.body);
  assert.deepEqual(told, [`${inNo} nömrəli müraciətiniz təsdiq olundu.`, `${outNo} nömrəli müraciətiniz ləğv olundu.`]);
  for (const role of ["admin", "warehouse"]) {
    assert.deepEqual(await ok("/cargo/count", role), { pending: 0, inReview: 1, cancelled: 1, panel: 1 });
    for (const [list, id] of [["in_review", incoming], ["cancelled", outgoing], ["panel", panel]] as const) {
      assert.deepEqual((await ok(`/cargo?list=${list}`, role)).items.map((c: any) => c.id), [id]);
    }
    assert.equal((await ok("/cargo?list=pending", role)).total, 0);
    assert.equal((await ok("/cargo?list=in_review&direction=outgoing", role)).total, 0);
    assert.equal((await ok("/cargo?list=in_review&search=1", role)).total, 1);
  }
  assert.equal((await sameCargo(incoming)).status, "in_review");
  assert.equal((await sameCargo(outgoing)).status, "cancelled");
  assert.equal((await api(`/cargo/${incoming}/decision`, "admin", { action: "review" })).status, 409);
  assert.equal((await api(`/cargo/${outgoing}/decision`, "admin", { action: "review" })).status, 409);
  assert.equal(fake.replies.slice(noticesBefore).filter((r) => r.to === "994500000003").length, 2); // a repeated click sends nothing
  assert.equal((await api(`/cargo/${panel}/decision`, "admin", { action: "cancel" })).status, 409);
  assert.equal((await api(`/cargo/${incoming}/decision`, "admin", { action: "restore" })).status, 400);
  assert.equal((await api("/cargo/999999/decision", "admin", { action: "cancel" })).status, 404);
  const logs = await db.select().from(activityLogTable);
  assert.ok(logs.some(l => l.action === "cargo.review" && l.entityId === incoming));
  assert.ok(logs.some(l => l.action === "cargo.cancel" && l.entityId === outgoing));
  assert.deepEqual((await ok(reportPath)).totals, reportBefore);
});

test("Excel contains only filtered warehouse cargo and its current status", async () => {
  const result = await api("/cargo/export", "admin");
  assert.equal(result.status, 200);
  assert.match(result.response.headers.get("content-disposition")!, /merkezi-anbar-yukler-/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await result.response.arrayBuffer()) as never);
  assert.deepEqual(workbook.worksheets.map(s => s.name), ["Yüklər", "Bağlı sənədlər"]);
  const sheet = workbook.getWorksheet("Yüklər")!;
  assert.equal(sheet.rowCount, 9);
  const rows = [7, 8, 9].map(n => rowCells(sheet, n, 12));
  assert.deepEqual(rows.map(r => r.slice(0, 3)), [
    [3, "Anbardan gedən yük", "Paneldə açılan yük"],
    [2, "Anbardan gedən yük", "Ləğv edilmiş müraciət"],
    [1, "Anbara gələn yük", "Təsdiqdə olan müraciət"],
  ]);
  const linked = workbook.getWorksheet("Bağlı sənədlər")!;
  assert.equal(linked.rowCount, 8);
  assert.deepEqual(rowCells(linked, 8, 13).slice(7, 12), [receiptNo(1), 25000, 10000, 15000, null]);
  const filtered = await api("/cargo/export?list=cancelled&direction=outgoing", "admin");
  const w = new ExcelJS.Workbook();
  await w.xlsx.load(Buffer.from(await filtered.response.arrayBuffer()) as never);
  assert.equal(w.getWorksheet("Yüklər")!.rowCount, 7);
  assert.equal(w.getWorksheet("Yüklər")!.getCell("A7").value, 2);
  assert.equal((await api("/cargo/export", "warehouse")).status, 200, "the department account views and exports to Excel (28.11.2026)");
  for (const role of ["scale", "doc", "manager", "top"]) assert.equal((await api("/cargo/export", role)).status, 403, role);
});

test("strict relinking is atomic; unlinking never changes trip totals", async () => {
  for (const role of ["warehouse", "scale", "doc"]) {
    assert.equal((await api(`/records/${scaleRecord}/cargo`, role, { cargoId: outgoing }, "PUT")).status, 403);
    assert.equal((await api(`/records/${scaleRecord}/cargo`, role, undefined, "DELETE")).status, 403);
  }
  assert.equal((await api(`/records/${scaleRecord}/cargo`, "admin", { cargoId: outgoing }, "PUT")).status, 409);
  assert.equal((await api(`/records/${scaleRecord}/cargo`, "admin", { cargoId: 999999 }, "PUT")).status, 404);
  assert.equal((await ok(`/records/${scaleRecord}`)).cargo.id, incoming);
  await ok(`/records/${scaleRecord}/cargo`, "admin", { cargoId: panel }, "PUT");
  await ok(`/records/${scaleRecord}/cargo`, "admin", { cargoId: panel }, "PUT");
  assert.equal((await ok(`/cargo/${panel}`)).recordCount, 2);
  assert.equal((await ok(`/cargo/${incoming}`)).recordCount, 0);
  assert.deepEqual((await ok(reportPath)).totals, reportBefore);
  await ok(`/records/${scaleRecord}/cargo`, "admin", undefined, "DELETE", 204);
  assert.equal((await ok(`/records/${scaleRecord}`)).cargo, null);
  assert.deepEqual((await ok(reportPath)).totals, reportBefore);
});

test("Super Admin changes cargo without a name, journal entry or history", async () => {
  const logs = (await db.select({ n: count() }).from(activityLogTable))[0]!.n;
  const history = (await db.select({ n: count() }).from(warehouseCargoHistoryTable))[0]!.n;
  await ok(`/records/${scaleRecord}/cargo`, "root", { direction: "incoming" }, "PUT");
  const cargoId = (await ok(`/records/${scaleRecord}`, "root")).cargo.id;
  const card = await ok(`/cargo/${cargoId}`, "root");
  assert.equal(card.openedByName, null);
  assert.deepEqual(card.history, []);
  const [link] = await db.select().from(warehouseCargoRecordsTable).where(eq(warehouseCargoRecordsTable.cargoId, cargoId));
  assert.equal(link!.linkedByName, null);
  await ok(`/cargo/${incoming}/decision`, "root", { action: "cancel" });
  assert.equal((await ok(`/cargo/${incoming}`)).status, "cancelled");
  assert.equal((await db.select({ n: count() }).from(activityLogTable))[0]!.n, logs);
  assert.equal((await db.select({ n: count() }).from(warehouseCargoHistoryTable))[0]!.n, history);
  assert.deepEqual((await ok(reportPath)).totals, reportBefore);
});

test("a late offline weighing is saved without a now-cancelled cargo; retry is idempotent", async () => {
  const deviceKey = "cargo-offline-device-0001";
  const range = await ok("/offline/receipt-ranges", "scale", { deviceKey, requestKey: "cargo-range-request-0001" });
  const payload = {
    clientKey: "cargo-offline-record-0001", deviceKey, userId: ids.scale,
    kind: "record", occurredAt: baku("16.03.2026 08:10").toISOString(), onConflict: "store",
    receiptNo: receiptNo(range.from), record: { ...scale("cargo-late"), cargo: { cargoId: outgoing } },
  };
  const first = await ok("/offline/operations", "scale", payload);
  assert.equal(first.state, "applied");
  const second = await ok("/offline/operations", "scale", payload);
  assert.equal(second.recordId, first.recordId);
  assert.equal((await ok(`/records/${first.recordId}`)).cargo, null);
  const logs = await db.select().from(activityLogTable);
  assert.ok(logs.some(l => l.action === "cargo.link_skipped" && l.recordId === first.recordId));
});

test("Armatur: document, operator quantities and warehouse links reconcile", async () => {
  const { bakuDateString } = await import("../lib/time");
  const now = new Date();
  const day = bakuDateString(now);
  const range = "dateFrom=" + day + "&dateTo=" + day;
  const data = { ...invoice(), entryAt: now.toISOString(), projectName: "Royale Casino" };
  const a = await ok("/records", "admin", { ...data, documentNo: "W-A", documentWeightKg: 10500,
    lines: [{ productName: "Armatur", unit: "ton", quantity: 10.5 }], cargo: { direction: "incoming" } }, "POST", 201);
  const cargoId = (await ok("/records/" + a.id)).cargo.id;
  const b = await ok("/records", "doc", { ...data, documentNo: "W-B", documentWeightKg: null,
    lines: [{ productName: "Armatur", unit: "ton", quantity: 8.5 }], cargo: { cargoId } }, "POST", 201);
  assert.equal(b.lines[0].productId, a.lines[0].productId);
  const home = async (role = "manager") => (await ok("/dashboard/construction?" + range, role)).rows
    .find((g: any) => g.project === 2 && g.operation === "invoice");
  const report = (kind: string, role = "manager", filter = "") =>
    ok("/reports/scale?kind=" + kind + "&" + range + "&projectId=" + a.projectId + filter, role);
  for (const role of ["manager", "top"]) {
    const g = await home(role);
    assert.deepEqual([g.entries, g.documentKg, g.documents, g.scaleKg], [2, 19000, 2, 0]);
    assert.deepEqual(g.materials, [{ name: "Armatur", scaleKg: 0, documentKg: 19000, quantities: { ton: 19 } }]);
    for (const kind of ["period", "project", "operator", "material"]) {
      const r = await report(kind, role);
      assert.deepEqual([r.totals.records, r.totals.documentKg], [2, 19000], kind);
    }
    const material = await report("material", role, "&productId=" + a.lines[0].productId);
    assert.equal(material.rows[0].cells.documentKg, 19000);
    assert.equal((await ok("/dashboard/summary?" + range, role)).documentNetKgToday, 19000);
  }
  assert.equal((await api("/reports/scale?kind=period&" + range, "doc")).status, 403);
  assert.equal((await api("/dashboard/construction?" + range, "scale")).status, 403);
  const linked = (await sameCargo(cargoId)).records;
  assert.deepEqual(linked.map((r: any) => [r.documentNo, r.documentWeightKg, r.netKg, r.grossKg, r.tareKg]),
    [["W-A", 10500, null, null, null], ["W-B", 8500, null, null, null]]);
  const file = await api("/cargo/export?" + range, "warehouse");
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(await file.response.arrayBuffer()) as never);
  const sheet = book.getWorksheet("Bağlı sənədlər")!;
  const exported = Array.from({ length: sheet.rowCount - 6 }, (_, i) => rowCells(sheet, 7 + i, 13))
    .filter(row => row[2] === a.id || row[2] === b.id);
  assert.deepEqual(exported.map(row => [row[6], row[10], row[11]]), [["W-A", null, 10500], ["W-B", null, 8500]]);
  const path = "/records/" + b.id;
  const updated = await ok(path, "admin", { version: b.version,
    lines: [{ productName: "Armatur", quantity: 9000, unit: "kg" }, { productName: "Armatur", quantity: 500, unit: "kg" }] }, "PATCH");
  assert.equal((await home()).documentKg, 20000);
  assert.equal((await report("material")).totals.documentKg, 20000);
  assert.equal((await ok("/cargo/" + cargoId, "warehouse")).records[1].documentWeightKg, 9500);
  await ok(path + "/cancel", "admin", { version: updated.version, reason: "Sınaq ləğvi" });
  assert.equal((await home()).documentKg, 10500);
  assert.equal((await report("period")).totals.cancelled, 1);
  await ok(path + "/restore", "admin", {});
  assert.equal((await home()).documentKg, 20000);
  assert.equal((await api(path, "doc", undefined, "DELETE")).status, 403);
  await ok(path, "root", undefined, "DELETE", 204);
  assert.equal((await home()).documentKg, 10500);
  assert.equal((await sameCargo(cargoId)).records.length, 1);
});

test("two completed scale receipts reconcile gross, tare and net without adding document weight", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: baku("18.03.2026 09:10") });
  const day = "2026-03-18";
  const range = "dateFrom=" + day + "&dateTo=" + day;
  for (const [role, gross, plate] of [["admin", 20500, "90-AA-021"], ["scale", 18500, "90-AA-022"]] as const) {
    const made = await ok("/records", role, { ...scale(role), entryAt: baku("18.03.2026 08:10").toISOString(),
      plateNumber: plate, projectName: "Royale Casino", lines: [{ productName: "Armatur" }],
      readings: [reading(role, "gross", gross, "18.03.2026 08:10")], cargo: { direction: "incoming" } }, "POST", 201);
    await ok("/records/" + made.id + "/exit", role, { exitAt: baku("18.03.2026 09:05").toISOString(),
      readings: [reading(role, "tare", 10000, "18.03.2026 09:05")] });
    const record = await ok("/records/" + made.id);
    const [linked] = (await sameCargo(record.cargo.id)).records;
    assert.ok(record.receiptNo);
    assert.deepEqual([linked.receiptNo, linked.grossKg, linked.tareKg, linked.netKg, linked.documentWeightKg],
      [record.receiptNo, gross, 10000, gross - 10000, null]);
  }
  for (const role of ["manager", "top"]) {
    const [g] = (await ok("/dashboard/construction?" + range, role)).rows;
    assert.deepEqual([g.entries, g.exits, g.scaleKg, g.documentKg], [2, 2, 19000, 0]);
    assert.deepEqual(g.materials, [{ name: "Armatur", scaleKg: 19000, documentKg: 0, quantities: {} }]);
    const report = await ok("/reports/scale?kind=material&" + range, role);
    assert.deepEqual([report.totals.records, report.totals.scaleKg, report.totals.documentKg], [2, 19000, 0]);
  }
});

test("an operator registers a specific approved dispatch once, including via the snapshot API", async () => {
  const { botRequestsTable } = await import("@workspace/db");
  const { openDispatches } = await import("../lib/warehouse-dispatch");
  const [act] = await db.insert(botRequestsTable).values({
    number: 7101, requestType: "leadership_act", sourceKind: "warehouse", status: "approved",
    sender: { firstName: "Test", lastName: "User", company: "Test", phone: "", position: "Anbardar" },
    kind: "exit", rawText: "", plate: "10-AA-802", documentNumber: 812,
    decidedAt: baku("21.03.2026 00:15"), createdAt: baku("20.03.2026 23:59"),
  }).returning();
  await db.transaction(tx => openDispatches(tx, act!));
  const url = "/cargo/overview?dateFrom=2026-03-21&dateTo=2026-03-21&direction=outgoing";
  const request = async () => (await ok("/bot/requests?status=approved&kind=exit", "doc")).items.find((r: any) => r.id === act!.id);
  const cargoId = (await request()).dispatchCargoId;
  assert.ok(cargoId);
  assert.equal((await ok("/cargo/dispatches?plate=10aa802", "doc"))[0].cargoId, cargoId);
  assert.equal((await ok("/cargo/dispatches?cargoId=" + cargoId, "scale"))[0].documentNumber, 812);
  assert.equal((await api("/cargo/dispatches?cargoId=" + cargoId, "manager")).status, 403);
  assert.equal((await ok("/cargo/count", "warehouse")).dispatch, 1);
  assert.equal((await ok("/cargo?list=dispatch", "warehouse")).items[0].dispatch.status, "waiting");
  const item = (await ok(url, "manager")).items[0];
  assert.deepEqual([item.id, item.dispatch.status], [cargoId, "waiting"]);
  const body = { operationType: "release_act", direction: "out", exitAt: new Date().toISOString(),
    plateNumber: "10AA802", senderCompanyName: "Mərkəzi Anbar", documentNo: "812", driverName: "Test",
    cargo: { cargoId }, lines: [{ productName: "Qum" }] };
  const record = await ok("/records", "doc", body, "POST", 201);
  assert.equal((await request()).dispatchCargoId, undefined);
  assert.deepEqual(await ok("/cargo/dispatches?cargoId=" + cargoId, "doc"), []);
  assert.equal((await api("/records", "doc", body)).status, 409);
  for (const role of ["manager", "top", "admin", "root", "warehouse", "scale", "doc"]) {
    const detail = await ok("/cargo/" + cargoId, role);
    assert.equal(detail.dispatch.status, "departed");
    if (role === "doc" || role === "scale") continue;
    const result = await ok(url, role);
    assert.equal(result.summary.outgoing, 1);
    assert.equal(result.items[0].id, cargoId);
    assert.equal(result.items[0].records[0].recordId, record.id);
    assert.deepEqual(result.items[0].dispatch, detail.dispatch);
  }
});

test("the department account can sign out without touching other sessions", async () => {
  await ok("/auth/logout", "warehouse", {}, undefined, 204);
  assert.equal((await api("/cargo", "warehouse")).status, 401);
  await ok("/cargo", "admin");
});
