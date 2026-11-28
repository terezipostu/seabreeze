/**
 * «Anbar müdiri» requests and the Mərkəzi anbar Excel import/export, on an isolated database.
 * +994500000003 = «Anbar müdiri» number (kind warehouse); +994500000099 = Departament Müdiri.
 * Expectations are derived by hand: one finished request = one id, shown in three places.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "warehouseflow" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, usersTable, botNumbersTable, botRequestsTable, warehouseCargoTable, activityLogTable } = await import("@workspace/db");
const { eq, count } = await import("drizzle-orm");
const { ensureAccounts, ENSURED_ACCOUNTS } = await import("../lib/account-roster");
const ENSURED_SAMPLE = [{ username: "wf_ensured", password: "wf_ensured", role: "manager" as const, fullName: "Sınaq hesabı" }];
const { botServices } = await import("../lib/bot-intake");
const { managerButtonId } = await import("../lib/bot-messages");
const { default: app } = await import("../app");

const fake = new WhatsAppTestServer();
const files = new Map<string, Buffer>();
const oldStorage = botServices.storage;
const cookies: Record<string, string> = {};
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
let server: Server, base = "", n = 0;
const W = "994500000003", M = "994500000099";
const text = (body: string) => ({ type: "text", text: { body } });
const button = (id: string) => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id } } });
const image = { type: "image", image: { id: "photo1", caption: "" } };
const bodyOf = (r: any): string => r.text?.body ?? r.interactive?.body?.text ?? "";
const to = (phone: string) => fake.replies.filter((r) => r.to === phone);
async function send(content: Record<string, unknown>, from = W) {
  const response = await fake.notify(`${base}/api/bot/webhook`, fake.envelope(from, `wf-${++n}`, content));
  assert.equal(response.status, 200, await response.text());
}
async function api(path: string, as?: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
  const response = await fetch(`${base}/api${path}`, {
    method, headers: { ...(as ? { cookie: cookies[as]! } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = response.headers.get("content-type")?.includes("application/json") ? await response.json() as any : null;
  return { status: response.status, json, response };
}
async function upload(path: string, as: string | undefined, rows: (string | number | null)[][], headings = ["Yük №", "İstiqamət", "Açılma tarixi", "Göndərən", "Vəzifə", "Şirkət", "Əlaqə nömrəsi", "Bağlı qeyd №"], name = "idxal.xlsx") {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Yüklər");
  sheet.addRow(headings);
  for (const r of rows) sheet.addRow(r);
  return uploadBuffer(path, as, Buffer.from(await wb.xlsx.writeBuffer()), name);
}
async function uploadBuffer(path: string, as: string | undefined, bytes: Buffer, name: string) {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)]), name);
  const response = await fetch(`${base}/api${path}`, { method: "POST", headers: as ? { cookie: cookies[as]! } : {}, body: form });
  return { status: response.status, json: response.headers.get("content-type")?.includes("application/json") ? await response.json() as any : null };
}
const ANSWERS = { project: "Anbar layihəsi", material: "Sement", plate: "10-WH-100", destination: "Mərkəzi anbar", purpose: "Təchizat" };

before(async () => {
  await fake.start();
  process.env["WHATSAPP_APP_SECRET"] = fake.secret;
  process.env["WHATSAPP_VERIFY_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_ACCESS_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_TEST_API_URL"] = fake.url;
  botServices.storage = { configured: () => true, async put(k, b) { files.set(k, b); }, async get(k) { return files.get(k)!; }, async remove(k) { files.delete(k); } };
  fake.files.set("photo1", png);
  const password = randomBytes(12).toString("hex");
  const passwordHash = await bcrypt.hash(password, 4);
  for (const [key, role] of [["admin", "admin"], ["scale", "op_1c"], ["root", "super_admin"]] as const) {
    await db.insert(usersTable).values({ username: `wf_${key}`, fullName: key, role, passwordHash });
  }
  await db.insert(botNumbersTable).values([
    { phone: `+${W}`, firstName: "Anbar", lastName: "Müdiri", position: "Müdir", company: "SeaBreeze", kind: "warehouse" },
    { phone: `+${M}`, firstName: "Müdir", lastName: "Müdirov", position: "Departament Müdiri", company: "SeaBreeze", kind: "department_head" },
  ]);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = async (key: string, username: string, pass: string) => {
    const r = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password: pass }) });
    assert.equal(r.status, 200, username);
    cookies[key] = r.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
    return r;
  };
  for (const key of ["admin", "scale", "root"]) await login(key, `wf_${key}`, password);
  // The Mərkəzi anbar import/export is Admin's right now («Anbar müdiri» role was deleted 26.11.2026): this session is an Admin one.
  await login("warehouse", "wf_admin", password);
});
after(async () => {
  botServices.storage = oldStorage;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close(); await pool.end();
});

test("ensureAccounts: an account is created once with bcrypt cost 10 and never overwritten; the department session has the Admin rights", async () => {
  assert.deepEqual(ENSURED_ACCOUNTS, [], "the server ensures no account any more");
  assert.deepEqual(await ensureAccounts(ENSURED_SAMPLE), ["wf_ensured"]);
  const rows = await db.select().from(usersTable).where(eq(usersTable.username, "wf_ensured"));
  assert.equal(rows.length, 1);
  assert.match(rows[0]!.passwordHash, /^\$2[aby]\$10\$/);
  assert.deepEqual(await ensureAccounts(ENSURED_SAMPLE), []); // second run: nothing created, nothing duplicated
  await db.update(usersTable).set({ passwordHash: await bcrypt.hash("changed-by-user", 4) }).where(eq(usersTable.username, "wf_ensured"));
  assert.deepEqual(await ensureAccounts(ENSURED_SAMPLE), []);
  assert.equal(await bcrypt.compare("changed-by-user", (await db.select().from(usersTable).where(eq(usersTable.username, "wf_ensured")))[0]!.passwordHash), true);
  // 26.11.2026: the old «Anbar müdiri» role is deleted; the import/export of Mərkəzi anbar is exercised with the Admin account.
  const me = await api("/auth/me", "warehouse");
  assert.equal(me.json.user.role, "admin");
  assert.ok(me.json.permissions.includes("warehouse.import"));
});

test("one «Anbar müdiri» request has one id in three places and its decision shows live in both departments", async () => {
  // The Departament Müdiri has written once, so the 24-hour window is open.
  await send(text("Salam"), M);
  await send(text("Salam"));
  assert.equal(bodyOf(to(W).at(-1)), "Salam, Anbar Müdiri!");
  await send(button("exit"));
  await send(image); await send(image);
  const link = to(W).map((r) => /\/bot-form\/([\w-]+)/.exec(bodyOf(r))?.[1]).filter(Boolean).at(-1)!;
  assert.equal((await fetch(`${base}/api/bot/form/${link}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ANSWERS) })).status, 200);
  assert.equal((await api("/warehouse/requests", "warehouse")).json.total, 0); // nothing before «Bitdi»
  const done = to(W).at(-1).interactive.action.buttons.find((b: any) => b.reply.title === "Bitdi").reply.id;
  await send(button(done));
  assert.equal(bodyOf(to(W).at(-1)), "Müraciəti göndərməyə əminsiniz?");
  assert.equal((await api("/warehouse/requests", "warehouse")).json.total, 0); // «Bitdi» only asks
  await send(button(to(W).at(-1).interactive.action.buttons.find((b: any) => b.reply.title === "Əminəm").reply.id));
  assert.equal(bodyOf(to(W).at(-1)), "Müraciət göndərildi. №1");

  // Destination 1: the Departament Müdiri, with the id in both buttons.
  const [request] = await db.select().from(botRequestsTable);
  assert.deepEqual([request!.sourceKind, request!.status, request!.kind], ["warehouse", "pending", "exit"]);
  const sent = to(M).filter((r) => r.interactive?.action?.buttons?.some((b: any) => b.reply.id === managerButtonId(request!.id, "approved")));
  assert.equal(sent.length, 1);
  // Destinations 2 and 3: Mərkəzi anbar and Tərəzi, the same row.
  const warehouse = await api("/warehouse/requests?status=pending", "warehouse");
  const scale = await api("/bot/requests?status=pending", "admin");
  assert.equal(warehouse.json.total, 1);
  assert.equal(scale.json.items[0].id, request!.id);
  assert.equal(warehouse.json.items[0].id, request!.id);
  assert.equal(warehouse.json.items[0].number, 1);
  assert.deepEqual([(await api("/warehouse/requests/count", "warehouse")).json, (await api("/bot/requests/count", "admin")).json.pending], [{ pending: 1 }, 1]);
  assert.equal(warehouse.json.items[0].media.length, 2);
  // The warehouse manager may open the two photos of his own department's request.
  assert.equal((await api(`/bot/media/${warehouse.json.items[0].media[0].id}`, "warehouse")).status, 200);
  // Other roles are kept out of the warehouse list.
  assert.equal((await api("/warehouse/requests", "scale")).status, 403);
  assert.equal((await api("/warehouse/requests")).status, 401);

  // The decision is made once on WhatsApp; both lists show it with who and when, with no refresh needed on the server.
  await send(button(managerButtonId(request!.id, "approved")), M);
  const decided = (await api("/warehouse/requests?status=approved", "warehouse")).json.items[0];
  assert.deepEqual([decided.status, decided.decidedVia, decided.decidedByName], ["approved", "whatsapp", "Müdir Müdirov"]);
  assert.ok(decided.decidedAt);
  assert.equal((await api("/bot/requests?status=approved", "admin")).json.items[0].status, "approved");
  assert.deepEqual((await api("/warehouse/requests/count", "warehouse")).json, { pending: 0 });
  assert.equal(to(W).filter((r) => bodyOf(r) === "1 nömrəli müraciətiniz təsdiqləndi.").length, 1);
  // A repeat, the opposite button and a late panel decision change nothing.
  await send(button(managerButtonId(request!.id, "approved")), M);
  await send(button(managerButtonId(request!.id, "cancelled")), M);
  assert.equal((await api(`/bot/requests/${request!.id}/decision`, "admin", { status: "cancelled" })).status, 409);
  assert.equal((await db.select().from(botRequestsTable))[0]!.status, "approved");
  assert.equal(to(W).filter((r) => /nömrəli müraciətiniz/.test(bodyOf(r))).length, 1);
  assert.equal((await db.select().from(activityLogTable).where(eq(activityLogTable.entityId, request!.id))).filter((l) => l.action === "bot.request.approved").length, 1);
});

test("Excel import: template, check stores nothing, import stores accepted rows, errors say why, repeats are duplicates", async () => {
  const template = await api("/cargo/import/template", "warehouse");
  assert.equal(template.status, 200);
  const tw = new ExcelJS.Workbook();
  await tw.xlsx.load(Buffer.from(await template.response.arrayBuffer()) as never);
  assert.deepEqual((tw.worksheets[0]!.getRow(1).values as unknown[]).slice(1), ["Yük №", "İstiqamət", "Açılma tarixi", "Göndərən", "Vəzifə", "Şirkət", "Əlaqə nömrəsi", "Bağlı qeyd №"]);
  assert.ok(tw.getWorksheet("Qaydalar"));

  const rows = [
    [null, "Anbara gələn yük", "16.03.2026 09:00", "Rəşad Əliyev", "Sürücü", "Tikinti MMC", "+994501112233", null], // 3 ok
    [null, "gedən", "16.03.2026 10:30", "Səbuhi Rzayev", null, null, null, null], // 4 ok
    [null, "yan tərəfə", "16.03.2026 11:00", "Kimsə Kimsəyev", null, null, null, null], // 5 direction
    [null, "Anbara gələn yük", "31.02.2026 09:00", null, null, null, null, null], // 6 date
    [null, "Anbara gələn yük", null, null, null, null, null, null], // 7 missing date
    [null, "Anbara gələn yük", "16.03.2026 09:00", "Rəşad Əliyev", "Sürücü", "Tikinti MMC", "+994501112233", null], // 8 same as row 3 in the file
    [null, "Anbara gələn yük", "17.03.2026 09:00", "Tək", null, null, null, null], // 9 name without surname
    [null, "Anbara gələn yük", "17.03.2026 09:00", "Ad Soyad", null, null, "abc", null], // 10 phone
    [null, "Anbara gələn yük", "17.03.2026 09:00", "Ad Soyad", null, null, null, "999999"], // 11 record missing
    [777, "Anbara gələn yük", "17.03.2026 09:00", null, null, null, null, null], // 12 unknown number
  ];
  const before = (await db.select({ n: count() }).from(warehouseCargoTable))[0]!.n;
  const check = await upload("/cargo/import?mode=check", "warehouse", rows);
  assert.equal(check.status, 200);
  assert.deepEqual([check.json.mode, check.json.totalRows, check.json.accepted, check.json.duplicates, check.json.errors], ["check", 10, 2, 1, 7]);
  assert.equal((await db.select({ n: count() }).from(warehouseCargoTable))[0]!.n, before); // nothing stored
  const byRow = new Map<number, any>(check.json.rows.map((r: any) => [r.row, r]));
  assert.deepEqual([byRow.get(2)?.status ?? "accepted", byRow.get(3)?.status ?? "accepted"], ["accepted", "accepted"]);
  assert.match(byRow.get(4)!.reason, /İstiqamət» tanınmadı/);
  assert.match(byRow.get(5)!.reason, /Açılma tarixi» düzgün deyil/);
  assert.match(byRow.get(6)!.reason, /Açılma tarixi» boşdur/);
  assert.deepEqual([byRow.get(7)!.status, byRow.get(7)!.reason], ["duplicate", "Faylda eyni sətir artıq var"]);
  assert.match(byRow.get(8)!.reason, /ad və soyad/);
  assert.match(byRow.get(9)!.reason, /Əlaqə nömrəsi» düzgün deyil/);
  assert.match(byRow.get(10)!.reason, /Qeyd №999999 tapılmadı/);
  assert.match(byRow.get(11)!.reason, /Yük №777 sistemdə yoxdur/);

  const imported = await upload("/cargo/import?mode=import", "warehouse", rows);
  assert.deepEqual([imported.json.accepted, imported.json.numbers.length], [2, 2]);
  const stored = await db.select().from(warehouseCargoTable).orderBy(warehouseCargoTable.number);
  assert.equal(stored.length, before + 2);
  assert.deepEqual(stored.map((c) => [c.origin, c.direction, c.status]), [["panel", "incoming", null], ["panel", "outgoing", null]]);
  assert.equal(stored[0]!.sender!.phone, "+994501112233");
  assert.equal((await db.select().from(activityLogTable).where(eq(activityLogTable.action, "import.cargo"))).length, 1);

  // The same file again: the two good rows are now duplicates, nothing is stored twice.
  const again = await upload("/cargo/import?mode=import", "warehouse", rows);
  assert.deepEqual([again.json.accepted, again.json.duplicates], [0, 3]);
  assert.equal((await db.select({ n: count() }).from(warehouseCargoTable))[0]!.n, before + 2);
});

test("Excel export reads back: its rows are duplicates, not new cargo; import is refused to other roles and bad files", async () => {
  const exported = await api("/cargo/export", "warehouse");
  assert.equal(exported.status, 200);
  const bytes = Buffer.from(await exported.response.arrayBuffer());
  const reread = await uploadBuffer("/cargo/import?mode=check", "warehouse", bytes, "export.xlsx");
  assert.equal(reread.status, 200);
  assert.deepEqual([reread.json.totalRows, reread.json.accepted, reread.json.duplicates, reread.json.errors], [2, 0, 2, 0]);
  const known = reread.json.columns.filter((c: any) => c.field).map((c: any) => c.field);
  assert.ok(known.includes("Yük №") && known.includes("İstiqamət") && known.includes("Açılma tarixi"));
  // Permission is enforced on the server.
  for (const role of ["scale"]) {
    assert.equal((await uploadBuffer("/cargo/import?mode=check", role, bytes, "x.xlsx")).status, 403, role);
    assert.equal((await api("/cargo/import/template", role)).status, 403, role);
  }
  assert.equal((await uploadBuffer("/cargo/import?mode=check", undefined, bytes, "x.xlsx")).status, 401);
  assert.equal((await uploadBuffer("/cargo/import?mode=check", "warehouse", bytes, "notes.txt")).status, 400);
  assert.equal((await uploadBuffer("/cargo/import?mode=check", "warehouse", Buffer.from("not a workbook"), "broken.xlsx")).status, 400);
  const noHeadings = await upload("/cargo/import?mode=check", "warehouse", [["x", "y"]], ["A", "B"]);
  assert.equal(noHeadings.status, 400);
  // Super Admin imports without a name on the cargo.
  const root = await upload("/cargo/import?mode=import", "root", [[null, "Anbara gələn yük", "18.03.2026 09:00", null, null, null, null, null]]);
  assert.equal(root.json.accepted, 1);
  assert.equal((await db.select().from(warehouseCargoTable).where(eq(warehouseCargoTable.number, root.json.numbers[0])))[0]!.openedByName, null);
});
