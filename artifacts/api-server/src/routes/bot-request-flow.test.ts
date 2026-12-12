/**
 * Photo counting, the one summary message, the «Bitdi» → «Əminəm» / «Ləğv et» confirmation and the dispatch to the people
 * who decide, without them writing first. A stand-in Cloud API plays the provider.
 * +994500000001 writes requests; +994500000021 (Texniki Admin) and +994500000022 (Departament Müdiri) never wrote to the bot;
 * +994500000023 (Departament Müdiri) wrote a minute ago.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import sharp from "sharp";
import { prepareTestDatabase } from "@workspace/db/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "botflow" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, botNumbersTable, botDraftsTable, botRequestsTable, botOutboxTable, botMediaTable } = await import("@workspace/db");
const { eq, and } = await import("drizzle-orm");
const { botServices, BOT_DRAFT_TTL } = await import("../lib/bot-intake");
const { dispatchBotOutbox } = await import("../lib/bot-outbox");
const { composePhotoPreview } = await import("../lib/bot-preview");
const { managerButtonId, BOT_STALE_BUTTON } = await import("../lib/bot-messages");
const { default: app } = await import("../app");
const fake = new WhatsAppTestServer();
let server: Server, base = "", n = 0;
const files = new Map<string, Buffer>();
const oldStorage = botServices.storage;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const A = "994500000001", TA = "994500000021", DM = "994500000022", DM_OPEN = "994500000023", DM_NO_APPROVAL = "994500000024";
const text = (body: string) => ({ type: "text", text: { body } });
const button = (id: string) => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id } } });
const photo = (id = "photo1") => ({ type: "image", image: { id, caption: "" } });
const hook = (messages: { from: string; id: string; content: Record<string, unknown> }[]) => ({
  object: "whatsapp_business_account",
  entry: [{ changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "10001" }, messages: messages.map((m) => ({ from: m.from, id: m.id, timestamp: "1", ...m.content })) } }] }],
});
async function send(content: Record<string, unknown>, from = A, id = `msg-${++n}`) {
  const response = await fake.notify(`${base}/api/bot/webhook`, hook([{ from, id, content }]));
  assert.equal(response.status, 200, await response.text());
}
const to = (phone: string) => fake.replies.filter((r) => r.to === phone);
const bodyOf = (r: any): string => r.text?.body ?? r.interactive?.body?.text ?? "";
const buttonsOf = (r: any): { id: string; title: string }[] => (r?.interactive?.action?.buttons ?? []).map((b: any) => b.reply);
const idOf = (r: any, title: string) => buttonsOf(r).find((b) => b.title === title)!.id;
/** Where the current test's conversation starts: links and prompts of earlier tests are not counted. */
let mark = 0;
const links = (phone = A) => fake.replies.slice(mark).filter((r) => r.to === phone && /\/bot-form\//.test(bodyOf(r)));
/** Template messages sent to a person for one request (the request number is the first parameter). */
const templatesFor = (phone: string, number: number) => to(phone).filter((r) => r.type === "template" && r.template.components[0].parameters[0].text === String(number));
const ANSWERS = { project: "Layihə X", material: "Qum", plate: "99-AA-001", destination: "Sahə 2", purpose: "Dolğu" };
const form = (token: string, body?: unknown) =>
  fetch(`${base}/api/bot/form/${token}`, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() as any }));
const tokenOf = (phone = A) => /\/bot-form\/([\w-]+)/.exec(bodyOf(links(phone).at(-1)))![1]!;
const draftOf = async () => (await db.select().from(botDraftsTable))[0];
async function toPhotos(from = A) {
  await db.delete(botDraftsTable);
  mark = fake.replies.length;
  await send(text("Salam"), from);
  await send(button("entry"), from);
}
async function toSummary() {
  await toPhotos();
  await send(photo()); await send(photo());
  assert.equal((await form(tokenOf(), ANSWERS)).status, 200);
  return to(A).at(-1);
}

before(async () => {
  await fake.start();
  process.env["WHATSAPP_APP_SECRET"] = fake.secret;
  process.env["WHATSAPP_VERIFY_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_ACCESS_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_TEST_API_URL"] = fake.url;
  botServices.storage = { configured: () => true, async put(k, b) { files.set(k, b); }, async get(k) { return files.get(k)!; }, async remove(k) { files.delete(k); } };
  fake.files.set("photo1", png);
  fake.files.set("photo2", png);
  const person = (phone: string, first: string, kind: "standard" | "tech_admin" | "department_head", extra: object = {}) => ({ phone: `+${phone}`, firstName: first, lastName: "Test", position: "V", company: "Ş", kind, ...extra });
  await db.insert(botNumbersTable).values([
    person(A, "Ad", "standard"),
    // Approval is an explicit per-number permission, not implied by kind.
    person(TA, "Texniki", "tech_admin", { generalApproval: true }),
    person(DM, "Müdir", "department_head", { generalApproval: true }),
    person(DM_OPEN, "Açıq", "department_head", { generalApproval: true, lastInboundAt: new Date(Date.now() - 60_000), phoneId: "10001" }),
    person(DM_NO_APPROVAL, "İcazəsiz", "department_head", { generalApproval: false, lastInboundAt: new Date(), phoneId: "10001" }),
  ]);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  botServices.storage = oldStorage;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close(); await pool.end();
});

test("1. two photos in one notification: counted twice, the link comes once, no intermediate prompt", async () => {
  await toPhotos();
  assert.equal(fake.replies.slice(mark).filter((r) => r.to === A && bodyOf(r) === "2 şəkil göndərin.").length, 1);
  const before = to(A).length;
  const response = await fake.notify(`${base}/api/bot/webhook`, hook([{ from: A, id: "pair-1", content: photo() }, { from: A, id: "pair-2", content: photo("photo2") }]));
  assert.equal(response.status, 200);
  assert.equal((await draftOf())!.mediaIds.length, 2);
  assert.equal(to(A).length - before, 1);
  assert.match(bodyOf(to(A).at(-1)), /^Məlumatları doldurun: /);
  assert.equal(links().length, 1);
  assert.equal(fake.replies.slice(mark).some((r) => r.to === A && /Daha \d şəkil/.test(bodyOf(r))), false);
  assert.equal(fake.replies.slice(mark).filter((r) => r.to === A && bodyOf(r) === "2 şəkil göndərin.").length, 1); // not repeated after any photo
});

test("2. two photos sent separately and fast (at the same moment): the counter is right, one link, nothing lost", async () => {
  await toPhotos();
  await Promise.all([send(photo(), A, "fast-1"), send(photo("photo2"), A, "fast-2")]);
  const draft = (await draftOf())!;
  assert.deepEqual([draft.step, draft.mediaIds.length], ["form", 2]);
  assert.equal(new Set(draft.mediaIds).size, 2);
  assert.equal(links().length, 1);
  assert.equal(fake.replies.slice(mark).some((r) => r.to === A && /Daha \d şəkil/.test(bodyOf(r))), false);
});

test("3. the same photo event replayed: counted once, the link is not repeated", async () => {
  await toPhotos();
  await send(photo(), A, "dup-1");
  await send(photo(), A, "dup-1"); // the provider repeats the first photo
  await Promise.all([send(photo(), A, "dup-1"), send(photo(), A, "dup-1")]);
  assert.equal((await draftOf())!.mediaIds.length, 1);
  assert.equal(links().length, 0);
  await send(photo("photo2"), A, "dup-2");
  await send(photo("photo2"), A, "dup-2"); // and the second one, after the link
  await Promise.all([send(photo("photo2"), A, "dup-2"), send(photo("photo2"), A, "dup-2")]);
  assert.equal((await draftOf())!.mediaIds.length, 2);
  assert.equal(links().length, 1);
});

test("3b. a repeated tap of «Əraziyə giriş» in the photo stage is not answered with the start message again", async () => {
  await toPhotos();
  await send(photo());
  const quiet = to(A).length;
  await send(button("entry"));
  await send(button("entry"));
  assert.equal(to(A).length, quiet);
  assert.equal((await draftOf())!.mediaIds.length, 1);
  // Typed text is not answered either: the photo request was said once.
  await send(text("salam"));
  assert.equal(to(A).length, quiet);
});

const asked = (from = A) => fake.replies.slice(mark).filter((r) => r.to === from).filter((r) => bodyOf(r) === "2 şəkil göndərin.").length;
const noPrompts = (from = A) => fake.replies.slice(mark).filter((r) => r.to === from).every((r) => !/Daha \d şəkil/.test(bodyOf(r)));
const file = (id = "photo1") => ({ type: "document", document: { id, caption: "", filename: "IMG_0001.png" } });

test("3c. the whole conversation is: «2 şəkil göndərin.» once, two photos by camera or gallery, «Məlumatları doldurun» once", async () => {
  // Every way the two photos can arrive; each starts a new request and must give exactly these two bot messages.
  const ways: [string, () => Promise<void>][] = [
    ["camera, one after the other", async () => { await send(photo()); await send(photo("photo2")); }],
    ["gallery, both in one notification", async () => { await fake.notify(`${base}/api/bot/webhook`, hook([{ from: A, id: "g-1", content: photo() }, { from: A, id: "g-2", content: photo("photo2") }])); }],
    ["gallery, both at the same moment", async () => { await Promise.all([send(photo()), send(photo("photo2"))]); }],
    ["with captions", async () => { await send({ type: "image", image: { id: "photo1", caption: "birinci" } }); await send({ type: "image", image: { id: "photo2", caption: "ikinci" } }); }],
    ["as files (the gallery «send as document»)", async () => { await send(file()); await send(file("photo2")); }],
    ["one picture and one file, with a sticker and a reaction between", async () => {
      await send(photo()); await send({ type: "sticker", sticker: { id: "st" } }); await send({ type: "reaction", reaction: { emoji: "👍" } }); await send(file("photo2"));
    }],
  ];
  for (const [name, deliver] of ways) {
    await toPhotos();
    await deliver();
    const mine = fake.replies.slice(mark).filter((r) => r.to === A);
    assert.deepEqual(mine.map(bodyOf).map((b) => b.replace(/https?:\/\/\S+/, "<link>").replace(/^Salam, .*!$/, "<salam>")), ["<salam>", "2 şəkil göndərin.", "Məlumatları doldurun: <link>"], name);
    assert.deepEqual([(await draftOf())!.step, (await draftOf())!.mediaIds.length], ["form", 2], name);
  }
});

test("3d. nothing that is not a photo is answered at the photo stage; a file that is not a picture is refused, and counts for nothing", async () => {
  await toPhotos();
  const quiet = to(A).length;
  for (const content of [text("salam"), text("Bitdi"), text("2 şəkil"), { type: "sticker", sticker: { id: "st" } }, { type: "reaction", reaction: { emoji: "👍" } }, { type: "unsupported" }, button("exit")])
    await send(content);
  assert.equal(to(A).length, quiet);
  assert.equal(asked(), 1);
  files.set("a.pdf", Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n"));
  fake.files.set("a.pdf", Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n"));
  await send({ type: "document", document: { id: "a.pdf", caption: "", filename: "a.pdf" } });
  assert.match(bodyOf(to(A).at(-1)), /^Yalnız şəkil qəbul edilir/);
  assert.equal((await draftOf())!.mediaIds.length, 0);
  // The first photo keeps the counter and the request; the second finishes it.
  await send(photo());
  assert.equal(to(A).length, quiet + 1); // only the refusal above
  assert.equal((await draftOf())!.mediaIds.length, 1);
  await send(text("salam"));
  await send(photo("photo2"));
  assert.match(bodyOf(to(A).at(-1)), /^Məlumatları doldurun: /);
  assert.equal(links().length, 1);
  assert.equal(noPrompts(), true);
  assert.equal(asked(), 1);
  // A third picture or any later message does not send the link or the request again.
  const total = to(A).length;
  await send(photo()); // answered once with «2 şəkil artıq qəbul edilib.», no link
  assert.equal(links().length, 1);
  assert.equal(to(A).length, total + 1);
});

test("3e. an old button pressed at the photo stage is named as outdated and the photo request is not said again", async () => {
  await toPhotos();
  const t = (await draftOf())!.startedAt.getTime();
  await send(button(`done:confirm:${t}`));
  assert.equal(bodyOf(to(A).at(-1)), BOT_STALE_BUTTON);
  assert.equal(asked(), 1);
});

test("4. the saved form gives ONE message: the photos as one picture, the data and the buttons; a repeated save adds nothing", async () => {
  await toPhotos();
  await send(photo()); await send(photo("photo2"));
  const token = tokenOf();
  const sent = fake.replies.length, uploaded = fake.uploads.size;
  const saved = await form(token, ANSWERS);
  assert.deepEqual([saved.status, saved.json.notified], [200, true]);
  assert.equal(fake.replies.length - sent, 1);
  assert.equal(fake.uploads.size - uploaded, 1); // one composite picture, not two photos
  const summary = to(A).at(-1);
  assert.equal(summary.type, "interactive");
  assert.equal(summary.interactive.header.type, "image");
  assert.ok(fake.uploads.has(summary.interactive.header.image.id));
  assert.equal(bodyOf(summary), "Məlumatlar qəbul edildi.\n\nHərəkət: Giriş\nHaradan: Layihə X\nHaraya: Sahə 2\nMaterialın adı: Qum\nMaşın nömrəsi: 99-AA-001\nİstifadə məqsədi: Dolğu");
  assert.deepEqual(buttonsOf(summary).map((b) => b.title), ["Bitdi", "Düzəliş", "Ləğv et"]);
  assert.equal(to(A).slice(-2).filter((r) => r.type === "image").length, 0);
  // The originals stay stored separately.
  const draft = (await draftOf())!;
  assert.equal(draft.mediaIds.length, 2);
  assert.equal((await db.select().from(botMediaTable)).filter((m) => draft.mediaIds.includes(m.id)).length, 2);
  // The same save twice (a double click, a second tab, at once): no second summary.
  const count = fake.replies.length;
  assert.equal((await form(token, ANSWERS)).json.notified, true);
  await Promise.all([form(token, ANSWERS), form(token, ANSWERS)]);
  assert.equal(fake.replies.length, count);
  // Changed answers are a new summary.
  await form(token, { ...ANSWERS, project: "Layihə Y" });
  assert.equal(fake.replies.length - count, 1);
  assert.match(bodyOf(to(A).at(-1)), /Haradan: Layihə Y/);
  // A summary the provider refused is claimable again: saving once more sends it.
  fake.failSend = true;
  const failed = await form(token, { ...ANSWERS, project: "Layihə Z" });
  fake.failSend = false;
  assert.equal(failed.json.notified, false);
  const retry = fake.replies.length;
  assert.equal((await form(token, { ...ANSWERS, project: "Layihə Z" })).json.notified, true);
  assert.equal(fake.replies.length - retry, 1);
});

test("5. «Bitdi» only asks «Müraciəti göndərməyə əminsiniz?»; nothing is created or sent to anybody", async () => {
  const summary = await toSummary();
  const startedAt = (await draftOf())!.startedAt.getTime();
  const outside = fake.replies.filter((r) => r.to !== A).length, requests = (await db.select().from(botRequestsTable)).length;
  await send(button(idOf(summary, "Bitdi")));
  const ask = to(A).at(-1);
  assert.deepEqual([ask.to, bodyOf(ask), buttonsOf(ask).map((b) => b.title)], [A, "Müraciəti göndərməyə əminsiniz?", ["Əminəm", "Düzəliş et", "Ləğv et"]]);
  assert.equal((await db.select().from(botRequestsTable)).length, requests);
  assert.equal(fake.replies.filter((r) => r.to !== A).length, outside);
  const draft = (await draftOf())!;
  assert.deepEqual([draft.step, draft.startedAt.getTime()], ["final", startedAt]); // «Bitdi» does not extend the 20 minutes
  // «Bitdi» pressed again (or typed): the question again, not «köhnəlib».
  await send(button(idOf(summary, "Bitdi")));
  assert.equal(bodyOf(to(A).at(-1)), "Müraciəti göndərməyə əminsiniz?");
  await send(text("Bitdi"));
  assert.equal(bodyOf(to(A).at(-1)), "Müraciəti göndərməyə əminsiniz?");
  // The summary's other buttons and the form no longer change the request.
  await send(button(idOf(summary, "Düzəliş")));
  assert.ok(bodyOf(to(A).at(-1)).startsWith(BOT_STALE_BUTTON));
  assert.equal((await draftOf())!.step, "final");
  assert.equal((await form(tokenOf(), ANSWERS)).status, 409);
  assert.equal((await form(tokenOf())).status, 409);
  assert.equal((await db.select().from(botRequestsTable)).length, requests);
});

test("6. «Ləğv et» in the question cancels the draft, sends nothing to the admins and closes the link and the buttons; the next message starts a new request", async () => {
  const summary = await toSummary();
  const token = tokenOf();
  const ownPhotos = (await draftOf())!.mediaIds;
  await send(button(idOf(summary, "Bitdi")));
  const ask = to(A).at(-1);
  const outside = fake.replies.filter((r) => r.to !== A).length, requests = (await db.select().from(botRequestsTable)).length, outbox = (await db.select().from(botOutboxTable)).length;
  await send(button(idOf(ask, "Ləğv et")));
  assert.equal(bodyOf(to(A).at(-1)), "Müraciət ləğv edildi.");
  assert.deepEqual(buttonsOf(to(A).at(-1)), []);
  assert.equal((await db.select().from(botDraftsTable)).length, 0);
  assert.equal((await db.select().from(botRequestsTable)).length, requests);
  assert.equal((await db.select().from(botOutboxTable)).length, outbox);
  assert.equal(fake.replies.filter((r) => r.to !== A).length, outside); // nobody else heard of it
  assert.deepEqual([(await form(token)).status, (await form(token, ANSWERS)).status], [404, 404]);
  // Old buttons do nothing (not even «Əminəm» pressed late), and a button never creates a request.
  await send(button(idOf(ask, "Əminəm")));
  assert.ok(bodyOf(to(A).at(-1)).startsWith(BOT_STALE_BUTTON));
  assert.equal((await db.select().from(botRequestsTable)).length, requests);
  // The stale press started an empty request; the next ordinary message is answered from that empty request.
  await send(text("Salam"));
  assert.match(bodyOf(to(A).at(-1)), /^Salam, Ad Test!$/);
  assert.deepEqual([(await draftOf())!.step, (await draftOf())!.mediaIds], ["kind", []]);
  // A cancelled draft's own photos are gone from storage and database.
  assert.equal((await db.select().from(botMediaTable)).filter((m) => ownPhotos.includes(m.id)).length, 0);
});

test("7. «Əminəm» pressed again and at the same moment makes ONE request; «Ləğv et» at the same moment gives only one outcome", async () => {
  let summary = await toSummary();
  await send(button(idOf(summary, "Bitdi")));
  let ask = to(A).at(-1);
  const before = (await db.select().from(botRequestsTable)).length;
  const sure = idOf(ask, "Əminəm");
  const same = hook([{ from: A, id: "sure-1", content: button(sure) }]);
  await Promise.all([fake.notify(`${base}/api/bot/webhook`, same), fake.notify(`${base}/api/bot/webhook`, same), send(button(sure)), send(button(sure))]);
  assert.equal((await db.select().from(botRequestsTable)).length, before + 1);
  const made = (await db.select().from(botRequestsTable)).at(-1)!;
  assert.deepEqual([made.status, made.project, made.sender.phone], ["pending", "Layihə X", `+${A}`]);
  assert.equal(to(A).filter((r) => bodyOf(r) === `Müraciət göndərildi. №${made.number}`).length, 1);
  assert.equal((await db.select().from(botMediaTable).where(eq(botMediaTable.requestId, made.id))).length, 2);
  assert.equal((await db.select().from(botDraftsTable)).filter((d) => d.step !== "kind").length, 0);
  // Simultaneous «Əminəm» / «Ləğv et»: exactly one of them is accepted.
  summary = await toSummary();
  await send(button(idOf(summary, "Bitdi")));
  ask = to(A).at(-1);
  const count = (await db.select().from(botRequestsTable)).length;
  const acceptedBefore = to(A).filter((r) => /^Müraciət göndərildi\. №/.test(bodyOf(r))).length, cancelledBefore = to(A).filter((r) => bodyOf(r) === "Müraciət ləğv edildi.").length;
  await Promise.all([send(button(idOf(ask, "Əminəm"))), send(button(idOf(ask, "Ləğv et")))]);
  const created = (await db.select().from(botRequestsTable)).length - count;
  const accepted = to(A).filter((r) => /^Müraciət göndərildi\. №/.test(bodyOf(r))).length - acceptedBefore, cancelled = to(A).filter((r) => bodyOf(r) === "Müraciət ləğv edildi.").length - cancelledBefore;
  assert.ok(created === 1 ? accepted === 1 && cancelled === 0 : accepted === 0 && cancelled === 1, `created ${created}, accepted ${accepted}, cancelled ${cancelled}`);
  await db.delete(botDraftsTable);
});

test("the 20 minutes count from the start: «Bitdi» does not extend them and «Əminəm» after them creates nothing", async () => {
  const summary = await toSummary();
  const started = (await draftOf())!.startedAt;
  const { processBotNotification } = await import("../lib/bot-intake");
  await processBotNotification(hook([{ from: A, id: `late-${++n}`, content: button(idOf(summary, "Bitdi")) }]), botServices, new Date(started.getTime() + 19 * 60_000));
  const ask = to(A).at(-1);
  assert.equal(bodyOf(ask), "Müraciəti göndərməyə əminsiniz?");
  const before = (await db.select().from(botRequestsTable)).length;
  await processBotNotification(hook([{ from: A, id: `late-${++n}`, content: button(idOf(ask, "Əminəm")) }]), botServices, new Date(started.getTime() + BOT_DRAFT_TTL));
  assert.equal(bodyOf(to(A).at(-1)), "Vaxt bitdi. Yeni müraciət yaradın.");
  assert.equal((await db.select().from(botRequestsTable)).length, before);
  await db.delete(botDraftsTable);
});

test("8. Texniki Admin and Departament Müdiri get the request without writing «Salam»: a template to those outside their 24 hours, the full request to the one inside", async () => {
  const summary = await toSummary();
  await send(button(idOf(summary, "Bitdi")));
  const sure = idOf(to(A).at(-1), "Əminəm");
  await send(button(sure));
  const request = (await db.select().from(botRequestsTable)).at(-1)!;
  const rows = await db.select().from(botOutboxTable).where(and(eq(botOutboxTable.requestId, request.id), eq(botOutboxTable.kind, "manager_request")));
  assert.deepEqual(rows.map((r) => r.recipientPhone).sort(), [`+${TA}`, `+${DM}`, `+${DM_OPEN}`].sort());
  // Inside the window: the request itself with its photos and buttons, at once.
  const isRequest = (r: any) => r.interactive?.action?.buttons?.some((b: any) => b.reply.id === managerButtonId(request.id, "approved"));
  assert.equal(to(DM_OPEN).filter(isRequest).length, 1);
  assert.equal(to(DM_NO_APPROVAL).filter(isRequest).length, 0);
  assert.equal(templatesFor(DM_NO_APPROVAL, request.number).length, 0);
  // A number of the same kind without the permission may not decide,
  // even if it has the exact button id from another recipient.
  await send(button(managerButtonId(request.id, "approved")), DM_NO_APPROVAL);
  assert.equal((await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, request.id)))[0]!.status, "pending");
  // Outside it: a template (the only message WhatsApp allows then), once, never the free-form request.
  for (const phone of [TA, DM]) {
    assert.equal(templatesFor(phone, request.number).length, 1, phone);
    assert.equal(to(phone).filter(isRequest).length, 0, phone);
    const template = templatesFor(phone, request.number)[0].template;
    assert.deepEqual(template.components[0].parameters.map((p: any) => p.text), [String(request.number), "Ad Test", "Ş"]);
    const row = rows.find((r) => r.recipientPhone === `+${phone}`)!;
    // Accepted by the provider is not «delivered»: the row says so until a delivery status arrives.
    assert.deepEqual([row.status, row.reason, row.delivery, row.deliveredAt, row.sentAt], ["waiting", "awaiting_reply", "accepted", null, null], phone);
  }
  await dispatchBotOutbox(botServices);
  await dispatchBotOutbox(botServices, { waiting: true });
  assert.equal(templatesFor(TA, request.number).length + templatesFor(DM, request.number).length, 2); // nothing repeated
  const texted = rows.find((r) => r.recipientPhone === `+${DM}`)!;
  await fake.notify(`${base}/api/bot/webhook`, fake.statusEnvelope(texted.providerMessageId!, "delivered"));
  const after = (await db.select().from(botOutboxTable).where(eq(botOutboxTable.id, texted.id)))[0]!;
  assert.deepEqual([after.delivery, after.status], ["delivered", "waiting"]); // delivered template, request still to follow
  // Texniki Admin taps the template's button: no decision, no request of his own, and the request follows at once.
  const own = (await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, `+${TA}`)))[0]!;
  const textsBefore = to(TA).filter((r) => r.type === "text").length;
  await send(button(`bo:${request.id}`), TA);
  assert.equal((await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, request.id)))[0]!.status, "pending");
  assert.equal((await db.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, own.id))).length, 0);
  assert.equal(to(TA).filter((r) => r.type === "text").length, textsBefore); // no answer of his own
  assert.equal(to(TA).filter(isRequest).length, 1);
  const done = (await db.select().from(botOutboxTable).where(and(eq(botOutboxTable.requestId, request.id), eq(botOutboxTable.recipientPhone, `+${TA}`))))[0]!;
  assert.deepEqual([done.status, done.reason, done.delivery], ["sent", null, "accepted"]);
  // The first decision stands.
  await send(button(managerButtonId(request.id, "approved")), TA);
  assert.equal((await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, request.id)))[0]!.status, "approved");
});

test("9. a template Meta does not know yet (not created or not approved): the request waits for the person, the API is not asked again at every message", async () => {
  const summary = await toSummary();
  await send(button(idOf(summary, "Bitdi")));
  const ask = to(A).at(-1);
  fake.failSend = true; fake.failCode = 132001;
  await send(button(idOf(ask, "Əminəm")));
  fake.failSend = false; fake.failCode = null;
  const request = (await db.select().from(botRequestsTable)).at(-1)!;
  // The reply «Müraciət göndərildi» was refused with everything else; the request is saved all the same.
  assert.equal(request.status, "pending");
  const row = (await db.select().from(botOutboxTable).where(and(eq(botOutboxTable.requestId, request.id), eq(botOutboxTable.recipientPhone, `+${DM}`))))[0]!;
  assert.deepEqual([row.status, row.reason, row.templateSentAt], ["waiting", "window_closed", null]);
  assert.match(row.deliveryError ?? "", /^template /);
  const attempts = row.attempts;
  // Anybody's message wakes the waiting rows: this one is not asked again before its time.
  await send(text("Salam"), A);
  const again = (await db.select().from(botOutboxTable).where(eq(botOutboxTable.id, row.id)))[0]!;
  assert.equal(again.attempts, attempts);
  assert.equal(templatesFor(DM, request.number).length, 0);
  // Later the template exists: the next try sends it, once.
  await db.update(botOutboxTable).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(botOutboxTable.id, row.id));
  await dispatchBotOutbox(botServices);
  await dispatchBotOutbox(botServices);
  assert.equal(templatesFor(DM, request.number).length, 1);
  assert.equal((await db.select().from(botOutboxTable).where(eq(botOutboxTable.id, row.id)))[0]!.reason, "awaiting_reply");
  await db.delete(botDraftsTable);
});

test("10. after the dispatch a new message of the sender starts an empty request", async () => {
  await db.delete(botDraftsTable);
  await send(text("Salam"));
  assert.match(bodyOf(to(A).at(-1)), /^Salam, Ad Test!$/);
  const draft = (await draftOf())!;
  assert.deepEqual([draft.step, draft.mediaIds, draft.answers, draft.kind], ["kind", [], {}, null]);
});

test("the preview picture: photos side by side, upright, whole and in proportion", async () => {
  const jpeg = (width: number, height: number, orientation?: number) =>
    sharp({ create: { width, height, channels: 3, background: { r: 200, g: 30, b: 30 } } }).jpeg().withMetadata(orientation ? { orientation } : {}).toBuffer();
  const out = await composePhotoPreview([await jpeg(400, 300), await jpeg(200, 400)]);
  const meta = await sharp(out).metadata();
  // Both are brought to the smaller height (300) without cropping: 400×300 stays, 200×400 becomes 150×300.
  assert.deepEqual([meta.format, meta.height, meta.width], ["jpeg", 300, 400 + 150 + 8]);
  // A phone photo stored sideways (EXIF 6) is turned upright first: 300×200 → 200×300.
  const turned = await sharp(await composePhotoPreview([await jpeg(300, 200, 6), await jpeg(200, 300)])).metadata();
  assert.deepEqual([turned.height, turned.width], [300, 200 + 200 + 8]);
  // Large photos are brought under the limits.
  const big = await sharp(await composePhotoPreview([await jpeg(4000, 3000), await jpeg(4000, 3000)])).metadata();
  assert.ok(big.width! <= 2000 && big.height! <= 1100);
  assert.ok(Math.abs(big.width! - (2 * Math.round(big.height! * 4 / 3) + 8)) <= 2);
  await assert.rejects(composePhotoPreview([]));
});

test("form: the five fields come in the order Haradan, Haraya, material, plate, purpose; plate and places are stored in capitals", async () => {
  const { BOT_QUESTIONS, BOT_FIELD_LABELS, capitalizeWords } = await import("../lib/bot-messages");
  assert.deepEqual(BOT_QUESTIONS.map((q) => BOT_FIELD_LABELS[q]), ["Haradan", "Haraya", "Materialın adı", "Maşın nömrəsi", "İstifadə məqsədi"]);
  assert.equal(capitalizeWords("casino"), "Casino");
  assert.equal(capitalizeWords("merkezi anbar"), "Merkezi Anbar");
  assert.equal(capitalizeWords("işıq  şəhər ıraq"), "İşıq  Şəhər Iraq");
  await toPhotos();
  await send(photo()); await send(photo("photo2"));
  const saved = await form(tokenOf(), { project: "casino", destination: "merkezi anbar", material: "qum", plate: "10bb100", purpose: "dolğu" });
  assert.equal(saved.status, 200);
  const answers = (await draftOf())!.answers;
  assert.deepEqual([answers.project, answers.destination, answers.plate, answers.material], ["Casino", "Merkezi Anbar", "10BB100", "qum"]);
  assert.equal(bodyOf(to(A).at(-1)), "Məlumatlar qəbul edildi.\n\nHərəkət: Giriş\nHaradan: Casino\nHaraya: Merkezi Anbar\nMaterialın adı: qum\nMaşın nömrəsi: 10BB100\nİstifadə məqsədi: dolğu");
});
