/**
 * Who may do what in the bot, and how a finished request reaches everyone who may decide it:
 * Departament Müdiri (decides only) and Texniki Admin (creates and decides) get the SAME request with its photos;
 * the first valid decision stands; the others are told who decided; a failing send loses nothing.
 * A stand-in Cloud API plays the provider.
 * +994500000001 standard sender A; +994500000099 Departament Müdiri M; +994500000055 Texniki Admin T;
 * +994500000011 Sahə rəisi (no rights); +994500000098 paused Departament Müdiri; +994500000003 standard sender B.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "botapprovers" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, botNumbersTable, botDraftsTable, botMediaTable, botRequestsTable, botOutboxTable, usersTable } = await import("@workspace/db");
const { eq, and, count } = await import("drizzle-orm");
const { botServices } = await import("../lib/bot-intake");
const { dispatchBotOutbox } = await import("../lib/bot-outbox");
const { managerButtonId } = await import("../lib/bot-messages");
const { default: app } = await import("../app");
const fake = new WhatsAppTestServer();
let server: Server, base = "", n = 0, cookie = "";
const files = new Map<string, Buffer>();
const oldStorage = botServices.storage;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const A = "994500000001", B = "994500000003", M = "994500000099", T = "994500000055", F = "994500000011", P = "994500000098";
const text = (body: string) => ({ type: "text", text: { body } });
const button = (id: string) => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id } } });
const image = { type: "image", image: { id: "photo1", caption: "" } };
async function send(content: Record<string, unknown>, from = A, id = `msg-${++n}`) {
  const response = await fake.notify(`${base}/api/bot/webhook`, fake.envelope(from, id, content));
  assert.equal(response.status, 200, await response.text());
}
async function api(path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
  const response = await fetch(`${base}/api${path}`, {
    method, headers: { cookie, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: await response.json().catch(() => null) as any };
}
const to = (phone: string) => fake.replies.filter((r) => r.to === phone);
const bodyOf = (r: any): string => r.text?.body ?? r.interactive?.body?.text ?? "";
const texts = (phone: string) => to(phone).map(bodyOf).filter(Boolean);
const photosTo = (phone: string) => to(phone).filter((r) => r.type === "image");
const requestMessages = (phone: string, id: number) => to(phone).filter((r) => r.interactive?.action?.buttons?.some((b: any) => b.reply.id === managerButtonId(id, "approved")));
const ANSWERS = { project: "Layihə X", material: "Qum", plate: "99-AA-001", destination: "Sahə 2", purpose: "Dolğu" };
/** A complete conversation up to and including «Bitdi» and «Əminəm». */
async function request(from = A, failFinal = false) {
  await send(text("Salam"), from);
  await send(button("entry"), from);
  await send(image, from);
  await send(image, from);
  const link = to(from).map((r) => /\/bot-form\/([\w-]+)/.exec(bodyOf(r))?.[1]).filter(Boolean).at(-1)!;
  const filled = await fetch(`${base}/api/bot/form/${link}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ANSWERS) });
  assert.equal(filled.status, 200);
  const done = to(from).at(-1).interactive.action.buttons.find((b: any) => b.reply.title === "Bitdi").reply.id;
  await send(button(done), from); // «Bitdi» only asks the question
  const sure = to(from).at(-1).interactive.action.buttons.find((b: any) => b.reply.title === "Əminəm").reply.id;
  fake.failSend = failFinal;
  try { await send(button(sure), from); } finally { fake.failSend = false; }
  return (await db.select().from(botRequestsTable).orderBy(botRequestsTable.id)).at(-1)!;
}
const decide = (id: number, d: "approved" | "cancelled", from: string, msgId?: string) => send(button(managerButtonId(id, d)), from, msgId);
const rowsOf = (id: number, kind: "manager_request" | "manager_decision" | "requester_decision") =>
  db.select().from(botOutboxTable).where(and(eq(botOutboxTable.requestId, id), eq(botOutboxTable.kind, kind))).orderBy(botOutboxTable.id);
const statusOf = async (id: number) => (await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, id)))[0]!;
const number = async (phone: string) => (await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, `+${phone}`)))[0]!;
const person = (phone: string, first: string, last: string, kind: "standard" | "department_head" | "tech_admin" | "field_chief", isActive = true) => ({ generalApproval: kind === "department_head" || kind === "tech_admin", phone: `+${phone}`, firstName: first, lastName: last, position: "Vəzifə", company: "Şirkət", kind, isActive });

before(async () => {
  await fake.start();
  process.env["WHATSAPP_APP_SECRET"] = fake.secret;
  process.env["WHATSAPP_VERIFY_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_ACCESS_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_TEST_API_URL"] = fake.url;
  botServices.storage = { configured: () => true, async put(k, b) { files.set(k, b); }, async get(k) { return files.get(k)!; }, async remove(k) { files.delete(k); } };
  fake.files.set("photo1", png);
  const password = randomBytes(12).toString("hex");
  await db.insert(usersTable).values({ username: "ap_admin", fullName: "Panel Admin", role: "admin", passwordHash: await bcrypt.hash(password, 4) });
  await db.insert(botNumbersTable).values([
    person(A, "Ad", "Soyad", "standard"), person(B, "İkinci", "Operator", "standard"),
    person(M, "Müdir", "Müdirov", "department_head"), person(T, "Texnik", "Adminov", "tech_admin"),
    person(F, "Sahə", "Rəisov", "field_chief"), person(P, "Dayandırılmış", "Müdir", "department_head", false),
  ]);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "ap_admin", password }) });
  assert.equal(login.status, 200);
  cookie = login.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
});
after(async () => {
  botServices.storage = oldStorage;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close(); await pool.end();
});

test("1. Departament Müdiri cannot create a request; Texniki Admin can, and also decide", async () => {
  // The Departament Müdiri: no greeting, no menu, no draft, no photo kept — an ordinary message starts nothing.
  await send(text("Salam"), M);
  assert.match(texts(M).at(-1)!, /qərarınızı gözləyən müraciət yoxdur/);
  assert.equal(to(M).at(-1).interactive, undefined);
  await send(button("entry"), M);
  await send(image, M);
  await send(text("Bitdi"), M);
  assert.equal((await db.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, (await number(M)).id))).length, 0);
  assert.equal((await db.select().from(botMediaTable)).length, 0);
  assert.equal((await db.select().from(botRequestsTable)).length, 0);
  assert.ok(!texts(M).some((t) => /^Salam, /.test(t) || /şəkil göndərin|Məlumatları doldurun/.test(t)));
  // The Texniki Admin: the usual greeting and two buttons.
  await send(text("Salam"), T);
  assert.equal(bodyOf(to(T).at(-1)), "Salam, Texnik Adminov!");
  assert.deepEqual(to(T).at(-1).interactive.action.sections[0].rows.map((r: any) => r.title), ["Əraziyə giriş", "Ərazidən çıxış", "Giriş Bəyannaməsi", "Buraxılış aktı"]);
  assert.equal((await db.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, (await number(T)).id))).length, 1);
  // The Sahə rəisi creates (the usual greeting since 24.11.2026) but decides nothing.
  await send(text("Salam"), F);
  assert.equal(texts(F).at(-1), "Salam, Sahə Rəisov!");
});

test("2. a finished request goes once to every active person who may decide it, with its photos, and to nobody else", async () => {
  const first = await request(A);
  assert.equal(first.number, 1);
  assert.equal((await db.select().from(botRequestsTable)).length, 1);
  const rows = await rowsOf(first.id, "manager_request");
  assert.deepEqual(rows.map((r) => r.recipientPhone).sort(), [`+${T}`, `+${M}`]);
  assert.ok(rows.every((r) => r.status === "sent" && r.attempts === 1 && r.providerMessageId));
  for (const who of [M, T]) {
    const messages = requestMessages(who, first.id);
    assert.equal(messages.length, 1, who);
    assert.deepEqual(messages[0].interactive.action.buttons.map((b: any) => [b.reply.id, b.reply.title]), [[`bd:${first.id}:ok`, "Təsdiqlə"], [`bd:${first.id}:no`, "Ləğv et"]]);
    const body = bodyOf(messages[0]);
    assert.equal(body, ["Müraciət nömrəsi N1", "Təşkilatın adı: Şirkət", "Məsul şəxs: Ad Soyad", "Təyinat növü: Əraziyə giriş", "Haradan: Layihə X", "Haraya: Sahə 2", "Materialın adı: Qum", "Maşın nömrəsi: 99-AA-001", "İstifadə məqsədi: Dolğu"].join("\n"), who);
    // Two photos first, then the data with the buttons.
    assert.equal(photosTo(who).length, 2, who);
    assert.ok(fake.replies.indexOf(messages[0]) > fake.replies.indexOf(photosTo(who).at(-1)));
  }
  for (const other of [F, P, B]) assert.ok(!texts(other).some((t) => t.includes("№1")), other);
  assert.equal((await db.select().from(botOutboxTable).where(eq(botOutboxTable.requestId, first.id))).filter((r) => r.kind === "manager_request").length, 2);
  // The same delivery again sends nothing new.
  await dispatchBotOutbox(botServices);
  await dispatchBotOutbox(botServices, { waiting: true });
  assert.equal(requestMessages(M, first.id).length + requestMessages(T, first.id).length, 2);
});

test("3. the first decision stands; the other person hears who decided; repeated and opposite presses change nothing", async () => {
  const first = (await db.select().from(botRequestsTable))[0]!;
  await decide(first.id, "approved", T, "t-1");
  const decided = await statusOf(first.id);
  assert.deepEqual([decided.status, decided.decidedVia, decided.decidedByName, decided.decidedByPhone], ["approved", "whatsapp", "Texnik Adminov", `+${T}`]);
  assert.equal(decided.decidedByNumberId, (await number(T)).id);
  assert.ok(decided.decidedAt);
  assert.equal(texts(T).at(-1), "№1 müraciəti təsdiqləndi. Müraciət edənə bildiriş göndərilir.");
  assert.equal(texts(M).at(-1), "№1 müraciət Texnik Adminov tərəfindən təsdiqləndi.");
  assert.equal(texts(A).at(-1), "1 nömrəli müraciətiniz təsdiqləndi.");
  // The decider is not told about his own decision a second time.
  assert.equal(texts(T).filter((t) => /Texnik Adminov tərəfindən/.test(t)).length, 0);
  const sentBefore = fake.replies.length;
  // The same delivery, the same button, the opposite button, the other person's button: nothing changes.
  await decide(first.id, "approved", T, "t-1");
  await decide(first.id, "approved", T);
  await decide(first.id, "cancelled", M);
  await decide(first.id, "approved", M);
  assert.equal((await statusOf(first.id)).status, "approved");
  assert.equal(texts(M).at(-1), "№1 müraciəti üzrə qərar artıq verilib: Təsdiqləndi (Texnik Adminov).");
  assert.equal(texts(T).at(-1), "№1 müraciəti üzrə qərar artıq verilib: Təsdiqləndi (Texnik Adminov).");
  assert.equal(fake.replies.length - sentBefore, 3, "only the three answers to real presses, no notices");
  assert.equal((await rowsOf(first.id, "requester_decision")).length, 1);
  assert.equal((await rowsOf(first.id, "manager_decision")).length, 1);
  assert.equal(texts(A).filter((t) => t.includes("1 nömrəli müraciətiniz")).length, 1);
  assert.equal(texts(M).filter((t) => t === "№1 müraciət Texnik Adminov tərəfindən təsdiqləndi.").length, 1);
  assert.equal((await api("/bot/requests/count")).json.pending, 0);
  assert.equal((await api("/bot/requests?status=approved")).json.items[0].decidedByName, "Texnik Adminov");
});

test("4. two people pressing different buttons at the same moment: one decision, one result notice each", async () => {
  const second = await request(B);
  await Promise.all([decide(second.id, "cancelled", M), decide(second.id, "approved", T)]);
  const row = await statusOf(second.id);
  assert.ok(row.status === "approved" || row.status === "cancelled");
  const winner = row.status === "approved" ? { phone: T, name: "Texnik Adminov", loser: M } : { phone: M, name: "Müdir Müdirov", loser: T };
  assert.equal(row.decidedByName, winner.name);
  const verb = row.status === "approved" ? "təsdiqləndi" : "ləğv edildi";
  assert.equal(texts(B).filter((t) => t === `${row.number} nömrəli müraciətiniz ${row.status === "approved" ? "təsdiqləndi" : "ləğv edildi"}.`).length, 1);
  assert.equal(texts(winner.loser).filter((t) => t === `№${row.number} müraciət ${winner.name} tərəfindən ${verb}.`).length, 1);
  assert.equal((await rowsOf(second.id, "requester_decision")).length, 1);
  assert.equal((await rowsOf(second.id, "manager_decision")).length, 1);
  assert.equal(texts(winner.phone).filter((t) => t.includes(`№${row.number} müraciət `) && t.includes("tərəfindən")).length, 0);
});

test("5. a decision in the panel closes the buttons of both and tells both who decided", async () => {
  const third = await request(A);
  const done = await api(`/bot/requests/${third.id}/decision`, { status: "cancelled" });
  assert.equal(done.status, 200);
  assert.equal(done.json.decidedVia, "panel");
  const decided = await statusOf(third.id);
  assert.ok(decided.decidedByUserId);
  for (const who of [M, T]) assert.equal(texts(who).at(-1), `№${third.number} müraciət Panel Admin tərəfindən ləğv edildi.`);
  assert.equal(texts(A).at(-1), `${third.number} nömrəli müraciətiniz ləğv edildi.`);
  await decide(third.id, "approved", M);
  assert.equal(texts(M).at(-1), `№${third.number} müraciəti üzrə qərar artıq verilib: Ləğv edildi (paneldə, Panel Admin).`);
  assert.equal((await statusOf(third.id)).status, "cancelled");
  assert.equal((await api(`/bot/requests/${third.id}/decision`, { status: "approved" })).status, 409);
  assert.equal((await rowsOf(third.id, "manager_decision")).length, 2);
});

test("6. one recipient out of reach does not stop the others; a request decided meanwhile is no longer offered to him", async () => {
  const head = await number(M);
  await db.update(botNumbersTable).set({ lastInboundAt: new Date(Date.now() - 30 * 3600_000) }).where(eq(botNumbersTable.id, head.id));
  const fourth = await request(A);
  const rows = await rowsOf(fourth.id, "manager_request");
  assert.deepEqual(rows.map((r) => [r.recipientPhone, r.status, r.reason]).sort(), [[`+${T}`, "sent", null], [`+${M}`, "waiting", "awaiting_reply"]]);
  assert.equal(requestMessages(T, fourth.id).length, 1);
  assert.equal(requestMessages(M, fourth.id).length, 0);
  // His 24 hours are over: he got the template (once, nothing else), not the request.
  assert.equal(to(M).filter((r) => r.type === "template").length, 1);
  assert.equal((await db.select().from(botRequestsTable)).filter((r) => r.number === fourth.number).length, 1);
  await decide(fourth.id, "approved", T);
  assert.equal((await statusOf(fourth.id)).status, "approved");
  // He writes now: what waited is checked against the current status and is not sent as a pending request.
  await send(text("Salam"), M);
  assert.equal(requestMessages(M, fourth.id).length, 0);
  assert.ok(!texts(M).some((t) => t.includes(`№${fourth.number}`)));
  assert.deepEqual((await rowsOf(fourth.id, "manager_request")).map((r) => r.status).sort(), ["sent", "skipped"]);
  assert.equal((await rowsOf(fourth.id, "manager_decision")).length, 0);
});

test("7. a failing provider keeps the request, retries every recipient later and sends exactly once", async () => {
  const before = (await db.select().from(botRequestsTable)).length;
  const fifth = await request(A, true); // the provider is down when «Bitdi» is pressed
  assert.equal((await db.select().from(botRequestsTable)).length, before + 1);
  assert.equal(fifth.project, "Layihə X");
  const rows = await rowsOf(fifth.id, "manager_request");
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.status === "pending" && r.reason === "send_failed" && r.attempts === 1));
  assert.equal(requestMessages(M, fifth.id).length + requestMessages(T, fifth.id).length, 0);
  await db.update(botOutboxTable).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(botOutboxTable.requestId, fifth.id));
  await dispatchBotOutbox(botServices);
  await dispatchBotOutbox(botServices);
  assert.equal(requestMessages(M, fifth.id).length, 1);
  assert.equal(requestMessages(T, fifth.id).length, 1);
  assert.deepEqual((await rowsOf(fifth.id, "manager_request")).map((r) => [r.status, r.attempts]), [["sent", 2], ["sent", 2]]);
  assert.equal((await statusOf(fifth.id)).status, "pending");
});

test("8. a person who is both sender and approver gets one result message, not two; deciding his own request is only confirmed", async () => {
  const sixth = await request(T);
  assert.equal(requestMessages(T, sixth.id).length, 1); // he may decide it as well, so it reaches him too
  assert.equal(requestMessages(M, sixth.id).length, 1);
  await decide(sixth.id, "approved", M);
  assert.equal(texts(T).filter((t) => t.includes(`${sixth.number} nömrəli müraciətiniz`)).length, 1);
  assert.equal(texts(T).at(-1), `${sixth.number} nömrəli müraciətiniz təsdiqləndi.`);
  assert.equal((await rowsOf(sixth.id, "manager_decision")).filter((r) => r.recipientPhone === `+${T}`).length, 0);
  // Deciding his own request: he is answered on the spot and gets no second message about the same result.
  await send(text("Salam"), T);
  const seventh = await request(T);
  const told = texts(T).length;
  await decide(seventh.id, "cancelled", T);
  assert.equal(texts(T).length - told, 1);
  assert.equal(texts(T).at(-1), `№${seventh.number} müraciəti ləğv edildi. Müraciət edənə bildiriş göndərilir.`);
  assert.equal((await rowsOf(seventh.id, "requester_decision")).length, 0);
  assert.equal(texts(M).at(-1), `№${seventh.number} müraciət Texnik Adminov tərəfindən ləğv edildi.`);
});

test("9. only active numbers with the right decide; everyone else and outsiders change nothing", async () => {
  const eighth = await request(A);
  for (const from of [A, B, F, P, "994500000077"]) await decide(eighth.id, "approved", from);
  assert.equal((await statusOf(eighth.id)).status, "pending");
  assert.equal(texts(P).at(-1), "Bu nömrə üçün xidmət əlçatan deyil."); // paused: refused, nothing decided
  assert.equal(texts("994500000077").at(-1), "Bu nömrə üçün xidmət əlçatan deyil.");
  assert.equal(texts(F).at(-1), "Bu düymə artıq aktiv deyil."); // creates, but decides nothing
  assert.equal(texts(B).at(-1), "Bu düymə artıq aktiv deyil.");
  // Paused: no longer decides, no more notices.
  await api(`/bot/numbers/${(await number(T)).id}`, { ...person(T, "Texnik", "Adminov", "tech_admin", false) }, "PUT");
  await decide(eighth.id, "approved", T);
  assert.equal(texts(T).at(-1), "Bu nömrə üçün xidmət əlçatan deyil.");
  assert.equal((await statusOf(eighth.id)).status, "pending");
  await decide(eighth.id, "approved", M);
  assert.equal((await statusOf(eighth.id)).status, "approved");
  assert.equal((await rowsOf(eighth.id, "manager_decision")).filter((r) => r.recipientPhone === `+${T}`).every((r) => r.status === "skipped"), true);
  const [{ n: total }] = await db.select({ n: count() }).from(botRequestsTable);
  assert.ok(total >= 8);
});
