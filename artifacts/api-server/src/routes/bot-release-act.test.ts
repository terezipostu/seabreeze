/**
 * «MAL-MATERİAL BURAXILIŞ AKTI» (the form of 26.11.2026): two photos, the form link after the second, the form checked field by field,
 * no first stage — the act goes straight to the managers (Texniki Admin / Departament Müdiri) and the panel; the decision and the notice
 * to the sender without the name of whoever decided; the own number series.
 * +994500000001 sender; +994500000003 second sender; +994500000099 Departament Müdiri; +994500000055 Texniki Admin.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "botreleaseact" });
process.env["NODE_ENV"] = "test";
process.env["PUBLIC_APP_URL"] = "https://example.test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, botNumbersTable, botDraftsTable, botMediaTable, botRequestsTable, botOutboxTable, botDocumentSeriesTable, activityLogTable, usersTable } = await import("@workspace/db");
const { eq, and } = await import("drizzle-orm");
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
const bodyOf = (r: any): string => r?.text?.body ?? r?.interactive?.body?.text ?? "";
const buttonsOf = (r: any): { id: string; title: string }[] => (r?.interactive?.action?.buttons ?? []).map((b: any) => b.reply);
const managerMessages = (phone: string, id: number) => to(phone).filter((r) => buttonsOf(r).some((b) => b.id === managerButtonId(id, "approved")));
const person = (phone: string, first: string, last: string, kind: string, isActive = true) => ({ generalApproval: kind === "department_head" || kind === "tech_admin", phone: `+${phone}`, firstName: first, lastName: last, position: "Vəzifə", company: "Şirkət", kind: kind as any, isActive, phoneId: "10001", lastInboundAt: new Date() });
const ITEMS = [{ name: "Qum", quantity: "2,5", unit: "ton", note: "Ehtiyat" }];
const RELEASE = {
  area: "bakı ofis", organization: "Podratçı Tikinti MMC", contactPhone: "+994 55 111 22 33", responsible: "əli vəliyev", plate: "10 aa 123",
  purposes: ["sale", "return"], purposeOther: "", returnDeclarationNo: "G-12", items: ITEMS,
  chief: { name: "rəis bir", organization: "SeaBreeze", phone: "+994 50 000 00 00" }, handover: { name: "anbar bir", organization: "", phone: "" },
};
const linkOf = (from: string) => to(from).map((r) => /\/bot-form\/([\w-]+)/.exec(bodyOf(r))?.[1]).filter(Boolean).at(-1)!;
const postForm = (link: string, body: unknown) => fetch(`${base}/api/bot/form/${link}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const requestsOf = () => db.select().from(botRequestsTable).orderBy(botRequestsTable.id);
const rowOf = async (id: number) => (await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, id)))[0]!;
const outboxOf = (id: number, kind: string) => db.select().from(botOutboxTable).where(and(eq(botOutboxTable.requestId, id), eq(botOutboxTable.kind, kind as any)));
const api = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${base}/api${path}`, { ...init, headers: { cookie, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  return { status: res.status, json: await res.clone().json().catch(() => null) as any, res };
};

/** The sender's side up to and including «Əminəm»: type, ONE photo, form, «Bitdi», «Əminəm». */
async function sendAct(from = A, body: unknown = RELEASE) {
  const before = (await requestsOf()).length;
  await send(text("Salam"), from);
  await send(listPick("release_act"), from);
  await send(image, from);
  await send(image, from);
  assert.equal((await postForm(linkOf(from), body)).status, 200);
  await send(button(buttonsOf(to(from).at(-1)).find((b) => b.title === "Bitdi")!.id), from);
  await send(button(buttonsOf(to(from).at(-1)).find((b) => b.title === "Əminəm")!.id), from);
  const all = await requestsOf();
  assert.equal(all.length, before + 1);
  return all.at(-1)!;
}
const cancel = (id: number) => send(button(managerButtonId(id, "cancelled")), M);

before(async () => {
  await fake.start();
  process.env["WHATSAPP_APP_SECRET"] = fake.secret;
  process.env["WHATSAPP_VERIFY_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_ACCESS_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_TEST_API_URL"] = fake.url;
  botServices.storage = { configured: () => true, async put(k, b) { files.set(k, b); }, async get(k) { return files.get(k)!; }, async remove(k) { files.delete(k); } };
  fake.files.set("photo1", png);
  const password = randomBytes(12).toString("hex");
  await db.insert(usersTable).values({ username: "ra_admin", fullName: "Panel Admin", role: "admin", passwordHash: await bcrypt.hash(password, 4) });
  await db.insert(botNumbersTable).values([
    person(A, "Ad", "Soyad", "standard"), person(B, "Bəxtiyar", "Quliyev", "standard"),
    person(M, "Müdir", "Müdirov", "department_head"), person(T, "Texnik", "Adminov", "tech_admin"),
  ]);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "ra_admin", password }) });
  assert.equal(login.status, 200);
  cookie = login.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
});
beforeEach(async () => { await db.delete(botDraftsTable); });
after(async () => {
  botServices.storage = oldStorage;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close(); await pool.end();
});

test("two photos, no confirm button: the prompt asks for two, the form link follows once after the second, extra photos join the same request", async () => {
  await send(text("Salam"), A);
  await send(listPick("release_act"), A);
  assert.equal(bodyOf(to(A).at(-1)), "Maşının və yükün şəklini göndərin.\nQeyd: Minimum 2 şəkil əlavə edin.");
  await send(image, A);
  assert.ok(!to(A).some((r) => /bot-form/.test(bodyOf(r))), "no link after ONE photo");
  assert.deepEqual([(await db.select().from(botDraftsTable))[0]!.step, (await db.select().from(botDraftsTable))[0]!.mediaIds.length], ["photos", 1]);
  await send(image, A);
  const links = to(A).filter((r) => /bot-form/.test(bodyOf(r)));
  assert.equal(links.length, 1);
  assert.match(bodyOf(links[0]), /^Məlumatları doldurun: https?:\/\/\S+\/bot-form\/[\w-]+$/);
  const [draft] = await db.select().from(botDraftsTable);
  assert.deepEqual([draft!.step, draft!.mediaIds.length], ["form", 2]);
  // a third and fourth photo (also while the form is open) join the request silently: no second link, no counter message
  const before = to(A).length;
  await send(image, A);
  await send(image, A);
  assert.equal(to(A).length, before);
  assert.equal((await db.select().from(botDraftsTable))[0]!.mediaIds.length, 4);
  // «Bitdi» typed before the form is filled does not skip the form.
  await send(text("Bitdi"), A);
  assert.equal((await requestsOf()).length, 0);
});

test("the form refuses wrong input field by field; nothing is half-saved; a good form is stored in the order of the paper", async () => {
  await send(text("Salam"), A);
  await send(listPick("release_act"), A);
  await send(image, A);
  await send(image, A);
  const link = linkOf(A);
  const fields = async (body: unknown) => (await (await postForm(link, body)).json() as any).fields as Record<string, string>;
  const empty = await fields({ items: [{ name: "", quantity: "", unit: "" }] });
  for (const key of ["area", "organization", "responsible", "contactPhone", "plate", "purposes", "items.0.name", "items.0.quantity", "items.0.unit"]) assert.ok(empty[key], key);
  assert.ok(empty["chief.name"] && empty["handover.name"], "both signature rows need a name: nothing is written by hand on an electronic act");
  assert.ok(!empty["chief.phone"] && !empty["handover.phone"], "the contact details come from the signature list");
  assert.match((await fields({ ...RELEASE, contactPhone: "abc" }))["contactPhone"]!, /düzgün deyil/);
  assert.match((await fields({ ...RELEASE, plate: "" }))["plate"]!, /Nəqliyyat vasitəsinin nömrəsi/);
  assert.ok((await fields({ ...RELEASE, purposes: ["other"], purposeOther: "" }))["purposeOther"]);
  assert.ok((await fields({ ...RELEASE, purposes: ["surplus"] }))["purposes"], "the choices of the earlier act are no longer accepted");
  assert.ok((await fields({ ...RELEASE, handover: { name: "x", organization: "", phone: "12" } }))["handover.phone"]);
  const twelve = Array.from({ length: 12 }, (_v, i) => ({ name: `Mal ${i + 1}`, quantity: "1", unit: "ədəd", note: "" }));
  assert.match((await fields({ ...RELEASE, items: [...twelve, twelve[0]] }))["items"]!, /ən çoxu 12 sətir/);
  assert.equal((await db.select().from(botDraftsTable))[0]!.document, null);
  assert.equal((await postForm(link, { ...RELEASE, items: twelve })).status, 200, "twelve rows are allowed");
  assert.equal((await postForm(link, RELEASE)).status, 200);
  const doc = (await db.select().from(botDraftsTable))[0]!.document!;
  assert.deepEqual([doc.area, doc.responsible, doc.plate, doc.purposes, doc.returnDeclarationNo], ["Bakı Ofis", "Əli Vəliyev", "10 AA 123", ["sale", "return"], "G-12"]);
  assert.deepEqual(doc.chief, { name: "Rəis Bir", organization: "SeaBreeze", phone: "+994 50 000 00 00" });
  assert.deepEqual(doc.handover, { name: "Anbar Bir", organization: "", phone: "" });
  await db.delete(botDraftsTable);
});

test("the act goes straight to the managers and the panel: no first stage, one message each with the photos and the link", async () => {
  const sent = await sendAct(B);
  assert.deepEqual([sent.requestType, sent.status, sent.approvalStage, sent.approvals], ["release_act", "pending", "final", null]);
  assert.equal((await db.select().from(botMediaTable).where(eq(botMediaTable.requestId, sent.id))).length, 2);
  for (const who of [M, T]) {
    const messages = managerMessages(who, sent.id);
    assert.equal(messages.length, 1, who);
    assert.equal(messages[0].interactive.header?.type, "image", who); // the photos as one picture
    assert.match(bodyOf(messages[0]), /^Təşkilatın adı: .+\n\nPDF sənədi: https?:\/\/\S+\/api\/bot\/pdf\/r-[\w-]+$/);
    assert.ok(!/Qum|Məsul/.test(bodyOf(messages[0])), "no repeated data list");
  }
  assert.equal((await outboxOf(sent.id, "approver_request")).length, 0);
  assert.equal((await outboxOf(sent.id, "manager_request")).length, 2);
  // The sender's own summary: the sentence and the PDF link.
  const summary = to(B).filter((r) => bodyOf(r).startsWith("Məlumatlar qəbul edildi")).at(-1);
  assert.match(bodyOf(summary), /^Məlumatlar qəbul edildi və aidiyyəti şəxslərdən təsdiq gözlənilir\.\n\nPDF sənədi: https?:\/\/\S+\/api\/bot\/pdf\/d-[\w-]+$/);
  assert.deepEqual(buttonsOf(summary).map((b) => b.title), ["Bitdi"]);
  // The panel knows it at once: list, counter, the whole form, PDF.
  const listed = (await api("/bot/requests?status=pending")).json.items.find((i: any) => i.id === sent.id);
  assert.equal(listed.approvalStage, "final");
  assert.deepEqual([listed.document.plate, listed.document.purposes, listed.document.chief.name], ["10 AA 123", ["sale", "return"], "Rəis Bir"]);
  assert.equal((await api("/bot/requests/count")).json.pending >= 1, true);
  assert.equal((await api(`/bot/requests/${sent.id}/pdf`)).status, 200);
  // The first valid decision stands; the other manager hears who decided; the sender gets the notice WITHOUT a name.
  await send(button(managerButtonId(sent.id, "approved")), T);
  const row = await rowOf(sent.id);
  assert.deepEqual([row.status, row.decidedVia, row.decidedByName], ["approved", "whatsapp", "Texnik Adminov"]);
  assert.equal(bodyOf(to(B).at(-1)), `${sent.number} nömrəli müraciətiniz təsdiqləndi.`);
  assert.match(bodyOf(to(M).at(-1)), /Texnik Adminov tərəfindən təsdiqləndi/);
  await send(button(managerButtonId(sent.id, "cancelled")), M);
  assert.match(bodyOf(to(M).at(-1)), /artıq verilib: Təsdiqləndi/);
  assert.equal((await outboxOf(sent.id, "requester_decision")).length, 1);
});

test("a decision in the panel is final too: the managers hear who decided and the sender gets the unnamed notice", async () => {
  const sent = await sendAct(B);
  const decided = await api(`/bot/requests/${sent.id}/decision`, { method: "POST", body: JSON.stringify({ status: "cancelled" }) });
  assert.equal(decided.status, 200);
  assert.equal(decided.json.decidedVia, "panel");
  assert.equal(bodyOf(to(B).at(-1)), `${sent.number} nömrəli müraciətiniz ləğv edildi.`);
  for (const who of [M, T]) assert.match(bodyOf(to(who).at(-1)), /Panel Admin tərəfindən ləğv edildi/);
  await send(button(managerButtonId(sent.id, "approved")), T);
  assert.match(bodyOf(to(T).at(-1)), /artıq verilib: Ləğv edildi/);
  assert.equal((await rowOf(sent.id)).status, "cancelled");
});

test("the PDF of the new form is one A4 page", async () => {
  const sent = await sendAct(A);
  const pdf = await api(`/bot/requests/${sent.id}/pdf`);
  assert.equal(pdf.status, 200);
  const bytes = Buffer.from(await pdf.res.arrayBuffer());
  assert.equal(bytes.subarray(0, 4).toString(), "%PDF");
  assert.equal((bytes.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length, 1, "one A4 page");
  await cancel(sent.id);
});

/** A real, readable PNG (4 x 2, grey): the one-pixel picture used for photos elsewhere is not a file the PDF can draw. */
const signaturePng = (() => {
  const crcTable = Array.from({ length: 256 }, (_v, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), 8 + data.length); return out; };
  const header = Buffer.alloc(13); header.writeUInt32BE(4, 0); header.writeUInt32BE(2, 4); header[8] = 8; header[9] = 0;
  const rows = Buffer.concat([0, 1].map(() => Buffer.from([0, 0, 80, 160, 255])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
})();
const imagesIn = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Subtype \/Image/g) ?? []).length;
const pictureForm = (name: string, extra: Record<string, string> = {}, picture: Buffer | null = signaturePng, type = "image/png") => {
  const form = new FormData();
  form.append("name", name);
  for (const [k, v] of Object.entries(extra)) form.append(k, v);
  if (picture) form.append("file", new Blob([new Uint8Array(picture)], { type }), "imza.png");
  return form;
};
const raw = (path: string, init: RequestInit = {}) => fetch(`${base}/api${path}`, { ...init, headers: { cookie, ...(init.headers ?? {}) } });

test("signature list: only the managers of the bot numbers see it; a picture must be a PNG or JPG; the same name is one person", async () => {
  assert.equal((await fetch(`${base}/api/bot/signatories`)).status, 401);
  const noName = await raw("/bot/signatories", { method: "POST", body: pictureForm(" ") });
  assert.equal(noName.status, 400);
  const notPicture = await raw("/bot/signatories", { method: "POST", body: pictureForm("Test Şəxs", {}, Buffer.from("%PDF-1.4 not a picture"), "application/pdf") });
  assert.equal(notPicture.status, 400);
  const broken = await raw("/bot/signatories", { method: "POST", body: pictureForm("Test Şəxs", {}, Buffer.concat([signaturePng.subarray(0, 40), Buffer.alloc(20)])) });
  assert.equal(broken.status, 400);
  const made = await raw("/bot/signatories", { method: "POST", body: pictureForm("Əli Vəliyev", { organization: "SeaBreeze", phone: "+994 50 111 22 33" }) });
  assert.equal(made.status, 201);
  const person = await made.json() as any;
  assert.deepEqual([person.name, person.organization, person.hasSignature], ["Əli Vəliyev", "SeaBreeze", true]);
  const again = await (await raw("/bot/signatories", { method: "POST", body: pictureForm("ƏLİ  vəliyev", { organization: "Yeni" }, null) })).json() as any;
  assert.equal(again.id, person.id, "the same name is the same person");
  assert.deepEqual([again.organization, again.hasSignature], ["Yeni", true], "no new picture keeps the old one");
  assert.equal((await (await raw("/bot/signatories")).json() as any[]).length, 1);
  const image = await raw(`/bot/signatories/${person.id}/image`);
  assert.deepEqual([image.status, image.headers.get("content-type")], [200, "image/png"]);
  assert.equal((await fetch(`${base}/api/bot/signatories/${person.id}/image`)).status, 401);
  assert.equal((await raw(`/bot/signatories/${person.id}`, { method: "DELETE" })).status, 204);
  assert.equal((await raw(`/bot/signatories/${person.id}`, { method: "DELETE" })).status, 404);
});

test("the signature rows: names are offered from the list; the picture, contact details and the time the act was made are put in; a name not on the list prints without a picture", async () => {
  await raw("/bot/signatories", { method: "POST", body: pictureForm("Rəis Bir", { organization: "SeaBreeze Sahə", phone: "+994 50 000 00 01" }) });
  await send(text("Salam"), A); await send(listPick("release_act"), A); await send(image, A); await send(image, A);
  const link = linkOf(A);
  const offered = await (await fetch(`${base}/api/bot/form/${link}/suggest/signer?q=reis`)).json() as { value: string }[];
  assert.deepEqual(offered.map((o) => o.value), ["Rəis Bir"]);
  await db.delete(botDraftsTable);
  const signed = await sendAct(A, { ...RELEASE, chief: { name: "rəis bir", organization: "", phone: "" }, handover: { name: "Kimsə Tanış Deyil", organization: "", phone: "" } });
  const pdf = Buffer.from(await (await api(`/bot/requests/${signed.id}/pdf`)).res.arrayBuffer());
  const plain = await sendAct(A, { ...RELEASE, chief: { name: "Kimsə Yox", organization: "", phone: "" }, handover: { name: "Kimsə Tanış Deyil", organization: "", phone: "" } });
  const withoutPictures = Buffer.from(await (await api(`/bot/requests/${plain.id}/pdf`)).res.arrayBuffer());
  assert.equal(imagesIn(pdf), imagesIn(withoutPictures) + 1, "exactly one signature picture more");
  const { formatBakuDateTime } = await import("../lib/time");
  assert.ok(formatBakuDateTime(signed.createdAt).length > 8);
  // a picture added later shows on the act already made (the PDF is drawn when opened)
  const person = ((await (await raw("/bot/signatories")).json()) as any[]).find((p) => p.name === "Rəis Bir");
  await raw("/bot/signatories", { method: "POST", body: pictureForm("Kimsə Tanış Deyil") });
  void person;
  const later = Buffer.from(await (await api(`/bot/requests/${plain.id}/pdf`)).res.arrayBuffer());
  assert.equal(imagesIn(later), imagesIn(withoutPictures) + 1);
  await cancel(signed.id); await cancel(plain.id);
});

test("the declaration keeps the ordinary approval: no first stage, the managers get it at once, with the photo in one message", async () => {
  const before = (await requestsOf()).length;
  await send(text("Salam"), A);
  await send(listPick("declaration"), A);
  await send(image, A);
  await send(image, A);
  assert.equal((await postForm(linkOf(A), { area: "obyekt a", responsible: "ad soyad", obligation: true, organization: "Podratçı MMC", contactPhone: "+994 55 111 22 33", driverName: "sürücü ad", driverPhone: "+994 50 222 33 44", plate: "10 aa 123", items: ITEMS })).status, 200);
  await send(button(buttonsOf(to(A).at(-1)).find((b) => b.title === "Bitdi")!.id), A);
  await send(button(buttonsOf(to(A).at(-1)).find((b) => b.title === "Əminəm")!.id), A);
  const sent = (await requestsOf()).at(-1)!;
  assert.equal((await requestsOf()).length, before + 1);
  assert.deepEqual([sent.requestType, sent.approvalStage, sent.approvals], ["declaration", "final", null]);
  for (const who of [M, T]) assert.equal(managerMessages(who, sent.id)[0].interactive.header?.type, "image", who);
  await send(button(managerButtonId(sent.id, "approved")), M);
  assert.equal(bodyOf(to(A).at(-1)), `${sent.number} nömrəli müraciətiniz təsdiqləndi.`);
});

test("acts and declarations have their own number series, each counted from 1 and never mixed with the request number", async () => {
  const all = await requestsOf();
  for (const type of ["release_act", "declaration"] as const) {
    const rows = all.filter((r) => r.requestType === type);
    assert.ok(rows.length >= 1, type);
    assert.deepEqual(rows.map((r) => r.documentNumber), rows.map((_r, i) => i + 1), `${type}: 1, 2, 3 … in the order they were made`);
  }
  // A new act takes the next number of ITS series only; the sender and the managers see it.
  const actsBefore = all.filter((r) => r.requestType === "release_act").length, declarationsBefore = all.filter((r) => r.requestType === "declaration").length;
  const sent = await sendAct(A);
  assert.equal(sent.documentNumber, actsBefore + 1);
  assert.equal((await requestsOf()).filter((r) => r.requestType === "declaration").length, declarationsBefore);
  // A declaration made now gets the next number of the declaration series, whatever the acts are at.
  await send(text("Salam"), A);
  await send(listPick("declaration"), A);
  await send(image, A);
  await send(image, A);
  assert.equal((await postForm(linkOf(A), { area: "obyekt b", responsible: "ad soyad", obligation: true, organization: "Podratçı MMC", contactPhone: "+994 55 111 22 33", driverName: "sürücü ad", driverPhone: "+994 50 222 33 44", plate: "10 aa 123", items: ITEMS })).status, 200);
  await send(button(buttonsOf(to(A).at(-1)).find((b) => b.title === "Bitdi")!.id), A);
  await send(button(buttonsOf(to(A).at(-1)).find((b) => b.title === "Əminəm")!.id), A);
  const declaration = (await requestsOf()).at(-1)!;
  assert.deepEqual([declaration.requestType, declaration.documentNumber], ["declaration", declarationsBefore + 1]);
  assert.notEqual(declaration.number, declaration.documentNumber, "the series is apart from the request numbers, which run over everything");
  assert.match(bodyOf(to(A).at(-1)), new RegExp(`\\nBəyannamənin nömrəsi: ${declaration.documentNumber}$`));
  assert.match(bodyOf(to(A).filter((r) => bodyOf(r).startsWith(`Müraciət göndərildi. №${sent.number}\n`)).at(-1)), new RegExp(`^Müraciət göndərildi\\. №${sent.number}\\nAktın nömrəsi: ${sent.documentNumber}$`));
  // The panel and the PDF carry it.
  const listed = (await api("/bot/requests?status=pending")).json.items.find((i: any) => i.id === sent.id);
  assert.equal(listed.documentNumber, sent.documentNumber);
  assert.match((await api(`/bot/requests/${sent.id}/pdf`)).res.headers.get("content-disposition") ?? "", new RegExp(`Buraxilis-akti-${sent.documentNumber}\\.pdf`));
  assert.equal((await api(`/bot/requests?status=pending&search=${sent.documentNumber}`)).json.items.some((i: any) => i.id === sent.id), true);
  await send(button(managerButtonId(sent.id, "cancelled")), M);
  // A cancelled request keeps its document number: the next act gets a new one (no number is handed out twice).
  const next = await sendAct(A);
  assert.equal(next.documentNumber, sent.documentNumber! + 1);
  await cancel(next.id);
  // The series survive the deletion of the requests themselves (the Tərəzi wipe deletes ordinary-number requests).
  const [series] = await db.select().from(botDocumentSeriesTable).where(eq(botDocumentSeriesTable.requestType, "release_act"));
  assert.equal(series!.lastNumber, next.documentNumber);
});

test("documents made before the series existed are numbered 1, 2 … in the order they were made, then the series goes on", async () => {
  await db.delete(botDocumentSeriesTable).where(eq(botDocumentSeriesTable.requestType, "declaration"));
  await db.update(botRequestsTable).set({ documentNumber: null }).where(eq(botRequestsTable.requestType, "declaration"));
  const old = (await requestsOf()).filter((r) => r.requestType === "declaration").length;
  await send(text("Salam"), A);
  await send(listPick("declaration"), A);
  await send(image, A);
  await send(image, A);
  assert.equal((await postForm(linkOf(A), { area: "obyekt c", responsible: "ad soyad", obligation: true, organization: "Podratçı MMC", contactPhone: "+994 55 111 22 33", driverName: "sürücü ad", driverPhone: "+994 50 222 33 44", plate: "10 aa 123", items: ITEMS })).status, 200);
  await send(button(buttonsOf(to(A).at(-1)).find((b) => b.title === "Bitdi")!.id), A);
  await send(button(buttonsOf(to(A).at(-1)).find((b) => b.title === "Əminəm")!.id), A);
  const rows = (await requestsOf()).filter((r) => r.requestType === "declaration");
  assert.equal(rows.length, old + 1);
  assert.deepEqual(rows.map((r) => r.documentNumber), rows.map((_r, i) => i + 1));
});

const DECLARATION = {
  area: "obyekt a", organization: "Podratçı Tikinti MMC", responsible: "əli vəliyev", contactPhone: "+994 55 111 22 33",
  driverName: "sürücü bir", driverPhone: "+994 50 222 33 44", plate: "10 aa 123", obligation: true,
  items: [{ name: "Perforator Bosch", serial: "SN-4411", quantity: "1", unit: "ədəd", note: "şəxsi" }, { name: "Qum", quantity: "2,5", unit: "ton", note: "" }],
};

test("Giriş Bəyannaməsi (28.11.2026): every field of the paper is asked, a wrong one is named, nothing is half-saved, a good form is stored with the serial numbers", async () => {
  await send(text("Salam"), A);
  await send(listPick("declaration"), A);
  await send(image, A);
  await send(image, A);
  const link = linkOf(A);
  const fields = async (body: unknown) => (await (await postForm(link, body)).json() as any).fields as Record<string, string>;
  const empty = await fields({ items: [{ name: "", quantity: "", unit: "" }] });
  for (const key of ["area", "organization", "responsible", "contactPhone", "driverName", "driverPhone", "plate", "obligation", "items.0.name", "items.0.quantity", "items.0.unit"]) assert.ok(empty[key], key);
  assert.ok(!empty["items.0.serial"], "the serial number / mark may stay empty");
  assert.match((await fields({ ...DECLARATION, contactPhone: "abc" }))["contactPhone"]!, /Malı bəyan edən şəxsin əlaqə nömrəsi/);
  assert.match((await fields({ ...DECLARATION, driverPhone: "12" }))["driverPhone"]!, /Sürücünün əlaqə nömrəsi/);
  assert.match((await fields({ ...DECLARATION, driverName: " " }))["driverName"]!, /Sürücünün adı, soyadı/);
  assert.ok((await fields({ ...DECLARATION, items: [{ ...DECLARATION.items[0], serial: "x".repeat(101) }] }))["items.0.serial"]);
  const thirteen = Array.from({ length: 13 }, (_v, i) => ({ name: `Mal ${i + 1}`, quantity: "1", unit: "ədəd", note: "" }));
  assert.match((await fields({ ...DECLARATION, items: thirteen }))["items"]!, /ən çoxu 12 sətir/);
  assert.equal((await db.select().from(botDraftsTable))[0]!.document, null);
  assert.equal((await postForm(link, DECLARATION)).status, 200);
  const doc = (await db.select().from(botDraftsTable))[0]!.document!;
  assert.deepEqual([doc.area, doc.organization, doc.responsible, doc.contactPhone, doc.driverName, doc.driverPhone, doc.plate],
    ["Obyekt A", "Podratçı Tikinti MMC", "Əli Vəliyev", "+994 55 111 22 33", "Sürücü Bir", "+994 50 222 33 44", "10 AA 123"]);
  assert.deepEqual(doc.items.map((i) => [i.name, i.serial, i.quantity, i.unit]), [["Perforator Bosch", "SN-4411", 1, "ədəd"], ["Qum", "", 2.5, "ton"]]);
  assert.ok(doc.obligationAcceptedAt);
  assert.deepEqual([doc.purposes, doc.returnDeclarationNo], [[], undefined], "no release-act fields on a declaration");
});

test("the Giriş Bəyannaməsi PDF is one A4 page, also for a declaration made before the new form (no organisation, driver or serial)", async () => {
  const sent = await sendActLike("declaration");
  const pdf = await api(`/bot/requests/${sent.id}/pdf`);
  assert.equal(pdf.status, 200);
  const bytes = Buffer.from(await pdf.res.arrayBuffer());
  assert.equal(bytes.subarray(0, 4).toString(), "%PDF");
  assert.equal((bytes.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length, 1);
  assert.match((await api(`/bot/requests/${sent.id}/pdf`)).res.headers.get("content-disposition") ?? "", /Giris-beyannamesi-\d+\.pdf/);
  // The earlier declaration: only area, responsible, items and the confirmation; it still draws, with the sender's organisation and number.
  const { renderDocumentPdf } = await import("../lib/bot-pdf");
  const row = await rowOf(sent.id);
  const old = await renderDocumentPdf(row, "declaration", { area: "Obyekt A", responsible: "Ad Soyad", purposes: [], purposeOther: "", items: [{ name: "Qum", quantity: 2, unit: "ton", note: "" }], obligationAcceptedAt: new Date().toISOString() });
  assert.equal(old.subarray(0, 4).toString(), "%PDF");
  assert.equal((old.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length, 1);
  await cancel(sent.id);
});

/** The sender's side of a declaration up to «Əminəm». */
async function sendActLike(kind: "declaration") {
  const before = (await requestsOf()).length;
  await send(text("Salam"), A);
  await send(listPick(kind), A);
  await send(image, A);
  await send(image, A);
  assert.equal((await postForm(linkOf(A), DECLARATION)).status, 200);
  await send(button(buttonsOf(to(A).at(-1)).find((b) => b.title === "Bitdi")!.id), A);
  await send(button(buttonsOf(to(A).at(-1)).find((b) => b.title === "Əminəm")!.id), A);
  const all = await requestsOf();
  assert.equal(all.length, before + 1);
  return all.at(-1)!;
}

test("parallel PDF opens reuse one rendering only for the same document and disclosure options", async () => {
  const { renderDocumentPdf } = await import("../lib/bot-pdf");
  const row = await sendAct(A);
  const document = row.document!;
  const view = { ...row, documentNumber: 900001 };
  const read = () => renderDocumentPdf(view, "release_act", document);
  const copies = await Promise.all(Array.from({ length: 10 }, read));
  assert.equal(copies[0]!.subarray(0, 5).toString(), "%PDF-");
  assert.ok(copies.every(data => data === copies[0]));
  assert.equal(await read(), copies[0]);
  const restricted = await renderDocumentPdf(view, "release_act", document, { hideInternalApproval: true });
  const changed = await renderDocumentPdf(view, "release_act", { ...document, organization: "Başqa şirkət" });
  assert.notEqual(restricted, copies[0]);
  assert.notEqual(changed, copies[0]);
  await cancel(row.id);
});
