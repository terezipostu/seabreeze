/**
 * Mərkəzi Anbar (27.11.2026 rules): the eight people of the department make «Buraxılış aktı» and «Rəhbərliyin buraxılış aktı» only, the area is fixed;
 * Bəhmən decides the first act finally, the second one first Bəhmən then the internal approver (final), and the official stamp goes on the approved PDF. Every scenario of the order is played person by person.
 * Bəhmən Əliyev is the chief; Zaur Məmmədov stands for the seven subordinates; Mirzəyev Tural is the internal approver of the leadership act.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "botcentral" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, warehouseCargoTable, botNumbersTable, botDraftsTable, botRequestsTable, botOutboxTable, usersTable, activityLogTable } = await import("@workspace/db");
const { eq, and } = await import("drizzle-orm");
const { botServices } = await import("../lib/bot-intake");
const { dispatchBotOutbox } = await import("../lib/bot-outbox");
const { ensureCentralStaff } = await import("../lib/central");
const { managerButtonId, approverButtonId, centralApprovedText, centralCancelledText, APPROVER_NOT_YOURS } = await import("../lib/bot-messages");
const { default: app } = await import("../app");
const fake = new WhatsAppTestServer();
let server: Server, base = "", n = 0;
const files = new Map<string, Buffer>();
const oldStorage = botServices.storage;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const BEHMEN = "994500000101", ZAUR = "994500000102", ANBAR = "994500000103", MIRZEYEV = "994500000104", OTHER = "994500000105", M = "994500000099", T = "994500000055";
const text = (body: string) => ({ type: "text", text: { body } });
const button = (id: string) => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id } } });
const listPick = (id: string) => ({ type: "interactive", interactive: { type: "list_reply", list_reply: { id } } });
const image = { type: "image", image: { id: "photo1", caption: "" } };
async function send(content: Record<string, unknown>, from: string) {
  const response = await fake.notify(`${base}/api/bot/webhook`, fake.envelope(from, `msg-${++n}`, content));
  assert.equal(response.status, 200, await response.text());
  await dispatchBotOutbox(botServices);
}
const to = (phone: string) => fake.replies.filter((r) => r.to === phone);
const bodyOf = (r: any): string => r?.text?.body ?? r?.interactive?.body?.text ?? "";
const buttonsOf = (r: any): { id: string; title: string }[] => (r?.interactive?.action?.buttons ?? []).map((b: any) => b.reply);
const asked = (phone: string, id: number) => to(phone).filter((r) => buttonsOf(r).some((b) => b.id === approverButtonId(id, "approved")));
const finalAsked = (phone: string, id: number) => to(phone).filter((r) => buttonsOf(r).some((b) => b.id === managerButtonId(id, "approved")));
const person = (phone: string, first: string, last: string, kind: string) => ({ generalApproval: kind === "department_head" || kind === "tech_admin", finalApproval: phone === MIRZEYEV, phone: `+${phone}`, firstName: first, lastName: last, position: "Vəzifə", company: "SeaBreeze", kind: kind as any, isActive: true, phoneId: "10001", lastInboundAt: new Date() });
const linkOf = (from: string) => to(from).map((r) => /\/bot-form\/([\w-]+)/.exec(bodyOf(r))?.[1]).filter(Boolean).at(-1)!;
const postForm = (link: string, body: unknown) => fetch(`${base}/api/bot/form/${link}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const FORM = {
  destination: "Sahə 2",
  area: "Başqa yer", organization: "SeaBreeze", contactPhone: "+994 55 111 22 33", responsible: "Əli Vəliyev", plate: "10 AA 123",
  purposes: ["sale"], purposeOther: "", returnDeclarationNo: "", items: [{ name: "Qum", quantity: "2,5", unit: "ton", note: "" }],
  chief: { name: "Kimsə Başqa", organization: "SeaBreeze", phone: "+994 50 000 00 00" }, handover: { name: "Kimsə Başqa", organization: "", phone: "" },
};
const dispatchOf = (id: number) => db.select().from(warehouseCargoTable).where(eq(warehouseCargoTable.dispatchRequestId, id));
const rowOf = async (id: number) => (await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, id)))[0]!;
const all = () => db.select().from(botRequestsTable).orderBy(botRequestsTable.id);

/** One sender's conversation up to the form; returns the form's HTTP status and body. */
async function fillForm(from: string, kind: "release_act" | "leadership_act", body: Record<string, unknown>) {
  await send(text("Salam"), from);
  await send(listPick(kind), from);
  await send(image, from);
  await send(image, from);
  return postForm(linkOf(from), { ...FORM, ...body });
}
async function sendAct(from: string, kind: "release_act" | "leadership_act", body: Record<string, unknown> = {}) {
  const before = (await all()).length;
  const filled = await fillForm(from, kind, body);
  assert.equal(filled.status, 200, await filled.clone().text());
  await send(button(buttonsOf(to(from).at(-1)).find((b) => b.title === "Bitdi")!.id), from);
  await send(button(buttonsOf(to(from).at(-1)).find((b) => b.title === "Əminəm")!.id), from);
  const rows = await all();
  assert.equal(rows.length, before + 1);
  return rows.at(-1)!;
}
const press = (id: number, decision: "approved" | "cancelled", from: string) => send(button(approverButtonId(id, decision)), from);
const decideFinal = (id: number, decision: "approved" | "cancelled", from: string) => send(button(managerButtonId(id, decision)), from);

let adminCookie = "";
const login = async (username: string, password: string) => {
  const res = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
  assert.equal(res.status, 200);
  return res.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
};
const call = async (cookie: string, path: string, init: RequestInit = {}) => {
  const res = await fetch(`${base}/api${path}`, { ...init, headers: { cookie, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  return { status: res.status, text: await res.clone().text(), json: await res.clone().json().catch(() => null) as any, res };
};

before(async () => {
  await fake.start();
  process.env["WHATSAPP_APP_SECRET"] = fake.secret;
  process.env["WHATSAPP_VERIFY_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_ACCESS_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_TEST_API_URL"] = fake.url;
  process.env["PUBLIC_APP_URL"] = "https://example.test";
  botServices.storage = { configured: () => true, async put(k, b) { files.set(k, b); }, async get(k) { return files.get(k)!; }, async remove(k) { files.delete(k); } };
  fake.files.set("photo1", png);
  const password = randomBytes(12).toString("hex");
  await db.insert(usersTable).values([
    { username: "ce_admin", fullName: "Panel Admin", role: "admin", passwordHash: await bcrypt.hash(password, 4) },
    ...(["chief_storekeeper", "material_coordinator", "warehouse_inspector", "work_executor", "storekeeper_assistant"] as const).map((role) => ({
      username: `ce_${role}`, fullName: `Test ${role}`, role, passwordHash: bcrypt.hashSync(password, 4),
    })),
  ]);
  await db.insert(botNumbersTable).values([
    person(BEHMEN, "Bəhmən", "Əliyev", "request"), person(ZAUR, "Zaur", "Məmmədov", "request"),
    person(ANBAR, "Anbar", "Bir", "request"), person(MIRZEYEV, "Tural", "Mirzəyev", "request"), person(OTHER, "Kənar", "Adam", "request"),
    person(M, "Müdir", "Müdirov", "department_head"), person(T, "Texnik", "Adminov", "tech_admin"),
  ]);
  await ensureCentralStaff();
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  adminCookie = await login("ce_admin", password);
  whCookie = await login("ce_chief_storekeeper", password);
  (globalThis as any).__cePassword = password;
});
beforeEach(async () => { await db.delete(botDraftsTable); });
after(async () => {
  botServices.storage = oldStorage;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close(); await pool.end();
});

test("the staff are linked once: the chief and the people found by name; a second run changes nothing", async () => {
  const { centralStaffTable } = await import("@workspace/db");
  const rows = await db.select().from(centralStaffTable);
  assert.deepEqual(rows.map((r) => r.isChief).sort(), [false, true]); // this fixture holds Bəhmən and Zaur only
  assert.equal((await ensureCentralStaff()).linked, 0);
});

test("the menu: the department's people see the two acts only, nobody else sees the leadership act", async () => {
  await send(text("Salam"), ZAUR);
  assert.deepEqual((to(ZAUR).at(-1) as any).interactive.action.sections[0].rows.map((r: any) => r.id), ["release_act", "leadership_act"]);
  // Entry / declaration are refused: the menu is shown again and no draft moves on.
  for (const choice of ["entry", "exit", "declaration"]) {
    await send(listPick(choice), ZAUR);
    assert.deepEqual((to(ZAUR).at(-1) as any).interactive.action.sections[0].rows.map((r: any) => r.id), ["release_act", "leadership_act"], choice);
    assert.equal((await db.select().from(botDraftsTable).where(eq(botDraftsTable.step, "kind"))).length >= 1, true);
  }
  await send(text("Salam"), OTHER);
  const rows = (to(OTHER).at(-1) as any).interactive.action.sections[0].rows.map((r: any) => r.id);
  assert.ok(!rows.includes("leadership_act"));
  await send(listPick("leadership_act"), OTHER);
  assert.ok(!(await db.select().from(botDraftsTable).where(eq(botDraftsTable.step, "photos"))).length, "no draft of a leadership act for an outsider");
});

const imagesIn = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Subtype\s*\/Image/g) ?? []).length;
let whCookie = "";
const pdfOf = async (id: number, cookie = whCookie) => {
  const res = await call(cookie, `/bot/requests/${id}/pdf`);
  assert.equal(res.status, 200);
  return Buffer.from(await res.res.arrayBuffer());
};
const stampLog = (id: number) => db.select().from(activityLogTable).where(and(eq(activityLogTable.entityId, id), eq(activityLogTable.action, "bot.request.stamped")));

test("Bəhmən creates nothing: no menu, no draft, the form is refused on the server too; he only has the approver buttons", async () => {
  await send(text("Salam"), BEHMEN);
  assert.match(bodyOf(to(BEHMEN).at(-1)), /Siz müraciət yarada bilməzsiniz/);
  assert.ok(!(to(BEHMEN).at(-1) as any).interactive, "no menu or buttons");
  for (const choice of ["release_act", "leadership_act", "entry"]) {
    await send(listPick(choice), BEHMEN);
    assert.match(bodyOf(to(BEHMEN).at(-1)), /Siz müraciət yarada bilməzsiniz/, choice);
  }
  assert.equal((await db.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, (await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, `+${BEHMEN}`)))[0]!.id))).length, 0);
  // A draft that already exists cannot be turned into a request by him either.
  const [row] = await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, `+${BEHMEN}`));
  const startedAt = new Date();
  await db.insert(botDraftsTable).values({ numberId: row!.id, step: "form", startedAt, requestType: "release_act", kind: "exit", mediaIds: [1, 2] });
  const { botFormToken } = await import("../lib/bot-form-token");
  const res = await postForm(botFormToken(row!.id, startedAt), FORM);
  assert.equal(res.status, 403);
  await db.delete(botDraftsTable);
  assert.equal((await all()).filter((r) => r.createdByNumberId === row!.id).length, 0);
});

test("one of the seven, Buraxılış aktı: area, chief and handover fixed; only Bəhmən is asked and his decision is final and stamped", async () => {
  const sent = await sendAct(ZAUR, "release_act");
  assert.deepEqual([sent.document!.area, sent.document!.chief!.name, sent.document!.handover!.name], ["Mərkəzi Anbar", "Bəhmən Əliyev", "Zaur Məmmədov"]);
  assert.deepEqual(sent.approvals!.map((a) => [a.role, a.name, a.status, !!a.final]), [["requester", "Zaur Məmmədov", "approved", false], ["central", "Bəhmən Əliyev", "pending", true]]);
  assert.deepEqual([sent.status, sent.approvalStage], ["pending", "preliminary"]);
  assert.equal(asked(BEHMEN, sent.id).length, 1);
  assert.equal(asked(ZAUR, sent.id).length, 0, "no repeated approval for the creator");
  // The panel of Mərkəzi Anbar sees it at once, under the same number, with the right label; Tərəzi's list does not.
  const waiting = await call(whCookie, "/warehouse/requests?status=pending");
  const item = waiting.json.items.find((i: any) => i.id === sent.id);
  assert.deepEqual([item.number, item.waitingFor, item.status], [sent.number, "chief", "pending"]);
  assert.equal((await call(adminCookie, "/bot/requests?status=pending")).json.items.some((i: any) => i.id === sent.id), false);
  assert.equal((await call(whCookie, "/warehouse/requests/count")).json.pending >= 1, true);
  // Waiting document: openable, never stamped.
  const before = await pdfOf(sent.id);
  const unstamped = imagesIn(before);
  // Somebody else cannot decide it.
  await press(sent.id, "approved", OTHER);
  assert.equal(bodyOf(to(OTHER).at(-1)), APPROVER_NOT_YOURS);
  assert.deepEqual(await dispatchOf(sent.id), []);
  const beforePress = to(BEHMEN).length;
  await press(sent.id, "approved", BEHMEN);
  const afterPress = fake.replies.length;
  await press(sent.id, "approved", BEHMEN);
  assert.equal(to(BEHMEN).length, beforePress);
  assert.equal(fake.replies.length, afterPress);
  const done = await rowOf(sent.id);
  const dispatch = await dispatchOf(sent.id);
  assert.equal(dispatch.length, 1);
  assert.equal(dispatch[0]?.direction, "outgoing");
  assert.deepEqual(dispatch[0]?.createdAt, done.decidedAt);
  const overview = (await call(whCookie, "/cargo/overview?direction=outgoing")).json;
  const dispatchItem = overview.items.find((c: any) => c.id === dispatch[0]?.id);
  assert.equal(dispatchItem.dispatch.status, "waiting");
  assert.equal(dispatchItem.dispatch.requestNumber, sent.number);
  assert.deepEqual(dispatchItem.dispatch.products, ["Qum"]);
  assert.deepEqual([done.status, done.approvalStage, done.decidedByName, done.decidedVia], ["approved", "final", "Bəhmən Əliyev", "whatsapp"]);
  for (const who of [M, T]) assert.equal(finalAsked(who, sent.id).length, 0, "Texniki Admin / Departament Müdiri are never asked");
  // The creator is told once, without a name, with the link of the approved PDF.
  const notices = to(ZAUR).filter((r) => bodyOf(r).startsWith(centralApprovedText(done.number)));
  assert.equal(notices.length, 1);
  assert.match(bodyOf(notices[0]), /\/api\/bot\/pdf\/r-\d+-/);
  assert.ok(!/Bəhmən|Əliyev/.test(bodyOf(notices[0])));
  // The stamp: only now, once; the stamping time and basis are recorded.
  const stamped = await pdfOf(sent.id);
  assert.ok(imagesIn(stamped) > unstamped, "the stamp is on the approved PDF");
  assert.deepEqual(await pdfOf(sent.id), stamped, "drawn once: the same file every time");
  const logged = await stampLog(sent.id);
  assert.equal(logged.length, 1);
  assert.equal((logged[0]!.details as any).stampedAt, done.decidedAt!.toISOString());
  // A late press of the old buttons (Bəhmən's own, the final approvers') cannot change the finished decision.
  await press(sent.id, "cancelled", BEHMEN);
  await decideFinal(sent.id, "cancelled", M);
  assert.equal((await rowOf(sent.id)).status, "approved");
  assert.equal((await stampLog(sent.id)).length, 1);
  assert.equal((await call(whCookie, "/warehouse/requests?status=approved")).json.items.find((i: any) => i.id === sent.id).waitingFor, null);
  // The link of the message shows the same stamped file.
  const token = /\/api\/bot\/pdf\/([\w-]+)/.exec(bodyOf(notices[0]))![1];
  const viaLink = Buffer.from(await (await fetch(`${base}/api/bot/pdf/${token}`)).arrayBuffer());
  assert.equal(imagesIn(viaLink), imagesIn(stamped));
});

test("Buraxılış aktı cancelled by Bəhmən: no stamp, creator told without a name, nobody else asked", async () => {
  const sent = await sendAct(ZAUR, "release_act");
  const unstamped = imagesIn(await pdfOf(sent.id));
  await press(sent.id, "cancelled", BEHMEN);
  assert.deepEqual(await dispatchOf(sent.id), []);
  const done = await rowOf(sent.id);
  assert.deepEqual([done.status, done.approvalStage], ["cancelled", "final"]);
  const notices = to(ZAUR).filter((r) => bodyOf(r) === centralCancelledText(done.number));
  assert.equal(notices.length, 1);
  assert.ok(!/https?:/.test(bodyOf(notices[0])));
  assert.equal(imagesIn(await pdfOf(sent.id)), unstamped, "a cancelled act is never stamped");
  assert.equal((await stampLog(sent.id)).length, 0);
  for (const who of [M, T]) assert.equal(finalAsked(who, sent.id).length, 0);
  assert.equal((await call(whCookie, "/warehouse/requests?status=cancelled")).json.items.some((i: any) => i.id === sent.id), true);
});

test("one of the seven, Rəhbərliyin act: Bəhmən first, only after his approval the internal approver, whose decision is final; Mirzəyev never shows", async () => {
  const sent = await sendAct(ZAUR, "leadership_act");
  assert.deepEqual(sent.approvals!.map((a) => [a.role, a.status, !!a.hidden, a.step ?? 0, !!a.final]), [["requester", "approved", false, 0, false], ["central", "pending", false, 1, false], ["central", "pending", true, 2, true]]);
  assert.equal(asked(BEHMEN, sent.id).length, 1);
  assert.equal(asked(MIRZEYEV, sent.id).length, 0, "sequential: he is not asked yet");
  assert.equal((await call(whCookie, "/warehouse/requests?status=pending")).json.items.find((i: any) => i.id === sent.id).waitingFor, "chief");
  // Guessing a later button cannot skip the first step.
  const beforeChief = imagesIn(await pdfOf(sent.id));
  await press(sent.id, "approved", MIRZEYEV);
  assert.deepEqual((await rowOf(sent.id)).approvals, sent.approvals);
  assert.equal(asked(MIRZEYEV, sent.id).length, 0);
  await press(sent.id, "approved", BEHMEN);
  assert.equal(asked(MIRZEYEV, sent.id).length, 1, "now he is asked");
  assert.deepEqual([(await rowOf(sent.id)).status, (await rowOf(sent.id)).approvalStage], ["pending", "preliminary"]);
  assert.equal((await call(whCookie, "/warehouse/requests?status=pending")).json.items.find((i: any) => i.id === sent.id).waitingFor, "leadership");
  assert.deepEqual(await dispatchOf(sent.id), []);
  const chiefSigned = imagesIn(await pdfOf(sent.id));
  assert.ok(chiefSigned > beforeChief, "the chief stamps the first step");
  const finalMessage = asked(MIRZEYEV, sent.id)[0]!;
  assert.equal(finalMessage.interactive.header.type, "image");
  assert.doesNotMatch(bodyOf(finalMessage), /https?:/);
  assert.equal(to(ZAUR).filter((r) => bodyOf(r).startsWith(centralApprovedText(sent.number))).length, 0, "not told before the final decision");
  await press(sent.id, "approved", MIRZEYEV);
  const done = await rowOf(sent.id);
  assert.equal((await dispatchOf(sent.id)).length, 1);
  assert.deepEqual([done.status, done.approvalStage, done.decidedByName], ["approved", "final", null]);
  for (const who of [M, T]) assert.equal(finalAsked(who, sent.id).length, 0);
  const notices = to(ZAUR).filter((r) => bodyOf(r).startsWith(centralApprovedText(done.number)));
  assert.equal(notices.length, 1);
  assert.match(bodyOf(notices[0]), /\/api\/bot\/pdf\//);
  const pdf = await pdfOf(sent.id);
  assert.equal(imagesIn(pdf), chiefSigned, "the last step does not add a duplicate stamp");
  assert.ok(!pdf.toString("latin1").includes("Mirzəyev"));
  for (const who of [M, T, BEHMEN, ZAUR]) assert.ok(!to(who).some((r) => /Mirzəyev|Tural|994500000104/.test(JSON.stringify(r))), who);
  const listed = await call(whCookie, "/warehouse/requests?status=approved");
  assert.ok(!/Mirzəyev|Tural|994500000104/.test(listed.text), "not in the panel's data");
  const log = await db.select().from(activityLogTable).where(eq(activityLogTable.entityId, sent.id));
  assert.ok(!log.some((l) => /Mirzəyev|Tural/.test(JSON.stringify(l))), "not in the activity log");
  assert.equal((await stampLog(sent.id)).length, 1);
  await press(sent.id, "cancelled", MIRZEYEV);
  assert.equal((await rowOf(sent.id)).status, "approved");
});

test("Rəhbərliyin act: Bəhmən's cancel stops everything (the internal approver is never asked); the internal approver's cancel ends it without a stamp", async () => {
  const first = await sendAct(ZAUR, "leadership_act");
  await press(first.id, "cancelled", BEHMEN);
  assert.deepEqual([(await rowOf(first.id)).status, (await rowOf(first.id)).approvalStage], ["cancelled", "final"]);
  assert.equal(asked(MIRZEYEV, first.id).length, 0);
  await press(first.id, "approved", MIRZEYEV);
  assert.equal((await rowOf(first.id)).status, "cancelled");
  assert.equal(to(ZAUR).filter((r) => bodyOf(r) === centralCancelledText(first.number)).length, 1);
  const second = await sendAct(ZAUR, "leadership_act");
  await press(second.id, "approved", BEHMEN);
  await press(second.id, "cancelled", MIRZEYEV);
  const done = await rowOf(second.id);
  assert.deepEqual([done.status, done.approvalStage, done.decidedByName], ["cancelled", "final", null]);
  assert.equal(to(ZAUR).filter((r) => bodyOf(r) === centralCancelledText(done.number)).length, 1);
  assert.equal((await stampLog(second.id)).length, 0);
  assert.ok(!(await call(whCookie, "/warehouse/requests?status=cancelled")).text.match(/Mirzəyev|994500000104/));
  assert.equal(finalAsked(M, second.id).length + finalAsked(T, second.id).length, 0);
});

test("the stamp file is not served over HTTP", async () => {
  for (const path of ["/api/assets/stamp-central.png", "/assets/stamp-central.png", "/api/stamp-central.png", "/stamp-central.png"]) {
    const res = await fetch(`${base}${path}`);
    assert.notEqual(res.headers.get("content-type")?.startsWith("image/png"), true, path);
  }
});

test("any other creator: area «Mərkəzi Anbar» → Bəhmən's preliminary approval, handover = the creator; other areas go straight to final", async () => {
  const central = await sendAct(OTHER, "release_act", { area: "mərkəzi anbar" });
  assert.deepEqual([central.approvalStage, central.centralRelated, central.document!.area, central.document!.chief!.name, central.document!.handover!.name], ["preliminary", true, "Mərkəzi Anbar", "Bəhmən Əliyev", "Kənar Adam"]);
  assert.equal(asked(BEHMEN, central.id).length, 1);
  assert.ok(!(await call(whCookie, "/warehouse/requests?status=pending")).json.items.some((i: any) => i.id === central.id));
  await decideFinal(central.id, "approved", M);
  assert.equal((await rowOf(central.id)).status, "pending");
  assert.equal(finalAsked(M, central.id).length, 0);
  await press(central.id, "approved", BEHMEN);
  assert.equal(finalAsked(M, central.id).length, 1);
  assert.equal((await rowOf(central.id)).approvalStage, "final");
  await decideFinal(central.id, "approved", M);
  assert.equal((await rowOf(central.id)).status, "approved");
  assert.deepEqual(await dispatchOf(central.id), []);
  assert.ok(!(await call(whCookie, "/warehouse/requests?status=approved")).json.items.some((i: any) => i.id === central.id));
  assert.equal(to(OTHER).filter((r) => bodyOf(r) === centralApprovedText(central.number)).length, 1);
  const direct = await sendAct(OTHER, "release_act", { area: "Başqa yer" });
  assert.deepEqual([direct.approvalStage, direct.centralRelated, direct.approvals], ["final", false, null]);
  assert.equal(finalAsked(M, direct.id).length, 1);
});

test("a required approver that is not registered refuses the request: nothing is created or sent to a wrong number", async () => {
  await db.update(botNumbersTable).set({ isActive: false }).where(eq(botNumbersTable.phone, `+${MIRZEYEV}`));
  const before = (await all()).length;
  const filled = await fillForm(ZAUR, "leadership_act", {});
  assert.equal(filled.status, 200);
  await send(button(buttonsOf(to(ZAUR).at(-1)).find((b) => b.title === "Bitdi")!.id), ZAUR);
  await send(button(buttonsOf(to(ZAUR).at(-1)).find((b) => b.title === "Əminəm")!.id), ZAUR);
  assert.equal((await all()).length, before);
  assert.match(bodyOf(to(ZAUR).at(-1)), /təsdiqləyici şəxslərin qeydiyyatı tapılmadı/);
  assert.ok(!/Mirzəyev|Tural/.test(bodyOf(to(ZAUR).at(-1))));
  await db.update(botNumbersTable).set({ isActive: true }).where(eq(botNumbersTable.phone, `+${MIRZEYEV}`));
});

test("the department's panel roles read and export only: every write is refused", async () => {
  const password = (globalThis as any).__cePassword as string;
  const sent = (await all()).find((r) => r.centralRelated && r.status === "approved")!;
  for (const role of ["chief_storekeeper", "material_coordinator", "warehouse_inspector", "work_executor", "storekeeper_assistant"]) {
    const cookie = await login(`ce_${role}`, password);
    const listed = await call(cookie, "/warehouse/requests?status=approved");
    assert.equal(listed.status, 200, role);
    assert.ok(listed.json.items.some((i: any) => i.id === sent.id), `${role} sees the central request`);
    assert.equal((await call(cookie, `/bot/requests/${sent.id}/pdf`)).status, 200, role);
    assert.equal((await call(cookie, "/cargo/export")).status, 200, role);
    assert.equal((await call(cookie, `/bot/requests/${sent.id}/decision`, { method: "POST", body: JSON.stringify({ decision: "cancelled" }) })).status, 403, role);
    assert.equal((await call(cookie, "/cargo/import", { method: "POST", body: "{}" })).status, 403, role);
    assert.equal((await call(cookie, "/bot/numbers", { method: "POST", body: "{}" })).status, 403, role);
    assert.equal((await call(cookie, "/cargo/1/decision", { method: "POST", body: JSON.stringify({ decision: "approved" }) })).status, 403, role);
    assert.equal((await call(cookie, "/bot/requests?status=approved")).status, 403, role); // Tərəzi's own list is closed to them
  }
  // An unrelated request is not opened to them.
  const direct = (await all()).find((r) => !r.centralRelated)!;
  const cookie = await login("ce_chief_storekeeper", password);
  assert.equal((await call(cookie, `/bot/requests/${direct.id}/pdf`)).status, 403);
});

test("revoking the final grant cannot promote the chief or consume the still-pending first approval", async () => {
  const sent = await sendAct(ZAUR, "leadership_act");
  const grant = (finalApproval: boolean) => db.update(botNumbersTable).set({ finalApproval })
    .where(eq(botNumbersTable.phone, "+" + MIRZEYEV));
  await grant(false);
  try {
    await press(sent.id, "approved", BEHMEN);
    assert.deepEqual(await rowOf(sent.id), sent);
    assert.match(bodyOf(to(BEHMEN).at(-1)), /Yekun təsdiqləyici aktiv deyil/);
    assert.equal(asked(MIRZEYEV, sent.id).length, 0);
    assert.equal((await stampLog(sent.id)).length, 0);
  } finally {
    await grant(true);
  }
  await press(sent.id, "approved", BEHMEN);
  assert.equal(asked(MIRZEYEV, sent.id).length, 1);
  await grant(false);
  try {
    await press(sent.id, "approved", MIRZEYEV);
    assert.equal((await rowOf(sent.id)).status, "pending");
  } finally {
    await grant(true);
  }
  await press(sent.id, "cancelled", MIRZEYEV);
  assert.equal((await rowOf(sent.id)).status, "cancelled");
});

test("two enabled final recipients share one decision and an information-only number cannot decide", async () => {
  await db.update(botNumbersTable).set({ finalApproval: true, approvalInformation: true }).where(eq(botNumbersTable.phone, "+" + OTHER));
  await db.update(botNumbersTable).set({ approvalInformation: true }).where(eq(botNumbersTable.phone, "+" + ANBAR));
  try {
    const sent = await sendAct(ZAUR, "leadership_act");
    for (const phone of [MIRZEYEV, OTHER, ANBAR]) assert.equal(asked(phone, sent.id).length, 0);
    const infoBefore = to(ANBAR).length;
    await press(sent.id, "approved", BEHMEN);
    assert.equal(to(ANBAR).length, infoBefore);
    for (const phone of [MIRZEYEV, OTHER]) assert.equal(asked(phone, sent.id).length, 1);
    await press(sent.id, "approved", ANBAR);
    assert.equal(bodyOf(to(ANBAR).at(-1)), APPROVER_NOT_YOURS);
    assert.equal((await rowOf(sent.id)).status, "pending");
    await press(sent.id, "approved", OTHER);
    const done = await rowOf(sent.id);
    assert.equal(done.status, "approved");
    assert.equal(done.approvals!.filter(a => a.step === 2 && a.status === "approved").length, 1);
    assert.equal(done.approvals!.filter(a => a.step === 2 && a.superseded).length, 1);
    const after = fake.replies.length;
    await press(sent.id, "cancelled", MIRZEYEV);
    assert.equal(fake.replies.length, after);
    assert.deepEqual(await rowOf(sent.id), done);
    const notices = await db.select().from(botOutboxTable).where(eq(botOutboxTable.requestId, sent.id));
    assert.deepEqual(notices.filter(n => n.kind === "central_information").map(n => [n.recipientPhone, n.status]),
      [["+" + ANBAR, "sent"]]);
    assert.equal(notices.filter(n => n.kind === "central_reminder" && n.status !== "skipped").length, 0);
    assert.equal(notices.filter(n => n.kind === "requester_decision").length, 1);
    const restricted = await call(whCookie, "/warehouse/requests?status=approved");
    const item = restricted.json.items.find((r: any) => r.id === sent.id);
    assert.ok(item);
    assert.equal(item.decidedByName, null);
    assert.equal(item.approvals.some((a: any) => a.step === 2), false);
  } finally {
    await db.update(botNumbersTable).set({ finalApproval: false, approvalInformation: false }).where(eq(botNumbersTable.phone, "+" + OTHER));
    await db.update(botNumbersTable).set({ approvalInformation: false }).where(eq(botNumbersTable.phone, "+" + ANBAR));
  }
});

test("only the recorded warehouse signers' pictures appear and the chief must have approved", async () => {
  const { saveSignatory } = await import("../lib/signatories");
  const { default: sharp } = await import("sharp");
  const sample = await sharp({ create: { width: 12, height: 6, channels: 3, background: "#24355a" } }).png().toBuffer();
  const sent = await sendAct(ZAUR, "release_act");
  const baseline = imagesIn(await pdfOf(sent.id));
  await saveSignatory(null, { name: sent.document!.chief!.name }, sample);
  assert.equal(imagesIn(await pdfOf(sent.id)), baseline);
  await saveSignatory(null, { name: sent.document!.handover!.name }, sample);
  const handedOver = imagesIn(await pdfOf(sent.id));
  assert.ok(handedOver > baseline);
  await press(sent.id, "approved", BEHMEN);
  const finished = await pdfOf(sent.id);
  assert.ok(imagesIn(finished) >= handedOver + 2, "chief signature and stamp added");
  assert.deepEqual(await pdfOf(sent.id), finished);
});

test("a reassigned phone and mismatched approval steps cannot inherit a pending decision", async () => {
  const { canTakeCentralStep, acceptsGeneralDecision } = await import("../lib/central");
  const sent = await sendAct(ZAUR, "leadership_act");
  const chief = sent.approvals!.find(a => a.step === 1)!;
  const last = sent.approvals!.find(a => a.step === 2)!;
  const picker = { id: chief.numberId, phone: chief.phone, isActive: true, finalApproval: false };
  const final = { id: last.numberId, phone: last.phone, isActive: true, finalApproval: true };
  assert.ok(canTakeCentralStep(sent, chief, picker));
  assert.ok(!canTakeCentralStep(sent, chief, { ...picker, id: last.numberId }));
  assert.ok(!canTakeCentralStep(sent, chief, { ...picker, phone: last.phone }));
  assert.ok(!canTakeCentralStep(sent, chief, { ...picker, isActive: false }));
  assert.ok(!canTakeCentralStep(sent, last, final));
  assert.ok(!acceptsGeneralDecision({ ...sent, approvalStage: "final" }));
  const approved = { ...sent, approvals: [{ ...chief, status: "approved" as const }, last] };
  assert.ok(canTakeCentralStep(approved, last, final));
  assert.ok(!canTakeCentralStep(approved, last, { ...final, finalApproval: false }));
  assert.ok(!canTakeCentralStep(approved, { ...last, superseded: true }, final));
  assert.ok(!canTakeCentralStep({ ...approved, createdByNumberId: final.id }, last, final));
  await press(sent.id, "cancelled", BEHMEN);
});
