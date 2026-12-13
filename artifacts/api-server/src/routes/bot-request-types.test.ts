/**
 * The manager's request message (exactly nine lines, the sender's OWN company) and the two request types
 * «Giriş Deklarasiyası» / «Buraxılış aktı»: electronic forms, ONE photo (the car) and no direction question.
 * A release act (the form of 26.11.2026) goes straight to the managers, like the declaration (its own flow is tested in bot-release-act.test.ts).
 * A stand-in Cloud API plays the provider.
 * +994500000001 Alfa MMC / Ad Soyad; +994500000003 Beta Tikinti ASC / Bəxtiyar Quliyev (both standard senders);
 * +994500000099 Departament Müdiri; +994500000055 Texniki Admin.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "botrequesttypes" });
process.env["NODE_ENV"] = "test";
process.env["PUBLIC_APP_URL"] = "https://example.test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, botNumbersTable, botDraftsTable, botMediaTable, botRequestsTable, usersTable, botFormItemsTable, botFormUnitsTable } = await import("@workspace/db");
const { ensureFormLists } = await import("../lib/form-lists");
const { eq } = await import("drizzle-orm");
const { botServices } = await import("../lib/bot-intake");
const { managerButtonId } = await import("../lib/bot-messages");
const { default: app } = await import("../app");
const fake = new WhatsAppTestServer();
let server: Server, base = "", n = 0, cookie = "";
const files = new Map<string, Buffer>();
const oldStorage = botServices.storage;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const A = "994500000001", B = "994500000003", M = "994500000099", T = "994500000055";
const text = (body: string) => ({ type: "text", text: { body } });
const button = (id: string) => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id } } });
const listPick = (id: string) => ({ type: "interactive", interactive: { type: "list_reply", list_reply: { id } } });
const image = { type: "image", image: { id: "photo1", caption: "" } };
async function send(content: Record<string, unknown>, from = A) {
  const response = await fake.notify(`${base}/api/bot/webhook`, fake.envelope(from, `msg-${++n}`, content));
  assert.equal(response.status, 200, await response.text());
}
const to = (phone: string) => fake.replies.filter((r) => r.to === phone);
const bodyOf = (r: any): string => r.text?.body ?? r.interactive?.body?.text ?? "";
const buttonsOf = (r: any): { id: string; title: string }[] => (r?.interactive?.action?.buttons ?? []).map((b: any) => b.reply);
const rowsOf = (r: any): { id: string; title: string }[] => r?.interactive?.action?.sections?.[0]?.rows ?? [];
const requestMessages = (phone: string, id: number) => to(phone).filter((r) => buttonsOf(r).some((b) => b.id === managerButtonId(id, "approved")));
const photosTo = (phone: string) => to(phone).filter((r) => r.type === "image");
const person = (phone: string, first: string, last: string, company: string, kind: "standard" | "tech_admin" | "department_head" | "storekeeper" | "field_chief") => ({ generalApproval: kind === "department_head" || kind === "tech_admin", phone: `+${phone}`, firstName: first, lastName: last, position: "Vəzifə", company, kind, isActive: true, phoneId: "10001", lastInboundAt: new Date() }); // inside their 24 hours: the full request, not a template
const eqRequest = (id: number) => eq(botMediaTable.requestId, id);
const eqId = (id: number) => eq(botRequestsTable.id, id);
const ANSWERS = { project: "Layihə X", material: "Qum", plate: "99-AA-001", destination: "Sahə 2", purpose: "Dolğu" };

/** The greeting's choice (entry / exit), two photos, the form, «Bitdi» and «Əminəm». */
async function request(from: string, pick: (string | Record<string, unknown>)[], answers: Record<string, string> = ANSWERS) {
  const before = (await db.select().from(botRequestsTable)).length;
  await send(text("Salam"), from);
  for (const step of pick) await send(typeof step === "string" ? button(step) : step, from);
  await send(image, from);
  await send(image, from);
  const link = to(from).map((r) => /\/bot-form\/([\w-]+)/.exec(bodyOf(r))?.[1]).filter(Boolean).at(-1)!;
  const filled = await fetch(`${base}/api/bot/form/${link}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(answers) });
  assert.equal(filled.status, 200);
  await send(button(buttonsOf(to(from).at(-1)).find((b) => b.title === "Bitdi")!.id), from);
  await send(button(buttonsOf(to(from).at(-1)).find((b) => b.title === "Əminəm")!.id), from);
  const all = await db.select().from(botRequestsTable).orderBy(botRequestsTable.id);
  assert.equal(all.length, before + 1);
  return all.at(-1)!;
}
const nine = (number: number, company: string, person: string, direction: string, a = ANSWERS) => [
  `Müraciət nömrəsi N${number}`, `Təşkilatın adı: ${company}`, `Məsul şəxs: ${person}`, `Təyinat növü: ${direction}`,
  `Haradan: ${a.project}`, `Haraya: ${a.destination}`, `Materialın adı: ${a.material}`, `Maşın nömrəsi: ${a.plate}`, `İstifadə məqsədi: ${a.purpose}`,
].join("\n");

before(async () => {
  await fake.start();
  process.env["WHATSAPP_APP_SECRET"] = fake.secret;
  process.env["WHATSAPP_VERIFY_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_ACCESS_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_TEST_API_URL"] = fake.url;
  botServices.storage = { configured: () => true, async put(k, b) { files.set(k, b); }, async get(k) { return files.get(k)!; }, async remove(k) { files.delete(k); } };
  fake.files.set("photo1", png);
  const password = randomBytes(12).toString("hex");
  await db.insert(usersTable).values({ username: "rt_admin", fullName: "Panel Admin", role: "admin", passwordHash: await bcrypt.hash(password, 4) });
  await db.insert(botNumbersTable).values([
    person(A, "Ad", "Soyad", "Alfa MMC", "standard"), person(B, "Bəxtiyar", "Quliyev", "Beta Tikinti ASC", "standard"),
    person(M, "Müdir", "Müdirov", "Müdiriyyət şirkəti", "department_head"), person(T, "Texnik", "Adminov", "Texniki Servis", "tech_admin"),
  ]);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "rt_admin", password }) });
  assert.equal(login.status, 200);
  cookie = login.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
});
beforeEach(async () => { await db.delete(botDraftsTable); });
after(async () => {
  botServices.storage = oldStorage;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close(); await pool.end();
});

test("the greeting offers four choices in one list, the existing two first", async () => {
  await send(text("Salam"), A);
  const greeting = to(A).at(-1);
  assert.equal(bodyOf(greeting), "Salam, Ad Soyad!");
  assert.equal(greeting.interactive.type, "list");
  assert.deepEqual(rowsOf(greeting).map((r) => [r.id, r.title]), [
    ["entry", "Əraziyə giriş"], ["exit", "Ərazidən çıxış"], ["declaration", "Giriş Bəyannaməsi"], ["release_act", "Buraxılış aktı"],
  ]);
  assert.ok(rowsOf(greeting).every((r) => r.title.length <= 24)); // the WhatsApp limit of a row title
  assert.equal(new Set(rowsOf(greeting).map((r) => r.title)).size, 4); // no duplicates
  await db.delete(botDraftsTable);
});

test("nine lines, in order, with each sender's own company; entry and exit; nothing else in the message", async () => {
  const first = await request(A, ["entry"]);
  const secondAnswers = { project: "Anbar 3", material: "Çınqıl", plate: "10-BB-222", destination: "Blok B", purpose: "Təmir\nikinci sətir" };
  const second = await request(B, ["exit"], secondAnswers);
  assert.deepEqual([first.requestType, first.kind, second.requestType, second.kind], ["regular", "entry", "regular", "exit"]);
  for (const who of [M, T]) {
    const one = requestMessages(who, first.id);
    const two = requestMessages(who, second.id);
    assert.equal(one.length, 1, who);
    assert.equal(two.length, 1, who);
    assert.equal(bodyOf(one[0]), nine(first.number, "Alfa MMC", "Ad Soyad", "Əraziyə giriş"), who);
    // The company is the REQUESTER's: not the recipient's («Müdiriyyət şirkəti» / «Texniki Servis»), not the other sender's.
    assert.equal(bodyOf(two[0]), nine(second.number, "Beta Tikinti ASC", "Bəxtiyar Quliyev", "Ərazidən çıxış", { ...secondAnswers, purpose: "Təmir ikinci sətir" }), who);
    assert.equal(bodyOf(two[0]).split("\n").length, 9);
    assert.deepEqual(buttonsOf(two[0]).map((b) => b.title), ["Təsdiqlə", "Ləğv et"]);
    assert.equal(photosTo(who).length >= 4, true); // both requests' two photos each
  }
  assert.ok(!bodyOf(requestMessages(M, first.id)[0]).includes("Beta"));
  assert.ok(!bodyOf(requestMessages(M, first.id)[0]).includes("Müdiriyyət"));
});

const ITEMS = [
  { name: "Qum", quantity: "2,5", unit: "ton", note: "Ehtiyat" },
  { name: "Çınqıl", quantity: "10", unit: "kq", note: "" },
];
const RELEASE = { area: "bakı ofis", organization: "Podratçı Tikinti MMC", contactPhone: "+994 55 111 22 33", responsible: "əli vəliyev", plate: "10aa123", purposes: ["sale", "other"], purposeOther: "Başqa səbəb", items: ITEMS, chief: { name: "Rəis Bir", organization: "", phone: "" }, handover: { name: "Anbar Bir", organization: "", phone: "" } };
const DECLARATION = { area: "obyekt a", responsible: "ad soyad", obligation: true, organization: "Podratçı MMC", contactPhone: "+994 55 111 22 33", driverName: "sürücü ad", driverPhone: "+994 50 222 33 44", plate: "10 aa 123", items: ITEMS };
const linkOf = (from: string) => to(from).map((r) => /\/bot-form\/([\w-]+)/.exec(bodyOf(r))?.[1]).filter(Boolean).at(-1)!;
const postForm = (link: string, body: unknown) => fetch(`${base}/api/bot/form/${link}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Picks the document type, fills the form, then «Bitdi» and «Əminəm». */
async function documentRequest(from: string, pick: string | Record<string, unknown>, body: unknown) {
  const before = (await db.select().from(botRequestsTable)).length;
  await send(text("Salam"), from);
  await send(typeof pick === "string" ? listPick(pick) : pick, from);
  await send(image, from); // the car and the load: the form link follows the second photo
  await send(image, from);
  const filled = await postForm(linkOf(from), body);
  assert.equal(filled.status, 200, await filled.clone().text());
  await send(button(buttonsOf(to(from).at(-1)).find((b) => b.title === "Bitdi")!.id), from);
  await send(button(buttonsOf(to(from).at(-1)).find((b) => b.title === "Əminəm")!.id), from);
  const all = await db.select().from(botRequestsTable).orderBy(botRequestsTable.id);
  assert.equal(all.length, before + 1);
  return all.at(-1)!;
}

test("«Giriş Deklarasiyası»: two photos, then the link once, no direction question; the sender and the managers get the sentence, the PDF and the photos as the rules say", async () => {
  const seen = fake.replies.length;
  await send(text("Salam"), A);
  await send(listPick("declaration"), A);
  assert.equal(bodyOf(to(A).at(-1)), "Maşının və yükün şəklini göndərin.\nQeyd: Minimum 2 şəkil əlavə edin.");
  assert.ok(!fake.replies.slice(seen).some((r) => r.to === A && (bodyOf(r) === "Hərəkət istiqamətini seçin." || /bot-form/.test(bodyOf(r)))));
  await send(image, A);
  assert.ok(!fake.replies.slice(seen).some((r) => r.to === A && /bot-form/.test(bodyOf(r))), "no link after ONE photo");
  await send(image, A);
  assert.match(bodyOf(to(A).at(-1)), /^Məlumatları doldurun: https?:\/\/\S+\/bot-form\/[\w-]+$/);
  let [draft] = await db.select().from(botDraftsTable);
  assert.deepEqual([draft!.step, draft!.requestType, draft!.kind, draft!.mediaIds.length], ["form", "declaration", "entry", 2]);
  // A third photo joins the request silently.
  const messages = to(A).length;
  await send(image, A);
  assert.equal(to(A).length, messages);
  [draft] = await db.select().from(botDraftsTable);
  assert.equal(draft!.mediaIds.length, 3);
  await db.delete(botDraftsTable);

  const sent = await documentRequest(A, "declaration", DECLARATION);
  assert.deepEqual([sent.requestType, sent.kind, sent.status], ["declaration", "entry", "pending"]);
  assert.equal(sent.project, "Obyekt A"); // capitals at every word
  assert.equal(sent.document!.responsible, "Ad Soyad"); // typed on the form, capital at every word
  assert.deepEqual([sent.document!.organization, sent.document!.contactPhone, sent.document!.driverName, sent.document!.driverPhone, sent.document!.plate], ["Podratçı MMC", "+994 55 111 22 33", "Sürücü Ad", "+994 50 222 33 44", "10 AA 123"]); // the form of 28.11.2026 asks all of them
  assert.equal(sent.document!.items[0]!.quantity, 2.5);
  assert.ok(sent.document!.obligationAcceptedAt); // the time of the confirmation is stored
  assert.equal((await db.select().from(botMediaTable).where(eqRequest(sent.id))).length, 2); // both photos, tied to the same request
  const summary = to(A).filter((r) => bodyOf(r).startsWith("Məlumatlar qəbul edildi")).at(-1);
  assert.equal(summary.interactive.header, undefined); // the PDF is a link in the text, never an attached file; nothing else is repeated
  assert.match(bodyOf(summary), /^Məlumatlar qəbul edildi və aidiyyəti şəxslərdən təsdiq gözlənilir\.\n\nPDF sənədi: https?:\/\/\S+\/api\/bot\/pdf\/d-[\w-]+$/);
  assert.deepEqual(buttonsOf(summary).map((b) => b.title), ["Bitdi"]);
  assert.equal(to(A).filter((r) => bodyOf(r) === `Müraciət göndərildi. №${sent.number}\nBəyannamənin nömrəsi: ${sent.documentNumber}`).length, 1);
  for (const who of [M, T]) {
    const message = requestMessages(who, sent.id);
    assert.equal(message.length, 1, who);
    assert.match(bodyOf(message[0]), /^Təşkilatın adı: .+\n\nPDF sənədi: https?:\/\/\S+\/api\/bot\/pdf\/r-\d+-\w+$/, who);
    assert.ok(!/Müraciət nömrəsi|Növ:|Bəyannamənin nömrəsi|Şəkillər/.test(bodyOf(message[0])), "only the organisation and the link");
    assert.ok(!/Qum|Obyekt A|Mobil/.test(bodyOf(message[0])), "no repeated data list");
    assert.deepEqual(buttonsOf(message[0]).map((b) => b.title), ["Təsdiqlə", "Ləğv et"]);
    assert.equal(message[0].interactive.header?.type, "image", who); // the photos as one picture in the SAME message
  }
  await send(button(managerButtonId(sent.id, "approved")), M);
  const [decided] = await db.select().from(botRequestsTable).where(eqId(sent.id));
  assert.deepEqual([decided!.status, decided!.decidedVia], ["approved", "whatsapp"]);
  assert.equal(bodyOf(to(A).at(-1)), `${sent.number} nömrəli müraciətiniz təsdiqləndi.`); // no name of the decider
  assert.ok(to(T).some((r) => bodyOf(r).startsWith(`№${sent.number} müraciət`) && /təsdiqləndi/.test(bodyOf(r))));
});

test("«Buraxılış aktı»: purposes with «Digər», cancelled by the Texniki Admin; listed with its type and the whole form, PDF opens", async () => {
  const sent = await documentRequest(B, text("Buraxılış aktı"), RELEASE);
  assert.deepEqual([sent.requestType, sent.kind, sent.project], ["release_act", "exit", "Bakı Ofis"]);
  assert.deepEqual(sent.document!.purposes, ["sale", "other"]);
  assert.equal(sent.purpose, "Satış məqsədilə çıxarılır; Digər: Başqa səbəb");
  assert.equal(sent.document!.obligationAcceptedAt, null);
  // 25.11.2026: a release act's organisation, responsible person and contact number are the ones typed on the form, not the sender's.
  assert.deepEqual([sent.document!.organization, sent.document!.responsible, sent.document!.contactPhone], ["Podratçı Tikinti MMC", "Əli Vəliyev", "+994 55 111 22 33"]);
  for (const who of [M, T]) assert.match(bodyOf(requestMessages(who, sent.id)[0]!), /^Təşkilatın adı: Podratçı Tikinti MMC\n\nPDF sənədi: /, who);
  await send(button(managerButtonId(sent.id, "cancelled")), T);
  assert.equal(bodyOf(to(B).at(-1)), `${sent.number} nömrəli müraciətiniz ləğv edildi.`);

  const items: any[] = [];
  for (const status of ["pending", "approved", "cancelled"]) {
    const list = await fetch(`${base}/api/bot/requests?status=${status}&pageSize=50`, { headers: { cookie } });
    assert.equal(list.status, 200);
    items.push(...(await list.json() as any).items);
  }
  const byNumber = new Map(items.map((i) => [i.number, [i.requestType, i.kind, i.document === null]]));
  assert.deepEqual([...byNumber.entries()].sort((a, b) => a[0] - b[0]), [
    [1, ["regular", "entry", true]], [2, ["regular", "exit", true]], [3, ["declaration", "entry", false]], [4, ["release_act", "exit", false]],
  ]);
  const filter = await fetch(`${base}/api/bot/requests?status=cancelled&requestType=release_act`, { headers: { cookie } });
  const filtered = (await filter.json() as any).items;
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].document.items.length, 2);

  const pdf = await fetch(`${base}/api/bot/requests/${sent.id}/pdf?inline=1`, { headers: { cookie } });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.match(pdf.headers.get("content-disposition")!, /^inline;/);
  assert.equal((await pdf.arrayBuffer()).byteLength > 3000, true);
  const download = await fetch(`${base}/api/bot/requests/${sent.id}/pdf`, { headers: { cookie } });
  assert.match(download.headers.get("content-disposition")!, /^attachment;/);
  const ordinary = items.find((i) => i.requestType === "regular");
  assert.equal((await fetch(`${base}/api/bot/requests/${ordinary.id}/pdf`, { headers: { cookie } })).status, 404); // not a form
  assert.equal((await fetch(`${base}/api/bot/requests/${sent.id}/pdf`)).status, 401); // never public
});

test("the form refuses wrong input field by field; a second save of the same form sends one summary; «Düzəliş» keeps the saved data", async () => {
  const summaries = () => to(A).filter((r) => bodyOf(r).startsWith("Məlumatlar qəbul edildi")).length;
  const base0 = summaries();
  await send(text("Salam"), A);
  await send(listPick("release_act"), A);
  await send(image, A);
  await send(image, A);
  const link = linkOf(A);
  const bad = await postForm(link, { area: " ", responsible: "", purposes: ["other", "nope"], purposeOther: "", items: [{ name: "", quantity: "0", unit: "", note: "" }, { name: "Qum", quantity: "abc", unit: "kq" }] });
  assert.equal(bad.status, 400);
  const { fields } = await bad.json() as { fields: Record<string, string> };
  assert.deepEqual(Object.keys(fields).sort(), ["area", "items.0.name", "items.0.quantity", "items.0.unit", "items.1.quantity", "purposeOther", "purposes", "plate", "organization", "responsible", "contactPhone", "chief.name", "handover.name"].sort());
  const noOrg = await (await postForm(link, { ...RELEASE, organization: " " })).json() as any;
  assert.deepEqual(Object.keys(noOrg.fields), ["organization"]);
  const badPhone = await (await postForm(link, { ...RELEASE, contactPhone: "abc" })).json() as any;
  assert.deepEqual(Object.keys(badPhone.fields), ["contactPhone"]);
  const noResponsible = await (await postForm(link, { ...RELEASE, responsible: "" })).json() as any;
  assert.deepEqual(Object.keys(noResponsible.fields), ["responsible"]);
  const empty = await postForm(link, { ...RELEASE, items: [] });
  assert.equal(empty.status, 400);
  assert.ok((await empty.json() as any).fields["items"]);
  const noOther = await postForm(link, { ...RELEASE, purposeOther: "" });
  assert.ok((await noOther.json() as any).fields["purposeOther"]);
  const noPurpose = await postForm(link, { ...RELEASE, purposes: [] });
  assert.ok((await noPurpose.json() as any).fields["purposes"]);
  assert.equal(summaries(), base0);
  assert.equal((await db.select().from(botDraftsTable))[0]!.document, null); // nothing half-saved

  const results = await Promise.all([postForm(link, RELEASE), postForm(link, RELEASE)]);
  assert.deepEqual(results.map((r) => r.status), [200, 200]);
  await postForm(link, RELEASE);
  assert.equal(summaries(), base0 + 1);

  // The form opens again with the saved data (Düzəliş), and saving something else sends a new summary.
  const loaded = await (await fetch(`${base}/api/bot/form/${link}`)).json() as any;
  assert.equal(loaded.requestType, "release_act");
  assert.equal(loaded.document.area, "Bakı Ofis");
  assert.deepEqual(loaded.sender.company, "Alfa MMC");
  assert.equal(loaded.sender.phone, "+994500000001");
  await postForm(link, { ...RELEASE, area: "Sahə 5" });
  assert.equal(summaries(), base0 + 2);
  // «Bitdi», then «Ləğv et» under «Müraciəti göndərməyə əminsiniz?»: the draft is dropped, nothing is sent to the approvers.
  const before = (await db.select().from(botRequestsTable)).length;
  await send(button(buttonsOf(to(A).at(-1)).find((b) => b.title === "Bitdi")!.id), A);
  assert.equal(bodyOf(to(A).at(-1)), "Müraciəti göndərməyə əminsiniz?");
  await send(button(buttonsOf(to(A).at(-1)).find((b) => b.title === "Ləğv et")!.id), A);
  assert.equal(bodyOf(to(A).at(-1)), "Müraciət ləğv edildi.");
  assert.equal((await db.select().from(botRequestsTable)).length, before);
  assert.equal((await db.select().from(botDraftsTable)).length, 0);
});

test("a declaration without the confirmed obligation is refused; the time of the first confirmation is kept", async () => {
  await send(text("Salam"), B);
  await send(listPick("declaration"), B);
  await send(image, B);
  await send(image, B);
  const link = linkOf(B);
  const refused = await postForm(link, { ...DECLARATION, obligation: false });
  assert.equal(refused.status, 400);
  assert.ok((await refused.json() as any).fields["obligation"]);
  assert.equal((await db.select().from(botDraftsTable))[0]!.document, null);
  await postForm(link, DECLARATION);
  const first = (await db.select().from(botDraftsTable))[0]!.document!.obligationAcceptedAt;
  await postForm(link, { ...DECLARATION, area: "Başqa Obyekt" });
  assert.equal((await db.select().from(botDraftsTable))[0]!.document!.obligationAcceptedAt, first);
  await db.delete(botDraftsTable);
});

test("a stored draft of the earlier flow (no form data) is not sent by «Əminəm»", async () => {
  await send(text("Salam"), A);
  await send(listPick("release_act"), A);
  await send(image, A);
  await send(image, A);
  const link = linkOf(A);
  await postForm(link, RELEASE);
  await send(button(buttonsOf(to(A).at(-1)).find((b) => b.title === "Bitdi")!.id), A);
  await db.update(botDraftsTable).set({ document: null });
  const before = (await db.select().from(botRequestsTable)).length;
  await send(button(buttonsOf(to(A).at(-1)).find((b) => b.title === "Əminəm")!.id), A);
  assert.equal((await db.select().from(botRequestsTable)).length, before);
  assert.ok(to(A).some((r) => bodyOf(r).startsWith("Müraciət göndərilmədi")));
  await db.delete(botDraftsTable);
});

test("a listed area is stored as the company writes it; a new goods name and unit join the lists once", async () => {
  await ensureFormLists();
  const before = [(await db.select().from(botFormItemsTable)).length, (await db.select().from(botFormUnitsTable)).length];
  const items = [{ name: "Yeni mal adı", quantity: "1", unit: "palet", note: "" }, { name: "sement", quantity: "2", unit: "KQ", note: "" }];
  const sent = await documentRequest(A, "declaration", { ...DECLARATION, area: "royale casino", items });
  assert.equal(sent.project, "ROYALE CASİNO");
  assert.equal(sent.document!.area, "ROYALE CASİNO");
  assert.deepEqual([(await db.select().from(botFormItemsTable)).length, (await db.select().from(botFormUnitsTable)).length], [before[0]! + 1, before[1]! + 1]);
  await send(button(managerButtonId(sent.id, "cancelled")), M); // leave the table tidy for what follows
});
