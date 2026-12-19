/**
 * Hand-written Cloud API scenarios against an isolated database.
 * +994500000001 = standard sender, +994500000002 = receipt sender;
 * every request contains 2 PNG and the five answers, given in the web form the bot links to (WhatsApp Flows are
 * not available on this connection) and sent with the one final «Bitdi».
 * Expected: one request per completed conversation, its sender snapshot, 1 archived PDF, no scale rows.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "bot" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, botNumbersTable, botDraftsTable, botMessagesTable, botRequestsTable, botMediaTable, usersTable, activityLogTable, recordsTable } = await import("@workspace/db");
const { eq, like, count, inArray } = await import("drizzle-orm");
const { sweepExpiredDrafts } = await import("../lib/bot-expiry");
const { botServices, processBotNotification, BOT_DRAFT_TTL } = await import("../lib/bot-intake");
const { botButtonId, BOT_STALE_BUTTON, requestAcceptedText, requestApprovedText, requestCancelledText } = await import("../lib/bot-messages");
const { default: app } = await import("../app");
const { sniffBotMedia, limitedBytes, BOT_MEDIA_LIMIT } = await import("../lib/bot-transport");
const fake = new WhatsAppTestServer();
let server: Server, base = "", n = 0;
const files = new Map<string, Buffer>();
const oldStorage = botServices.storage;
const cookies: Record<string, string> = {};
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const rawText = "Layihənin adı: Layihə X\nMaterialın adı: Qum\nTəyinat yeri: Sahə 2\nİstifadə məqsədi: Dolğu\nNəqliyyat vasitəsinin dövlət qeydiyyat nişanı: 99-AA-001\n  Əlavə: olduğu kimi  ";
function envelope(content: Record<string, unknown>, from = "994500000001", id = `msg-${++n}`) { return fake.envelope(from, id, content); }
const text = (body: string) => ({ type: "text", text: { body } });
const button = (id: string) => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id } } });
const image = { type: "image", image: { id: "photo1", caption: "Sənəd" } };
async function send(content: Record<string, unknown>, from?: string, id?: string) {
  const response = await fake.notify(`${base}/api/bot/webhook`, envelope(content, from, id));
  assert.equal(response.status, 200, await response.text());
}
async function api(path: string, as?: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
  const response = await fetch(`${base}/api${path}`, {
    method, headers: { ...(as ? { cookie: cookies[as]! } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: response.headers.get("content-type")?.includes("application/json") ? await response.json() as any : null, response };
}
const rowsOfLast = (): { id: string; title: string }[] => fake.replies.at(-1)?.interactive?.action?.sections?.[0]?.rows ?? [];
const buttonsOfLast = (): { id: string; title: string }[] => (fake.replies.at(-1)?.interactive?.action?.buttons ?? []).map((b: any) => b.reply);
/** Presses a button of the latest bot message by its title, exactly as a phone would send it. */
async function press(title: string) {
  const found = buttonsOfLast().find((b) => b.title === title);
  assert.ok(found, `no «${title}» button on: ${fake.lastText()}`);
  await send(button(found.id));
}
const ANSWERS = { project: "Layihə X", material: "Qum", plate: "99-AA-001", destination: "Sahə 2", purpose: "Dolğu\nikinci sətir" };
/** The token of the newest form link the bot sent to this number (the link is a plain address in the message text). */
function formToken(to = "994500000001"): string {
  const mine = fake.replies.filter((r) => r.to === to);
  const link = [...mine].reverse().map((r) => /\/bot-form\/([\w-]+)/.exec(r.text?.body ?? "")?.[1]).find(Boolean);
  assert.ok(link, "no form link was sent");
  return link;
}
const form = (token: string, body?: unknown) =>
  fetch(`${base}/api/bot/form/${token}`, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then(async (response) => ({ status: response.status, json: await response.json() as any }));
async function startRequest(kind = "entry") {
  await send(text("Salam"));
  await send(button(kind));
  await send(image);
  await send(image);
  assert.equal((await form(formToken(), ANSWERS)).status, 200);
  await press("Bitdi");
  assert.equal(fake.lastText(), "Müraciəti göndərməyə əminsiniz?");
  await press("Əminəm");
}
before(async () => {
  await fake.start();
  process.env["WHATSAPP_APP_SECRET"] = fake.secret;
  process.env["WHATSAPP_VERIFY_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_ACCESS_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_TEST_API_URL"] = fake.url;
  botServices.storage = {
    configured: () => true,
    async put(key, bytes) { files.set(key, bytes); }, async get(key) { return files.get(key)!; }, async remove(key) { files.delete(key); },
  };
  fake.files.set("photo1", png);
  fake.files.set("pdf1", Buffer.from("%PDF-1.7\nreceipt\n%%EOF"));
  fake.files.set("bad", Buffer.from("<svg onload=alert(1)>"));
  const password = randomBytes(12).toString("hex");
  const passwordHash = await bcrypt.hash(password, 4);
  for (const [key, role] of [["admin", "admin"], ["operator", "op_1c"], ["root", "super_admin"], ["manager", "manager"]] as const) {
    await db.insert(usersTable).values({ username: `bot_${key}`, fullName: key, role, passwordHash });
  }
  await db.insert(botNumbersTable).values([
    { phone: "+994500000001", firstName: "Ad", lastName: "Soyad", position: "Vəzifə", company: "Şirkət", kind: "standard" },
    { phone: "+994500000002", firstName: "Qəbz", lastName: "Operator", position: "Operator", company: "Şirkət", kind: "receipt" },
  ]);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const key of ["admin", "operator", "root", "manager"]) {
    const response = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: `bot_${key}`, password }) });
    assert.equal(response.status, 200);
    cookies[key] = response.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
  }
});
after(async () => {
  botServices.storage = oldStorage;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close(); await pool.end();
});

test("verification handshake and raw-byte signature reject tampering without saving anything", async () => {
  const good = new URL(`${base}/api/bot/webhook`);
  good.searchParams.set("hub.mode", "subscribe"); good.searchParams.set("hub.challenge", "check");
  good.searchParams.set("hub.verify_token", process.env["WHATSAPP_VERIFY_TOKEN"]!);
  assert.equal(await (await fetch(good)).text(), "check");
  good.searchParams.set("hub.verify_token", "wrong");
  assert.equal((await fetch(good)).status, 403);
  const empty = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
  const replies = fake.replies.length;
  for (const signature of [undefined, "sha256=invalid", fake.signature(empty + " "), fake.signature(empty)]) {
    const headers = new Headers({ "Content-Type": "application/json" });
    if (signature) headers.set("X-Hub-Signature-256", signature);
    const response = await fetch(`${base}/api/bot/webhook`, { method: "POST", headers, body: empty });
    assert.equal(response.status, signature === fake.signature(empty) ? 200 : 403);
    if (response.status === 403) assert.equal(await response.text(), "Forbidden");
  }
  assert.equal(fake.replies.length, replies);
  assert.equal((await fake.notify(`${base}/api/bot/webhook`, envelope(text("Salam")), { badSignature: true })).status, 403);
  assert.equal((await db.select().from(botDraftsTable)).length, 0);
  assert.equal((await db.select().from(botMessagesTable)).length, 0);
  const pretty = envelope(text("Salam"), "994500000009");
  assert.equal((await fake.notify(`${base}/api/bot/webhook`, pretty, { pretty: true })).status, 200);
  const raw = JSON.stringify(pretty);
  assert.equal((await fetch(`${base}/api/bot/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": fake.signature(raw) }, body: `${raw} ` })).status, 403);
});
test("unregistered number gets a neutral reply and leaves no stored data", async () => {
  const before = await db.select().from(botMessagesTable);
  await send(text("Salam"), "994500000009");
  assert.equal(fake.lastText(), "Bu nömrə üçün xidmət əlçatan deyil.");
  assert.equal((await db.select().from(botMessagesTable)).length, before.length);
  assert.equal((await db.select().from(botDraftsTable)).length, 0);
});
test("complete request: photos, the form, one final «Bitdi»; duplicates, exact fields and sender snapshot", async () => {
  await send(text("Salam"));
  assert.equal(fake.lastText(), "Salam, Ad Soyad!");
  // Four choices do not fit three buttons: a list with the two directions and the two document types.
  assert.equal(fake.replies.at(-1)?.interactive?.type, "list");
  assert.deepEqual(rowsOfLast().map((r) => r.title), ["Əraziyə giriş", "Ərazidən çıxış", "Giriş Bəyannaməsi", "Buraxılış aktı"]);
  await send(button("entry"));
  assert.equal(fake.lastText(), "2 şəkil göndərin.");
  assert.deepEqual(buttonsOfLast(), []); // no «Bitdi» at the photo step
  const asked = fake.replies.length;
  await send(text("şəkil yerinə mətn"));
  assert.equal(fake.replies.length, asked); // the photo request is said once; a typed word is not answered with it again
  const duplicate = envelope(image);
  await Promise.all([fake.notify(`${base}/api/bot/webhook`, duplicate), fake.notify(`${base}/api/bot/webhook`, duplicate)]);
  assert.equal((await db.select().from(botMediaTable)).length, 1);
  // The first photo is kept without any answer: the stage entry already asked for two.
  assert.equal(fake.replies.length, asked);
  assert.equal(fake.replies.filter((r) => r.to === "994500000001" && r.text?.body === "2 şəkil göndərin.").length, 1); // the stage entry only
  assert.equal(fake.replies.some((r) => /Daha 1/.test(r.text?.body ?? "")), false);
  // A draft image is never exposed to the panel.
  const [draftMedia] = await db.select().from(botMediaTable);
  assert.equal((await api(`/bot/media/${draftMedia!.id}`, "admin")).status, 404);
  // One photo is not enough: typed «Bitdi» does nothing, the form is not offered yet.
  await send(text("Bitdi"));
  assert.equal(fake.replies.length, asked); // no «Daha 1 şəkil göndərin.» either
  assert.equal((await db.select().from(botRequestsTable)).length, 0);
  // The second photo opens the form; a request has exactly two photos, a third is answered and not stored.
  await send(image);
  assert.match(fake.lastText(), /^Məlumatları doldurun: .*\/bot-form\/\d+-\d+-[a-f0-9]{32}$/);
  assert.deepEqual(buttonsOfLast(), []);
  const token = formToken();
  await send(image);
  assert.equal(fake.lastText(), "2 şəkil artıq qəbul edilib.");
  assert.equal((await db.select().from(botMediaTable)).length, 2);
  // Old buttons («Keç» of an earlier step, a per-step «Bitdi») are outdated and change nothing.
  const [open] = await db.select().from(botDraftsTable);
  const t0 = open!.startedAt.getTime();
  for (const old of [`skip:project:${t0}`, `skip:plate:${t0}`, `done:photos:${t0}`, `done:confirm:${t0}`, `edit:confirm:${t0}`, `done:project:${t0}`, `done:photos:${t0 - 1}`]) {
    await send(button(old));
    assert.ok(fake.lastText().startsWith(BOT_STALE_BUTTON), old);
    assert.match(fake.lastText(), /\/bot-form\//);
  }
  assert.equal((await db.select().from(botRequestsTable)).length, 0);
  assert.equal((await db.select().from(botDraftsTable))[0]!.step, "form");
  // Typed words in the form step only point at the form: answers are not taken from the chat.
  await send(text("Layihə X"));
  assert.match(fake.lastText(), /\/bot-form\//);
  assert.deepEqual((await db.select().from(botDraftsTable))[0]!.answers, {});

  // The form starts empty.
  const opened = await form(token);
  assert.deepEqual([opened.status, opened.json.answers, opened.json.photos], [200, {}, 2]);
  // Empty and whitespace-only answers are refused; the message names the field, the good answers are kept, nothing is sent.
  const quiet = fake.replies.length;
  const bad = await form(token, { ...ANSWERS, plate: "   ", destination: "" });
  assert.equal(bad.status, 400);
  assert.deepEqual(Object.keys(bad.json.fields).sort(), ["destination", "plate"]);
  assert.equal(bad.json.fields.plate, "«Maşın nömrəsi» sahəsi mütləq doldurulmalıdır");
  assert.equal(fake.replies.length, quiet);
  assert.equal(bad.json.error, "«Haraya» sahəsi mütləq doldurulmalıdır"); // the first missing field in form order
  const [kept] = await db.select().from(botDraftsTable);
  assert.deepEqual([kept!.step, kept!.answers], ["form", { project: ANSWERS.project, material: ANSWERS.material, purpose: ANSWERS.purpose }]);
  assert.equal((await form(token, { ...ANSWERS, project: 5 })).status, 400);
  assert.equal((await form(token, null as never)).status, 400);
  assert.equal((await form(token, { ...ANSWERS, purpose: "x".repeat(2001) })).json.fields.purpose, "«İstifadə məqsədi» sahəsi 2000 simvoldan uzun ola bilməz");
  assert.equal((await db.select().from(botRequestsTable)).length, 0);

  // Complete: the summary with the one final «Bitdi» comes only now; the plate is stored as typed text.
  const saved = await form(token, { ...ANSWERS, plate: "  99-AA-001 ", project: ` ${ANSWERS.project} ` });
  assert.deepEqual([saved.status, saved.json.notified, saved.json.whatsappUrl], [200, true, "https://wa.me/15551847913"]);
  // The two photos first, one after the other, then the summary with its buttons.
  // ONE message: the two photos as one picture on top, the data and the three buttons under it.
  assert.equal(fake.replies.slice(-1)[0].type, "interactive");
  assert.equal(fake.replies.slice(-1)[0].interactive.header.type, "image");
  assert.equal(fake.replies.slice(-2).filter((r) => r.type === "image").length, 0);
  assert.equal(fake.uploads.get(fake.replies.slice(-1)[0].interactive.header.image.id)!.type.startsWith("multipart/form-data"), true);
  assert.equal(fake.lastText(), "Məlumatlar qəbul edildi.\n\nHərəkət: Giriş\nHaradan: Layihə X\nHaraya: Sahə 2\nMaterialın adı: Qum\nMaşın nömrəsi: 99-AA-001\nİstifadə məqsədi: Dolğu ikinci sətir");
  assert.deepEqual(buttonsOfLast().map((b) => b.title), ["Bitdi", "Düzəliş", "Ləğv et"]);
  assert.equal((await db.select().from(botRequestsTable)).length, 0); // not created by the form
  const bitdi = buttonsOfLast().find((b) => b.title === "Bitdi")!.id;
  await send(button(bitdi));
  assert.equal(fake.lastText(), "Müraciəti göndərməyə əminsiniz?");
  assert.deepEqual(buttonsOfLast().map((b) => b.title), ["Əminəm", "Düzəliş et", "Ləğv et"]);
  assert.equal((await db.select().from(botRequestsTable)).length, 0); // «Bitdi» only asks
  const sure = buttonsOfLast().find((b) => b.title === "Əminəm")!.id;
  // Pressed twice at the same moment, and the very same delivery twice: one request.
  const done = envelope(button(sure));
  await Promise.all([fake.notify(`${base}/api/bot/webhook`, done), fake.notify(`${base}/api/bot/webhook`, done), fake.notify(`${base}/api/bot/webhook`, envelope(button(sure)))]);
  const requests = await db.select().from(botRequestsTable);
  assert.equal(requests.length, 1);
  assert.deepEqual([requests[0]!.number, requests[0]!.status, requests[0]!.kind, requests[0]!.rawText], [1, "pending", "entry", ""]);
  assert.deepEqual([requests[0]!.project, requests[0]!.material, requests[0]!.destination, requests[0]!.purpose, requests[0]!.plate], ["Layihə X", "Qum", "Sahə 2", "Dolğu\nikinci sətir", "99-AA-001"]);
  assert.equal((await db.select().from(botDraftsTable)).filter((d) => d.step !== "kind").length, 0);
  assert.equal(fake.replies.filter((r) => r.to === "994500000001" && r.text?.body === requestAcceptedText(1)).length, 1);
  assert.equal(requestAcceptedText(1), "Müraciət göndərildi. №1");
  // A press after the request is sent starts over and says the button is outdated; the link is dead.
  await send(button(bitdi));
  assert.ok(fake.lastText().startsWith(BOT_STALE_BUTTON));
  assert.equal((await db.select().from(botRequestsTable)).length, 1);
  assert.deepEqual([(await form(token)).status, (await form(token, ANSWERS)).status], [404, 404]);
  await db.delete(botDraftsTable);
  await db.update(botNumbersTable).set({ company: "Başqa şirkət" }).where(eq(botNumbersTable.phone, "+994500000001"));
  const list = await api("/bot/requests?status=pending", "operator");
  assert.equal(list.json.items[0].sender.company, "Şirkət");
  assert.equal(list.json.items[0].media.length, 2);
  assert.equal(JSON.stringify(list.json).includes("objectKey"), false);
  assert.equal((await api("/bot/requests/count", "manager")).json.pending, 1);
  assert.equal((await api(`/bot/media/${draftMedia!.id}`)).status, 401);
  const view = await api(`/bot/media/${draftMedia!.id}`, "operator");
  assert.equal(view.status, 200);
  assert.equal(view.response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await view.response.arrayBuffer()), png);
  // The business number the sender writes to is remembered for the later notices.
  assert.equal((await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, "+994500000001")))[0]!.phoneId, "10001");
});
test("a «Bitdi» over an incomplete record creates nothing, names the missing field and keeps the answers", async () => {
  await db.delete(botDraftsTable);
  await send(text("Salam")); await send(button("exit")); await send(image); await send(image);
  // As an older «Keç» left it: a summary with a field missing.
  await db.update(botDraftsTable).set({ step: "confirm", answers: { project: "Layihə Y", material: "Qum", plate: "  ", destination: "Sahə 2" } });
  const before = (await db.select().from(botRequestsTable)).length;
  await send(text("Bitdi"));
  assert.equal((await db.select().from(botRequestsTable)).length, before);
  assert.match(fake.lastText(), /^Müraciət göndərilmədi: «Maşın nömrəsi» sahəsi mütləq doldurulmalıdır\./);
  assert.match(fake.lastText(), /\/bot-form\//);
  const [draft] = await db.select().from(botDraftsTable);
  assert.deepEqual([draft!.step, draft!.answers.project, draft!.answers.material, draft!.answers.destination, draft!.mediaIds.length], ["form", "Layihə Y", "Qum", "Sahə 2", 2]);
  // The form shows what was kept; a second press of the old summary does nothing.
  assert.equal((await form(formToken())).json.answers.project, "Layihə Y");
  await send(text("Bitdi"));
  assert.equal((await db.select().from(botRequestsTable)).length, before);
  // Fewer than two photos at the final step: back to the photos, nothing created.
  await db.update(botDraftsTable).set({ step: "confirm", answers: ANSWERS, mediaIds: [] });
  await send(text("Bitdi"));
  assert.match(fake.lastText(), /ən azı 2 şəkil/);
  assert.equal((await db.select().from(botRequestsTable)).length, before);
  await db.delete(botDraftsTable);
});
test("«Düzəliş» reopens the form with the answers; «Ləğv et» drops only the unsent draft; a form cannot be saved before two photos", async () => {
  await db.delete(botDraftsTable);
  await send(text("Salam")); await send(button("exit")); await send(image);
  const early = (await db.select().from(botDraftsTable))[0]!;
  const { botFormToken } = await import("../lib/bot-form-token");
  const [owner] = await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, "+994500000001"));
  const forged = botFormToken(owner!.id, early.startedAt);
  assert.equal((await form(forged, ANSWERS)).status, 409); // one photo only
  await send(image);
  const token = formToken();
  assert.equal(token, forged);
  assert.equal((await form(token, ANSWERS)).status, 200);
  await press("Düzəliş");
  assert.match(fake.lastText(), /\/bot-form\//);
  assert.equal((await db.select().from(botDraftsTable))[0]!.step, "form");
  assert.deepEqual((await form(token)).json.answers, ANSWERS);
  assert.equal((await form(token, { ...ANSWERS, project: "Layihə Y" })).status, 200);
  assert.match(fake.lastText(), /\nHaradan: Layihə Y\n/);
  const [draft] = await db.select().from(botDraftsTable);
  assert.deepEqual([draft!.step, draft!.answers.project, draft!.answers.material, draft!.mediaIds.length], ["confirm", "Layihə Y", "Qum", 2]);
  const before = (await db.select().from(botRequestsTable)).length;
  await press("Ləğv et");
  assert.match(fake.lastText(), /^Salam,/);
  const [fresh] = await db.select().from(botDraftsTable);
  assert.deepEqual([fresh!.step, fresh!.mediaIds.length, fresh!.answers], ["kind", 0, {}]);
  assert.equal((await db.select().from(botRequestsTable)).length, before); // sent requests are untouched
  assert.deepEqual([(await form(token)).status, (await form(token, ANSWERS)).status], [404, 404]); // the cancelled draft's link is dead
  await db.delete(botDraftsTable);
});
test("the form link is signed: a changed number, time or signature opens nothing", async () => {
  await db.delete(botDraftsTable);
  await send(text("Salam")); await send(button("entry")); await send(image); await send(image);
  const token = formToken();
  const [id, ms, sig] = token.split("-") as [string, string, string];
  for (const bad of [`${Number(id) + 1}-${ms}-${sig}`, `${id}-${Number(ms) + 1}-${sig}`, `${id}-${ms}-${"0".repeat(32)}`, "x", `${id}-${ms}`, `${id}-${ms}-${sig}0`]) {
    assert.equal((await form(bad)).status, 404, bad);
    assert.equal((await form(bad, ANSWERS)).status, 404, bad);
  }
  assert.equal((await form(token)).status, 200);
  await db.delete(botDraftsTable);
});
test("receipt number archives PDF and images, no request menu, no scale record or report side effects", async () => {
  const doc = { type: "document", document: { id: "pdf1", caption: "Qəbz mətni" } };
  await send(doc, "994500000002", "receipt-pdf");
  await send(doc, "994500000002", "receipt-pdf");
  await send(image, "994500000002");
  await send(text("Salam"), "994500000002");
  assert.equal(fake.lastText(), "Tərəzi qəbzinin şəklini və ya PDF sənədini göndərin.");
  assert.equal((await api("/bot/archive", "operator")).status, 403);
  const archive = await api("/bot/archive", "admin");
  assert.equal(archive.json.total, 2);
  const pdf = archive.json.items.find((x: any) => x.media.mimeType === "application/pdf");
  assert.equal(pdf.media.caption, "Qəbz mətni");
  const download = await api(`/bot/media/${pdf.media.id}/download`, "admin");
  assert.equal(download.status, 200);
  assert.match(download.response.headers.get("content-disposition")!, /^attachment/);
  assert.equal((await db.select().from(botRequestsTable)).length, 1);
  assert.equal((await db.select({ n: count() }).from(recordsTable))[0]!.n, 0);
});
test("unfinished draft expires 20 minutes after it started, next message starts over", async () => {
  const then = new Date("2026-11-20T04:00:00Z");
  await processBotNotification(envelope(text("Salam")), botServices, then);
  await processBotNotification(envelope(button("entry")), botServices, then);
  await processBotNotification(envelope(image), botServices, new Date(then.getTime() + 19 * 60_000));
  // Messages do not extend the limit: it is counted from the start.
  const [started] = await db.select().from(botDraftsTable);
  assert.equal(started!.mediaIds.length, 1);
  const photoKey = (await db.select().from(botMediaTable).where(eq(botMediaTable.id, started!.mediaIds[0]!)))[0]!.objectKey;
  assert.ok(files.has(photoKey));
  assert.equal(BOT_DRAFT_TTL, 20 * 60_000);
  await processBotNotification(envelope(button("done")), botServices, new Date(then.getTime() + BOT_DRAFT_TTL));
  assert.equal(fake.lastText(), "Vaxt bitdi. Yeni müraciət yaradın.");
  assert.equal((await db.select().from(botDraftsTable)).length, 0);
  assert.equal((await db.select().from(botMediaTable).where(eq(botMediaTable.id, started!.mediaIds[0]!))).length, 0); // the photo row is gone
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(files.has(photoKey), false); // and the stored file
  assert.equal((await db.select().from(botRequestsTable)).length, 1);
  await processBotNotification(envelope(text("Salam")), botServices, new Date(then.getTime() + BOT_DRAFT_TTL + 1000));
  assert.equal(fake.lastText(), "Salam, Ad Soyad!");
  await db.delete(botDraftsTable);
});
test("after 20 minutes the form link, «Bitdi» and old buttons stop working; the sweeper clears an idle draft and tells once", async () => {
  await db.delete(botDraftsTable);
  const old = () => new Date(Date.now() - 21 * 60_000);
  const draftAt = async (then: Date) => {
    await processBotNotification(envelope(text("Salam")), botServices, then);
    await processBotNotification(envelope(button("entry")), botServices, then);
    await processBotNotification(envelope(image), botServices, then);
    await processBotNotification(envelope(image), botServices, then);
    const [draft] = await db.select().from(botDraftsTable);
    return draft!;
  };
  const requests = (await db.select().from(botRequestsTable)).length;
  // 1. The form of an expired request is not saved (and not even opened).
  const first = await draftAt(old());
  const link = formToken();
  const quiet = fake.replies.length;
  assert.deepEqual([(await form(link)).status, (await form(link, ANSWERS)).status], [404, 404]);
  assert.equal(fake.replies.length, quiet);
  assert.equal((await db.select().from(botDraftsTable))[0]!.answers.project, undefined);
  // 2. «Bitdi» of an expired request creates nothing, says so, and clears the draft and its photos.
  await db.update(botDraftsTable).set({ step: "confirm", answers: ANSWERS });
  const confirm = botButtonId("done", "confirm", first.startedAt.getTime());
  await send(button(confirm));
  assert.equal(fake.lastText(), "Vaxt bitdi. Yeni müraciət yaradın.");
  assert.equal((await db.select().from(botRequestsTable)).length, requests);
  assert.equal((await db.select().from(botDraftsTable)).length, 0);
  assert.equal((await db.select().from(botMediaTable).where(inArray(botMediaTable.id, first.mediaIds))).length, 0);
  // The old button after that only starts over; the next message gives a fresh greeting.
  await send(button(confirm));
  assert.ok(fake.lastText().startsWith(BOT_STALE_BUTTON));
  assert.equal((await db.select().from(botDraftsTable)).length, 1);
  await db.delete(botDraftsTable);
  // 3. An idle draft is cleared by the sweeper without any message, and the sender is told exactly once.
  const idle = await draftAt(old());
  const keys = (await db.select().from(botMediaTable).where(inArray(botMediaTable.id, idle.mediaIds))).map((m) => m.objectKey);
  assert.ok(keys.every((k) => files.has(k)));
  const told = () => fake.replies.filter((r) => r.to === "994500000001" && r.text?.body === "Vaxt bitdi. Yeni müraciət yaradın.").length;
  const before = told();
  assert.equal(await sweepExpiredDrafts(botServices), 1);
  assert.equal(await sweepExpiredDrafts(botServices), 0);
  assert.equal(told(), before + 1);
  assert.equal((await db.select().from(botDraftsTable)).length, 0);
  assert.ok(keys.every((k) => !files.has(k)));
  assert.equal((await db.select().from(botRequestsTable)).length, requests);
  // A fresh request is not touched by the sweeper.
  await send(text("Salam"));
  assert.equal(await sweepExpiredDrafts(botServices), 0);
  await db.delete(botDraftsTable);
});
test("transient media failures are retried; failed outgoing replies preserve state", async () => {
  await send(text("Salam")); await send(button("entry"));
  const retry = envelope(image);
  fake.failMedia = true;
  assert.equal((await fake.notify(`${base}/api/bot/webhook`, retry)).status, 503);
  assert.equal((await db.select().from(botMessagesTable).where(eq(botMessagesTable.id, retry.entry[0]!.changes[0]!.value.messages[0]!.id))).length, 0);
  fake.failMedia = false;
  assert.equal((await fake.notify(`${base}/api/bot/webhook`, retry)).status, 200);
  fake.failSend = true;
  await send(image); // the link cannot be delivered, the second photo and the step are kept
  const [kept] = await db.select().from(botDraftsTable);
  assert.deepEqual([kept!.step, kept!.mediaIds.length], ["form", 2]);
  // The link can be rebuilt from the draft; the form saves although the summary cannot be sent.
  const { botFormToken } = await import("../lib/bot-form-token");
  const [owner] = await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, "+994500000001"));
  const saved = await form(botFormToken(owner!.id, kept!.startedAt), ANSWERS);
  assert.deepEqual([saved.status, saved.json.notified], [200, false]);
  assert.equal((await db.select().from(botDraftsTable))[0]!.step, "confirm");
  fake.failSend = false;
  await send(text("Salam")); // any message shows the summary again, with «Bitdi»
  assert.match(fake.lastText(), /^Məlumatlar qəbul edildi\./);
  assert.deepEqual(buttonsOfLast().map((b) => b.title), ["Bitdi", "Düzəliş", "Ləğv et"]);
  await db.delete(botDraftsTable);
});
test("malicious media bytes and streamed oversize are rejected, not publicly rendered", async () => {
  const before = (await db.select().from(botMediaTable)).length;
  await send({ type: "document", document: { id: "bad" } }, "994500000002");
  assert.equal((await db.select().from(botMediaTable)).length, before);
  assert.equal(sniffBotMedia(Buffer.from("<html>")), null);
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(BOT_MEDIA_LIMIT + 1)); controller.close(); } });
  await assert.rejects(() => limitedBytes(new Response(stream)), /10 MB/);
});
test("number management permissions, uniqueness, deactivation and no Super Admin trace", async () => {
  const input = { phone: "0500000003", firstName: "  Ayrı ad  ", lastName: "Soyad", position: "Vəzifə", company: "Şirkət", kind: "tech_admin", isActive: true };
  assert.equal((await api("/bot/numbers", "operator", input)).status, 403);
  assert.equal((await api("/bot/numbers", undefined, input)).status, 401);
  const created = await api("/bot/numbers", "admin", input);
  assert.equal(created.status, 201);
  assert.equal(created.json.phone, "+994500000003");
  assert.equal(created.json.firstName, "  Ayrı ad  ");
  assert.equal((await api("/bot/numbers", "admin", input)).status, 409);
  assert.equal((await api("/bot/numbers", "admin", { ...input, phone: "wrong" })).status, 400);
  await send(text("Salam"), "994500000003");
  assert.equal((await api(`/bot/numbers/${created.json.id}`, "root", { ...input, isActive: false }, "PUT")).status, 200);
  const before = (await db.select().from(botMessagesTable)).length;
  await send(text("Salam"), "994500000003");
  assert.equal(fake.lastText(), "Bu nömrə üçün xidmət əlçatan deyil.");
  assert.equal((await db.select().from(botMessagesTable)).length, before);
  const logs = await db.select().from(activityLogTable).where(like(activityLogTable.action, "bot.number.%"));
  assert.equal(logs.length, 1);
});
test("Texniki Admin number: makes requests like a standard number; changing the kind drops a draft and the new rights apply at once", async () => {
  const input = { phone: "0500000007", firstName: "Texniki", lastName: "Admin", position: "Texniki Admin", company: "Şirkət", kind: "tech_admin", isActive: true };
  assert.equal((await api("/bot/numbers", "operator", input)).status, 403);
  assert.equal((await api("/bot/numbers", "admin", { ...input, kind: "nonsense" })).status, 400);
  const created = await api("/bot/numbers", "admin", input);
  assert.equal(created.status, 201);
  assert.equal(created.json.kind, "tech_admin");
  assert.equal((await api("/bot/numbers", "admin")).json.find((n: any) => n.id === created.json.id).kind, "tech_admin");
  // Requests that waited for somebody to decide them reach him too; his own conversation is what counts here.
  const lastTo = (phone: string) => { const r = fake.replies.filter((x) => x.to === phone && ((x as any).text?.body || (x as any).interactive) && !/^Müraciət nömrəsi N/.test((x as any).interactive?.body?.text ?? "")).at(-1) as any; return r?.text?.body ?? r?.interactive?.body?.text ?? ""; };
  // The same conversation as a standard number: greeting, two buttons, a draft.
  await send(text("Salam"), "994500000007");
  assert.equal(lastTo("994500000007"), "Salam, Texniki Admin!");
  await send(button("entry"), "994500000007");
  assert.equal(lastTo("994500000007"), "2 şəkil göndərin.");
  await send(image, "994500000007");
  assert.equal(lastTo("994500000007"), "2 şəkil göndərin."); // the first photo gets no answer
  assert.equal((await db.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, created.json.id))).length, 1);
  // Becomes Departament Müdiri: the draft is dropped, he creates nothing any more.
  assert.equal((await api(`/bot/numbers/${created.json.id}`, "admin", { ...input, kind: "department_head", generalApproval: true }, "PUT")).status, 200);
  assert.equal((await db.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, created.json.id))).length, 0);
  const media = (await db.select().from(botMediaTable)).length;
  await send(text("Salam"), "994500000007");
  assert.match(lastTo("994500000007"), /^Hazırda sizin qərarınızı gözləyən müraciət yoxdur|^Gözləyən müraciətlərin sayı/);
  await send(button("entry"), "994500000007");
  await send(image, "994500000007");
  assert.equal((await db.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, created.json.id))).length, 0);
  assert.equal((await db.select().from(botMediaTable)).length, media);
  // Saving the same number again creates no second number.
  assert.equal((await api("/bot/numbers", "admin", input)).status, 409);
  await db.delete(botNumbersTable).where(inArray(botNumbersTable.id, [created.json.id]));
});
test("decisions are permission checked and concurrent decisions succeed only once", async () => {
  const [request] = await db.select().from(botRequestsTable);
  assert.equal((await api(`/bot/requests/${request!.id}/decision`, "operator", { status: "approved" })).status, 403);
  assert.equal((await api(`/bot/requests/${request!.id}/decision`, "manager", { status: "cancelled" })).status, 403);
  const decisions = await Promise.all([
    api(`/bot/requests/${request!.id}/decision`, "admin", { status: "approved" }),
    api(`/bot/requests/${request!.id}/decision`, "admin", { status: "cancelled" }),
  ]);
  assert.deepEqual(decisions.map((r) => r.status).sort(), [200, 409]);
  const [row] = await db.select().from(botRequestsTable);
  assert.equal(row!.decidedByName, "admin"); assert.ok(row!.decidedAt);
  assert.equal((await api("/bot/requests/count", "admin")).json.pending, 0);
  assert.equal((await api(`/bot/requests?status=${row!.status}&search=Layihə`, "admin")).json.total, 1);
  for (const term of ["Qum", "99-AA", "Sahə 2", "Dolğu"]) assert.equal((await api(`/bot/requests?status=${row!.status}&search=${encodeURIComponent(term)}`, "admin")).json.total, 1, term);
  assert.equal((await db.select().from(activityLogTable).where(like(activityLogTable.action, "bot.request.%"))).length, 1);
  // The sender is told once, with the request number, after the decision is stored.
  const notices = fake.replies.filter((r) => r.to === "994500000001" && /^\d+ nömrəli müraciətiniz/.test(r.text?.body ?? ""));
  assert.equal(notices.length, 1);
  assert.equal(notices[0].text.body, (row!.status === "approved" ? requestApprovedText : requestCancelledText)(row!.number));
  assert.equal((await api(`/bot/requests/${request!.id}/decision`, "admin", { status: "approved" })).status, 409);
  assert.equal(fake.replies.filter((r) => /^\d+ nömrəli müraciətiniz/.test(r.text?.body ?? "")).length, 1);
});
test("Super Admin decisions store time but no identity or activity log", async () => {
  await db.delete(botDraftsTable);
  await startRequest("exit");
  const pending = (await api("/bot/requests", "admin")).json.items[0];
  assert.equal(pending.number, 2);
  assert.equal(pending.kind, "exit");
  assert.equal((await api(`/bot/requests/${pending.id}/decision`, "root", { status: "approved" })).status, 200);
  const [row] = await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, pending.id));
  assert.equal(row!.decidedByName, null); assert.ok(row!.decidedAt);
  assert.equal((await db.select().from(activityLogTable).where(like(activityLogTable.action, "bot.request.%"))).length, 1);
  assert.equal((await api("/bot/requests?dateFrom=bad", "admin")).status, 400);
  assert.equal((await api("/bot/archive?dateFrom=2026-11-22&dateTo=2026-11-20", "admin")).status, 400);
});
test("missing connection and storage do not stop the panel", async () => {
  const saved = process.env["WHATSAPP_ACCESS_TOKEN"]; delete process.env["WHATSAPP_ACCESS_TOKEN"];
  assert.equal((await api("/bot/status", "admin")).json.connected, false);
  assert.equal((await api("/bot/requests", "admin")).status, 200);
  assert.equal((await fake.notify(`${base}/api/bot/webhook`, envelope(text("Salam")))).status, 503);
  process.env["WHATSAPP_ACCESS_TOKEN"] = saved;
  const storage = botServices.storage;
  botServices.storage = { ...storage, configured: () => false };
  assert.equal((await api("/bot/status", "admin")).json.storageReady, false);
  const payload = envelope(image, "994500000002");
  assert.equal((await fake.notify(`${base}/api/bot/webhook`, payload)).status, 503);
  assert.equal((await api("/bot/archive", "admin")).status, 200);
  botServices.storage = storage;
  assert.equal((await fake.notify(`${base}/api/bot/webhook`, payload)).status, 200);
});
test("many senders at once keep their own conversations; one sender's messages in one notification stay in order", async () => {
  const extra = Array.from({ length: 7 }, (_, i) => `+9945000010${i}`);
  await db.insert(botNumbersTable).values(extra.map((phone, i) => ({ phone, firstName: `Ad${i}`, lastName: "Çoxlu", position: "V", company: "Ş", kind: "standard" as const })));
  const from = (i: number) => extra[i]!.slice(1);
  const parallel = extra.slice(0, 6);
  await Promise.all(parallel.map((_, i) => send(text("Salam"), from(i))));
  await Promise.all(parallel.map((_, i) => send(button(i % 2 ? "exit" : "entry"), from(i))));
  // Two photos of each sender, all twelve at once.
  await Promise.all(parallel.flatMap((_, i) => [send(image, from(i)), send(image, from(i))]));
  const mine = (await db.select().from(botDraftsTable)).filter((d) => d.mediaIds.length > 0);
  assert.equal(mine.length, 6);
  assert.ok(mine.every((d) => d.step === "form" && d.mediaIds.length === 2));
  assert.equal(new Set(mine.flatMap((d) => d.mediaIds)).size, 12); // nobody's photo landed in another draft
  // Each one got exactly one form link, with its own token.
  const tokens = parallel.map((_, i) => {
    const links = fake.replies.filter((r) => r.to === from(i) && /\/bot-form\//.test(r.text?.body ?? ""));
    assert.equal(links.length, 1, parallel[i]);
    return /\/bot-form\/([\w-]+)/.exec(links[0].text.body)![1]!;
  });
  assert.equal(new Set(tokens).size, 6);
  // The seventh writes "Salam", the kind and two photos in ONE notification: handled in this order.
  await send(text("Salam"), from(6));
  const stamp = () => `burst-${++n}`;
  const batch = { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "10001" }, messages: [
    { from: from(6), id: stamp(), timestamp: "1", ...button("exit") },
    { from: from(6), id: stamp(), timestamp: "1", ...image },
    { from: from(6), id: stamp(), timestamp: "1", ...image },
  ] } }] }] };
  assert.equal((await fake.notify(`${base}/api/bot/webhook`, batch)).status, 200);
  const [seventh] = await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, extra[6]!));
  const [last] = await db.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, seventh!.id));
  assert.deepEqual([last!.kind, last!.step, last!.mediaIds.length], ["exit", "form", 2]);
  assert.equal(fake.replies.filter((r) => r.to === from(6)).length, 3); // greeting, photos, link (the first photo is not answered)
  // Finish all six, each from its own form; every request carries its own answers.
  const before = (await db.select().from(botRequestsTable)).length;
  await Promise.all(tokens.map(async (t, i) => { assert.equal((await form(t, { ...ANSWERS, project: `Layihə ${i}` })).status, 200); }));
  for (let i = 0; i < parallel.length; i += 1) {
    const found = fake.replies.filter((r) => r.to === from(i) && /^Məlumatlar qəbul edildi\./.test(r.interactive?.body?.text ?? ""));
    await send(button(found.at(-1)!.interactive.action.buttons[0].reply.id), from(i));
    const ask = fake.replies.filter((r) => r.to === from(i) && r.interactive?.body?.text === "Müraciəti göndərməyə əminsiniz?");
    await send(button(ask.at(-1)!.interactive.action.buttons[0].reply.id), from(i));
  }
  const requests = (await db.select().from(botRequestsTable)).slice(before);
  assert.equal(requests.length, 6);
  assert.deepEqual(requests.map((r) => [r.sender.phone, r.project]).sort(), parallel.map((p, i) => [p, `Layihə ${i}`]).sort());
  assert.deepEqual(requests.map((r) => r.kind).sort(), ["entry", "entry", "entry", "exit", "exit", "exit"]);
  await db.delete(botDraftsTable).where(inArray(botDraftsTable.numberId, [seventh!.id]));
});
