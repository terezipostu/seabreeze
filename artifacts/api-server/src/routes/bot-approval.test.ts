/**
 * The approval workflow of a finished request: the four new roles, the notice to the Departament Müdiri, his decision
 * on WhatsApp, the notice to the sender, and the outbox that carries both. A stand-in Cloud API plays the provider.
 * +994500000001 and +994500000003 write requests; +994500000099 is the Departament Müdiri.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "botapproval" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, botNumbersTable, botDraftsTable, botRequestsTable, botOutboxTable, usersTable, activityLogTable } = await import("@workspace/db");
const { eq, and, count, inArray } = await import("drizzle-orm");
const { botServices } = await import("../lib/bot-intake");
const { dispatchBotOutbox } = await import("../lib/bot-outbox");
const { managerButtonId, requestAcceptedText, requestApprovedText, requestCancelledText, BOT_STALE_BUTTON } = await import("../lib/bot-messages");
const { default: app } = await import("../app");
const fake = new WhatsAppTestServer();
let server: Server, base = "", n = 0, cookie = "";
const files = new Map<string, Buffer>();
const oldStorage = botServices.storage;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const A = "994500000001", B = "994500000003", M = "994500000099", CHIEF = "994500000011";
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
const ANSWERS = { project: "Layihə X", material: "Qum", plate: "99-AA-001", destination: "Sahə 2", purpose: "Dolğu" };
/** A complete conversation of one sender, up to and including «Bitdi» and «Əminəm». */
async function request(from = A, failing: { code?: number } | null = null) {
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
  if (failing) { fake.failSend = true; fake.failCode = failing.code ?? null; }
  try { await send(button(sure), from); } finally { fake.failSend = false; fake.failCode = null; }
  const [row] = await db.select().from(botRequestsTable).orderBy(botRequestsTable.id).then((rows) => rows.slice(-1));
  return row!;
}
/** The latest notice of a kind (the first request waits in a placeholder row that is replaced by one row per person). */
const outboxOf = async (requestId: number, kind: "manager_request" | "manager_decision" | "requester_decision" = "manager_request") =>
  (await db.select().from(botOutboxTable).where(and(eq(botOutboxTable.requestId, requestId), eq(botOutboxTable.kind, kind))).orderBy(botOutboxTable.id)).at(-1);
const statusOf = async (id: number) => (await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, id)))[0]!;
const sentToManager = (id: number) => to(M).filter((r) => r.interactive?.action?.buttons?.some((b: any) => b.reply.id === managerButtonId(id, "approved")));
const person = (phone: string, kind: string, extra: object = {}) => ({ generalApproval: kind === "department_head" || kind === "tech_admin", phone, firstName: "Ad", lastName: "Soyad", position: "Vəzifə", company: "Şirkət", kind, isActive: true, ...extra });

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
    { phone: `+${A}`, firstName: "Ad", lastName: "Soyad", position: "Vəzifə", company: "Şirkət", kind: "standard" },
    { phone: `+${B}`, firstName: "İkinci", lastName: "Operator", position: "Vəzifə", company: "Şirkət", kind: "standard" },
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

test("active kinds are created, listed, changed and kept without duplicates; a cancelled kind is refused", async () => {
  const kinds = ["department_head", "tech_admin", "request", "operator", "warehouse"];
  const made: Record<string, number> = {};
  for (const [i, kind] of kinds.entries()) {
    const created = await api("/bot/numbers", person(`05000001${i}0`.slice(0, 10), kind));
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.equal(created.json.kind, kind);
    made[kind] = created.json.id;
  }
  const listed = (await api("/bot/numbers")).json as any[];
  for (const kind of kinds) assert.equal(listed.find((x) => x.id === made[kind]).kind, kind);
  // Same number twice: refused, nothing duplicated.
  assert.equal((await api("/bot/numbers", person("0500000100", "department_head"))).status, 409);
  // A change of role is saved at once and the person's old draft is dropped.
  assert.equal((await api(`/bot/numbers/${made["operator"]}`, person("0500000130", "request"), "PUT")).status, 200);
  assert.equal(((await api("/bot/numbers")).json as any[]).find((x) => x.id === made["operator"]).kind, "request");
  // A storekeeper needs a named active warehouse supervisor.
  assert.equal((await api("/bot/numbers", person("0500000150", "storekeeper"))).status, 400);
  const subordinate = await api("/bot/numbers", person("0500000150", "storekeeper", { supervisorId: made["warehouse"] }));
  assert.equal(subordinate.status, 201);
  assert.equal(subordinate.json.supervisorId, made["warehouse"]);
  await db.delete(botNumbersTable).where(eq(botNumbersTable.id, subordinate.json.id));
  // Retired kinds cannot be given to a new number or assigned by changing one.
  for (const kind of ["standard", "receipt", "field_chief", "project_lead", "material_coordinator", "warehouse_inspector", "work_executor", "storekeeper_assistant", "registration_operator"]) {
    assert.equal((await api("/bot/numbers", person("0500000150", kind))).status, 400, kind);
    assert.equal((await api(`/bot/numbers/${made["request"]}`, person("0500000110", kind), "PUT")).status, 400, kind);
  }
  assert.equal((await api("/bot/numbers", person("0500000140", "no_such_role"))).status, 400);
  // The tests below use their own numbers: remove these.
  await db.delete(botNumbersTable).where(inArray(botNumbersTable.id, Object.values(made)));
});

test("a request finished with no Departament Müdiri is saved and waits with a visible reason", async () => {
  const r = await request();
  assert.deepEqual([r.number, r.status], [1, "pending"]);
  assert.equal(to(A).filter((x) => bodyOf(x) === requestAcceptedText(1)).length, 1);
  const out = await outboxOf(r.id);
  assert.deepEqual([out!.status, out!.reason], ["waiting", "no_recipient"]);
  const listed = (await api("/bot/requests?status=pending")).json;
  assert.equal(listed.items[0].managerNotice.state, "waiting");
  assert.equal(listed.items[0].managerNotice.reason, "no_recipient");
  assert.equal((await api("/bot/requests/count")).json.pending, 1);
  // The next ordinary message starts an empty new request.
  await send(text("Salam"));
  assert.match(bodyOf(to(A).at(-1)), /^Salam, Ad Soyad!$/);
  // The list button: the new name, within WhatsApp's 20-character limit, with the four request types inside.
  const menu = (to(A).at(-1) as any).interactive;
  assert.equal(menu.action.button, "Müraciətinizi seçin");
  assert.ok(menu.action.button.length <= 20);
  assert.deepEqual(menu.action.sections[0].rows.map((r: any) => r.id), ["entry", "exit", "declaration", "release_act"]);
  const [draft] = await db.select().from(botDraftsTable);
  assert.deepEqual([draft!.step, draft!.mediaIds, draft!.answers], ["kind", [], {}]);
  await db.delete(botDraftsTable);
});

test("adding the Departament Müdiri number reaches him with a template message without waiting for him to write; his answer opens the request, sent with two buttons", async () => {
  assert.equal((await api("/bot/numbers", person("0500000099", "department_head", { firstName: "Müdir", lastName: "Müdirov" }))).status, 201);
  const [first] = await db.select().from(botRequestsTable);
  // He never wrote: only the template goes out (the request itself needs his 24 hours), once, with the request's data in its parameters.
  const waiting = (await outboxOf(first!.id))!;
  assert.deepEqual([waiting.status, waiting.reason, waiting.delivery], ["waiting", "awaiting_reply", "accepted"]);
  assert.ok(waiting.templateSentAt && waiting.providerMessageId && !waiting.sentAt);
  assert.equal(to(M).length, 1);
  const template = to(M)[0].template;
  assert.deepEqual([to(M)[0].type, template.name, template.language.code], ["template", "yeni_muraciet", "az"]);
  assert.deepEqual(template.components[0].parameters.map((p: any) => p.text), ["1", "Ad Soyad", "Şirkət"]);
  assert.deepEqual(template.components[1], { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: `bo:${first!.id}` }] });
  assert.equal(sentToManager(first!.id).length, 0);
  // Asked again by the sweeper: no second template.
  await dispatchBotOutbox(botServices);
  await dispatchBotOutbox(botServices, { waiting: true });
  assert.equal(to(M).length, 1);
  // The template's own delivery is tracked on the row, apart from the request.
  await fake.notify(`${base}/api/bot/webhook`, fake.statusEnvelope(waiting.providerMessageId!, "delivered"));
  assert.equal((await outboxOf(first!.id))!.delivery, "delivered");
  // His tap on the template's button opens the 24 hours: it neither decides nor starts a request, and the request follows.
  await send(button(`bo:${first!.id}`), M);
  assert.equal((await statusOf(first!.id)).status, "pending");
  assert.equal(to(M).filter((r) => r.type === "text").length, 0); // no answer of its own
  assert.equal((await db.select().from(botDraftsTable)).length, 0);
  const sent = sentToManager(first!.id);
  assert.equal(sent.length, 1);
  const message = bodyOf(sent[0]);
  // Exactly nine lines, in this order, from this request's own data.
  assert.equal(message, [
    "Müraciət nömrəsi N1", "Təşkilatın adı: Şirkət", "Məsul şəxs: Ad Soyad", "Təyinat növü: Əraziyə giriş",
    "Haradan: Layihə X", "Haraya: Sahə 2", "Materialın adı: Qum", "Maşın nömrəsi: 99-AA-001", "İstifadə məqsədi: Dolğu",
  ].join("\n"));
  assert.deepEqual(sent[0].interactive.action.buttons.map((b: any) => [b.reply.id, b.reply.title]), [[`bd:${first!.id}:ok`, "Təsdiqlə"], [`bd:${first!.id}:no`, "Ləğv et"]]);
  const out = await outboxOf(first!.id);
  assert.deepEqual([out!.status, out!.reason, out!.delivery, out!.attempts], ["sent", null, "accepted", 2]); // the template, then the request itself
  assert.ok(out!.providerMessageId);
  assert.equal((await api("/bot/requests?status=pending")).json.items[0].managerNotice.state, "sent");
});

test("delivery statuses update the notice monotonically and never start a request", async () => {
  const [first] = await db.select().from(botRequestsTable);
  const out = (await outboxOf(first!.id))!;
  const post = async (status: string, code?: number) => assert.equal((await fake.notify(`${base}/api/bot/webhook`, fake.statusEnvelope(out.providerMessageId!, status, code))).status, 200);
  const drafts = (await db.select().from(botDraftsTable)).length, requests = (await db.select().from(botRequestsTable)).length, sentBefore = fake.replies.length;
  await post("delivered");
  assert.equal((await outboxOf(first!.id))!.delivery, "delivered");
  await post("sent"); // arrives late: must not go backwards
  await post("delivered");
  const after = (await outboxOf(first!.id))!;
  assert.equal(after.delivery, "delivered");
  assert.ok(after.deliveredAt);
  await post("read");
  assert.equal((await outboxOf(first!.id))!.delivery, "read");
  assert.deepEqual([(await db.select().from(botDraftsTable)).length, (await db.select().from(botRequestsTable)).length, fake.replies.length], [drafts, requests, sentBefore]);
});

test("parallel requests: the decision binds to its own request; repeats and opposite clicks change nothing", async () => {
  const first = (await db.select().from(botRequestsTable))[0]!;
  const second = await request(B);
  assert.equal(second.number, 2);
  assert.equal(sentToManager(second.id).length, 1);
  assert.equal(await (async () => (await statusOf(first.id)).status)(), "pending");
  const press = (id: number, d: "approved" | "cancelled", msgId?: string) => send(button(managerButtonId(id, d)), M, msgId);
  await press(second.id, "approved", "mgr-1");
  const decided = await statusOf(second.id);
  assert.deepEqual([decided.status, decided.decidedVia, decided.decidedByName, decided.decidedByPhone], ["approved", "whatsapp", "Müdir Müdirov", `+${M}`]);
  assert.ok(decided.decidedAt);
  assert.equal((await statusOf(first.id)).status, "pending");
  assert.equal((await api("/bot/requests/count")).json.pending, 1);
  assert.equal(to(B).filter((r) => bodyOf(r) === requestApprovedText(2)).length, 1);
  assert.equal(bodyOf(to(B).at(-1)), "2 nömrəli müraciətiniz təsdiqləndi.");
  assert.equal(to(A).filter((r) => /Müdir Müdirov tərəfindən/.test(bodyOf(r))).length, 0);
  assert.equal((await db.select().from(activityLogTable).where(eq(activityLogTable.entityId, second.id))).filter((l) => l.action === "bot.request.approved").length, 1);
  // Same delivery again, the same button again, the opposite button: nothing changes, one notice only.
  const beforeRepeat = fake.replies.length;
  await press(second.id, "approved", "mgr-1");
  await press(second.id, "approved");
  assert.equal(fake.replies.length, beforeRepeat, "a repeat sends no message");
  await press(second.id, "cancelled");
  assert.equal(fake.replies.length, beforeRepeat, "a repeat sends no message");
  assert.equal((await statusOf(second.id)).status, "approved");
  assert.equal(to(B).filter((r) => /nömrəli müraciətiniz/.test(bodyOf(r))).length, 1);
  assert.equal((await db.select().from(botOutboxTable).where(and(eq(botOutboxTable.requestId, second.id), eq(botOutboxTable.kind, "requester_decision")))).length, 1);
  assert.equal((await outboxOf(second.id, "requester_decision"))!.status, "sent");
});

test("a decision in the panel wins over the buttons already in the manager's chat", async () => {
  const first = (await db.select().from(botRequestsTable))[0]!;
  const decision = await api(`/bot/requests/${first.id}/decision`, { status: "cancelled" });
  assert.equal(decision.status, 200);
  assert.equal(decision.json.decidedVia, "panel");
  assert.equal(bodyOf(to(A).at(-1)), requestCancelledText(1));
  assert.equal(bodyOf(to(A).at(-1)), "1 nömrəli müraciətiniz ləğv edildi.");
  const beforeRepeat = fake.replies.length;
  await send(button(managerButtonId(first.id, "approved")), M);
  assert.equal(fake.replies.length, beforeRepeat);
  assert.equal((await statusOf(first.id)).status, "cancelled");
  assert.equal(to(A).filter((r) => /nömrəli müraciətiniz/.test(bodyOf(r))).length, 1);
  assert.equal((await api(`/bot/requests/${first.id}/decision`, { status: "approved" })).status, 409);
});

test("only the active Departament Müdiri number decides; other roles and outsiders cannot", async () => {
  const third = await request();
  assert.equal(third.number, 3);
  assert.equal((await api("/bot/numbers", person("0500000011", "request"))).status, 201);
  assert.equal((await api("/bot/numbers", person("0500000012", "request"))).status, 201);
  // A «Müraciət» number is a creator (the usual greeting) but decides nothing.
  for (const from of [CHIEF, "994500000012"]) {
    await send(button(managerButtonId(third.id, "approved")), from);
    assert.equal(bodyOf(to(from).at(-1)), "Bu düymə artıq aktiv deyil."); // no rights, no action
  }
  const draftsBefore = (await db.select().from(botDraftsTable)).length;
  await send(button(managerButtonId(third.id, "cancelled")), "994500000077"); // not registered at all
  assert.equal((await statusOf(third.id)).status, "pending");
  assert.equal((await db.select().from(botDraftsTable)).length, draftsBefore);
  // A standard sender pressing the manager's button decides nothing and starts nothing.
  await send(button(managerButtonId(third.id, "approved")), B);
  assert.equal(bodyOf(to(B).at(-1)), BOT_STALE_BUTTON);
  assert.equal((await statusOf(third.id)).status, "pending");
  assert.equal((await db.select().from(botDraftsTable).where(eq(botDraftsTable.step, "kind"))).length, 0);
  // A paused manager number cannot decide either.
  const paused = (await db.select().from(botNumbersTable).where(eq(botNumbersTable.kind, "department_head")))[0]!;
  await api(`/bot/numbers/${paused.id}`, person("0500000099", "department_head", { isActive: false, firstName: "Müdir", lastName: "Müdirov" }), "PUT");
  await send(button(managerButtonId(third.id, "approved")), M);
  assert.equal(bodyOf(to(M).at(-1)), "Bu nömrə üçün xidmət əlçatan deyil.");
  assert.equal((await statusOf(third.id)).status, "pending");
  await api(`/bot/numbers/${paused.id}`, person("0500000099", "department_head", { firstName: "Müdir", lastName: "Müdirov" }), "PUT");
});

test("two active Departament Müdiri numbers: the request goes to both, once each", async () => {
  assert.equal((await api("/bot/numbers", person("0500000098", "department_head", { firstName: "İkinci", lastName: "Müdir" }))).status, 201);
  const fourth = await request();
  const rows = await db.select().from(botOutboxTable).where(and(eq(botOutboxTable.requestId, fourth.id), eq(botOutboxTable.kind, "manager_request")));
  assert.deepEqual(rows.map((r) => r.recipientPhone).sort(), ["+994500000098", `+${M}`]);
  // The second one has not written yet: his notice waits for his first message; the first one got his at once.
  assert.equal(sentToManager(fourth.id).length, 1);
  assert.equal(rows.find((r) => r.recipientPhone === "+994500000098")!.reason, "awaiting_reply"); // template sent, request follows his answer
  const second = (await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, "+994500000098")))[0]!;
  assert.equal((await api(`/bot/numbers/${second.id}`, person("0500000098", "department_head", { isActive: false }), "PUT")).status, 200);
  await dispatchBotOutbox(botServices, { waiting: true });
  // A paused number is dropped from the recipients; the first one's notice was not repeated.
  assert.equal(sentToManager(fourth.id).length, 1);
  assert.equal((await db.select().from(botOutboxTable).where(and(eq(botOutboxTable.requestId, fourth.id), eq(botOutboxTable.recipientPhone, "+994500000098"))))[0]!.status, "skipped");
});

test("a failed send keeps the request and its data, retries later and sends exactly once", async () => {
  const before = (await db.select().from(botRequestsTable)).length;
  const fifth = await request(A, {});
  assert.equal((await db.select().from(botRequestsTable)).length, before + 1);
  assert.equal(fifth.project, "Layihə X");
  assert.equal((await db.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, (await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, `+${A}`)))[0]!.id))).length, 0);
  let out = (await outboxOf(fifth.id))!;
  assert.deepEqual([out.status, out.reason, out.attempts], ["pending", "send_failed", 1]);
  assert.ok(out.nextAttemptAt.getTime() > Date.now());
  // Too early: the sweeper leaves it alone. Then the retry time comes, the provider is back.
  await dispatchBotOutbox(botServices);
  assert.equal(sentToManager(fifth.id).length, 0);
  await db.update(botOutboxTable).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(botOutboxTable.id, out.id));
  await dispatchBotOutbox(botServices);
  await dispatchBotOutbox(botServices);
  assert.equal(sentToManager(fifth.id).length, 1);
  out = (await outboxOf(fifth.id))!;
  assert.deepEqual([out.status, out.attempts], ["sent", 2]);
});

test("outside the 24 hours the notice waits and goes out when the recipient writes; a failed notice never undoes a decision", async () => {
  const head = (await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, `+${M}`)))[0]!;
  // The provider reports «recipient has not written for 24 hours».
  const sixth = await request(B, { code: 131047 });
  let out = (await outboxOf(sixth.id))!;
  // The refusal reopened nothing: his window is known to be closed. The provider is still refusing everything at that
  // moment, so the template that follows is refused too and the notice is retried later.
  assert.deepEqual([out.status, out.reason], ["pending", "send_failed"]);
  assert.equal((await db.select().from(botNumbersTable).where(eq(botNumbersTable.id, head.id)))[0]!.lastInboundAt, null);
  await db.update(botOutboxTable).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(botOutboxTable.id, out.id));
  await dispatchBotOutbox(botServices);
  assert.equal(sentToManager(sixth.id).length, 0);
  out = (await outboxOf(sixth.id))!;
  assert.deepEqual([out.status, out.reason], ["waiting", "awaiting_reply"]); // the template went instead
  await send(text("Salam"), M);
  assert.equal(sentToManager(sixth.id).length, 1);
  // He decides while the provider is down: the decision stands, the notice to the sender stays queued.
  fake.failSend = true;
  await send(button(managerButtonId(sixth.id, "cancelled")), M);
  fake.failSend = false;
  assert.equal((await statusOf(sixth.id)).status, "cancelled");
  out = (await outboxOf(sixth.id, "requester_decision"))!;
  assert.deepEqual([out.status, out.reason], ["pending", "send_failed"]);
  assert.equal((await api("/bot/requests/count")).json.pending, 3);
  await db.update(botOutboxTable).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(botOutboxTable.id, out.id));
  await dispatchBotOutbox(botServices);
  assert.equal(to(B).filter((r) => bodyOf(r) === "6 nömrəli müraciətiniz ləğv edildi.").length, 1);
  assert.equal(await statusOf(sixth.id).then((r) => r.status), "cancelled");
  // A status «failed: 131047» for a sent notice puts it back to waiting.
  const seventh = await request();
  const sent = (await outboxOf(seventh.id))!;
  assert.equal(sent.status, "sent");
  await fake.notify(`${base}/api/bot/webhook`, fake.statusEnvelope(sent.providerMessageId!, "failed", 131047));
  const again = (await outboxOf(seventh.id))!;
  assert.deepEqual([again.status, again.reason, again.delivery], ["waiting", "window_closed", "failed"]);
  await send(text("Salam"), M);
  const resent = (await outboxOf(seventh.id))!;
  assert.deepEqual([resent.status, resent.delivery], ["sent", "accepted"]);
});

test("pressing ok and cancel at the same moment decides once and tells the sender once", async () => {
  const eighth = await request();
  await Promise.all([send(button(managerButtonId(eighth.id, "approved")), M), send(button(managerButtonId(eighth.id, "cancelled")), M)]);
  const row = await statusOf(eighth.id);
  assert.ok(row.status === "approved" || row.status === "cancelled");
  const told = to(A).filter((r) => new RegExp(`^${eighth.number} nömrəli müraciətiniz`).test(bodyOf(r)));
  assert.equal(told.length, 1);
  assert.equal(bodyOf(told[0]), (row.status === "approved" ? requestApprovedText : requestCancelledText)(eighth.number));
  const [{ n: total }] = await db.select({ n: count() }).from(botOutboxTable).where(and(eq(botOutboxTable.requestId, eighth.id), eq(botOutboxTable.kind, "requester_decision")));
  assert.equal(total, 1);
});
