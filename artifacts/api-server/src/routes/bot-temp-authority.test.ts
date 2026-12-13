/**
 * Temporary bot authority. The common chief/deputy stage is for outside requests. Staff use their selected supervisor.
 * Played person by person, including the stored earlier state and the restore (ordered by the owner only).
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "bottempauth" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, botNumbersTable, botDraftsTable, botRequestsTable, botOutboxTable, usersTable, activityLogTable } = await import("@workspace/db");
const { eq, and } = await import("drizzle-orm");
const { botServices } = await import("../lib/bot-intake");
const { dispatchBotOutbox } = await import("../lib/bot-outbox");
const { ensureCentralStaff } = await import("../lib/central");
const { applyTemporaryAuthority, restoreTemporaryAuthority } = await import("../lib/temp-authority");
const { managerButtonId, approverButtonId, centralApprovedText, centralCancelledText, APPROVER_NOT_YOURS } = await import("../lib/bot-messages");
const { default: app } = await import("../app");
const fake = new WhatsAppTestServer();
let server: Server, base = "", n = 0;
const files = new Map<string, Buffer>();
const oldStorage = botServices.storage;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const AGA = "994500000106", SHAKIR = "994500000107", BEHMEN = "994500000101", ZAUR = "994500000102", ANBAR = "994500000103", MIRZEYEV = "994500000104", OTHER = "994500000105", M = "994500000099", T = "994500000055";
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
    person(ANBAR, "Anbar", "Bir", "request"), person(MIRZEYEV, "Tural", "Mirzəyev", "request"), person(OTHER, "Kənar", "Adam", "request"), person(AGA, "Ağahüseyn", "Hüseynov", "request"), person(SHAKIR, "Şakir", "Quliyev", "request"),
    person(M, "Müdir", "Müdirov", "department_head"), person(T, "Texnik", "Adminov", "tech_admin"),
  ]);
  await ensureCentralStaff();
  await applyTemporaryAuthority();
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  adminCookie = await login("ce_admin", password);
  (globalThis as any).__cePassword = password;
});
beforeEach(async () => { await db.delete(botDraftsTable); });
after(async () => {
  botServices.storage = oldStorage;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close(); await pool.end();
});

const MENU = ["release_act", "leadership_act"];
const menuOf = (phone: string) => (to(phone).at(-1) as any).interactive.action.sections[0].rows.map((r: any) => r.id);
const centralApprovals = (r: any) => r.approvals.filter((a: any) => a.role === "central");

test("applied once: the earlier state of both people is stored, nothing else changes, a second run does nothing", async () => {
  const { botAuthorityChangesTable, centralStaffTable } = await import("@workspace/db");
  const changes = await db.select().from(botAuthorityChangesTable);
  assert.deepEqual(changes.map((c) => c.role).sort(), ["deputy", "subordinate"]);
  for (const c of changes) {
    assert.deepEqual(c.snapshot, { number: { kind: "request", isActive: true, supervisorId: null, position: "Vəzifə", company: "SeaBreeze" }, centralStaff: null });
    assert.equal(c.restoredAt, null);
  }
  assert.deepEqual(await applyTemporaryAuthority(), { applied: [], missing: [] });
  assert.equal((await db.select().from(centralStaffTable)).length, 4, "Bəhmən, Zaur and the two temporary people");
  const aga = (await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, `+${AGA}`)))[0]!;
  assert.deepEqual([aga.kind, aga.isActive], ["request", true], "the registered number itself is not touched");
});

test("both get the department's menu (two acts only); their earlier functions are refused", async () => {
  for (const who of [AGA, SHAKIR]) {
    await send(text("Salam"), who);
    assert.deepEqual(menuOf(who), MENU, who);
    for (const choice of ["entry", "exit", "declaration"]) {
      await send(listPick(choice), who);
      assert.deepEqual(menuOf(who), MENU, `${who} ${choice}`);
    }
  }
});

test("a temporary staff member sends an ordinary act only to the assigned supervisor", async () => {
  const sent = await sendAct(SHAKIR, "release_act", { area: "Başqa yer" });
  assert.deepEqual([sent.document!.area, sent.document!.chief!.name, sent.document!.handover!.name], ["Mərkəzi Anbar", "Bəhmən Əliyev", "Şakir Quliyev"]);
  assert.deepEqual(sent.approvals!.map(a => [a.role, a.name, a.status]), [["requester", "Şakir Quliyev", "approved"], ["central", "Bəhmən Əliyev", "pending"]]);
  assert.equal(asked(BEHMEN, sent.id).length, 1);
  assert.equal(asked(AGA, sent.id).length, 0);
  await press(sent.id, "approved", AGA);
  assert.equal(bodyOf(to(AGA).at(-1)), APPROVER_NOT_YOURS);
  assert.deepEqual(await rowOf(sent.id), sent);
  await press(sent.id, "approved", BEHMEN);
  const done = await rowOf(sent.id);
  assert.deepEqual([done.status, done.approvalStage, done.decidedByName], ["approved", "final", "Bəhmən Əliyev"]);
  assert.equal(to(SHAKIR).filter(r => bodyOf(r).startsWith(centralApprovedText(sent.number))).length, 1);
  for (const who of [M, T, MIRZEYEV]) assert.equal(finalAsked(who, sent.id).length + asked(who, sent.id).length, 0);
});

test("external central-area acts keep the chief and substitute in a single preliminary stage", async () => {
  for (const [winner, other, name] of [[AGA, BEHMEN, "Ağahüseyn Hüseynov"], [BEHMEN, AGA, "Bəhmən Əliyev"]] as const) {
    const sent = await sendAct(OTHER, "release_act", { area: "Mərkəzi Anbar" });
    assert.equal(asked(winner, sent.id).length, 1);
    assert.equal(asked(other, sent.id).length, 1);
    await press(sent.id, "approved", winner);
    const next = await rowOf(sent.id);
    assert.deepEqual([next.status, next.approvalStage], ["pending", "final"]);
    assert.equal(next.approvals!.find(a => a.phone === "+" + other)?.superseded, true);
    const before = fake.replies.length;
    await press(sent.id, "cancelled", other);
    assert.equal(fake.replies.length, before);
    assert.deepEqual(await rowOf(sent.id), next);
    assert.equal(finalAsked(M, sent.id).length, 1);
    await decideFinal(sent.id, "approved", M);
    const listed = (await call(adminCookie, "/bot/requests?status=approved")).json.items.find((r: any) => r.id === sent.id);
    assert.deepEqual(centralApprovals(listed).map((a: any) => [a.name, a.status]), [[name, "approved"]]);
    assert.ok(!JSON.stringify(listed).includes("superseded") && !JSON.stringify(listed).includes("group"));
    const log = await db.select().from(activityLogTable).where(eq(activityLogTable.entityId, sent.id));
    assert.equal(log.filter(l => l.actorName === name && l.action === "bot.request.preliminary.approved").length, 1);
    assert.equal(to(OTHER).filter(r => bodyOf(r).startsWith(centralApprovedText(sent.number))).length, 1);
  }
});

test("a substitute may cancel an assigned external check, never a staff act assigned to another supervisor", async () => {
  const staff = await sendAct(ZAUR, "release_act");
  await press(staff.id, "cancelled", AGA);
  assert.deepEqual(await rowOf(staff.id), staff);
  const sent = await sendAct(OTHER, "release_act", { area: "Mərkəzi Anbar" });
  await press(sent.id, "cancelled", AGA);
  const done = await rowOf(sent.id);
  assert.deepEqual([done.status, done.approvalStage, done.decidedByName], ["cancelled", "final", "Ağahüseyn Hüseynov"]);
  await press(sent.id, "approved", BEHMEN);
  assert.deepEqual(await rowOf(sent.id), done);
  assert.equal(finalAsked(M, sent.id).length, 0);
});

test("a staff leadership act requires the selected supervisor and a separate final grant", async () => {
  const sent = await sendAct(SHAKIR, "leadership_act");
  assert.deepEqual(sent.approvals!.map(a => [a.role, !!a.hidden]), [["requester", false], ["central", false], ["central", true]]);
  assert.equal(asked(AGA, sent.id).length, 0);
  await press(sent.id, "approved", AGA);
  assert.deepEqual(await rowOf(sent.id), sent);
  assert.equal(asked(MIRZEYEV, sent.id).length, 0);
  await press(sent.id, "approved", BEHMEN);
  assert.deepEqual([(await rowOf(sent.id)).status, (await rowOf(sent.id)).approvalStage], ["pending", "preliminary"]);
  assert.equal(asked(MIRZEYEV, sent.id).length, 1);
  await press(sent.id, "approved", MIRZEYEV);
  assert.deepEqual([(await rowOf(sent.id)).status, (await rowOf(sent.id)).approvalStage], ["approved", "final"]);
  assert.equal(finalAsked(M, sent.id).length, 0);
});

test("Ağahüseyn makes an act like Bəhmən: picks the handover; signs as the chief himself; only the handover is asked", async () => {
  const sent = await sendAct(AGA, "release_act", { handover: { name: "Anbar Bir", organization: "", phone: "" } });
  assert.deepEqual([sent.document!.area, sent.document!.chief!.name, sent.document!.handover!.name], ["Mərkəzi Anbar", "Ağahüseyn Hüseynov", "Anbar Bir"]);
  assert.deepEqual(sent.approvals!.map((a) => [a.name, a.status]), [["Ağahüseyn Hüseynov", "approved"], ["Anbar Bir", "pending"]]);
  assert.equal(asked(ANBAR, sent.id).length, 1);
  assert.equal(asked(BEHMEN, sent.id).length, 0);
  const own = await fillForm(AGA, "release_act", { handover: { name: "Ağahüseyn Hüseynov", organization: "", phone: "" } });
  assert.equal(own.status, 400, "never himself");
});

test("Bəhmən creates nothing even while the substitutes work: no menu, no draft", async () => {
  await send(text("Salam"), BEHMEN);
  assert.match(bodyOf(to(BEHMEN).at(-1)), /Siz müraciət yarada bilməzsiniz/);
  assert.ok(!(to(BEHMEN).at(-1) as any).interactive);
});

test("an order naming one person restores only him: Ağahüseyn is back to normal, Şakir keeps his change", async () => {
  const { botAuthorityChangesTable, centralStaffTable } = await import("@workspace/db");
  assert.deepEqual((await restoreTemporaryAuthority(["Ağahüseyn Hüseynov"])).restored, ["Ağahüseyn Hüseynov"]);
  assert.deepEqual((await restoreTemporaryAuthority(["Ağahüseyn Hüseynov"])).restored, [], "safe to repeat");
  const changes = await db.select().from(botAuthorityChangesTable);
  assert.deepEqual(changes.map((c) => [c.role, c.restoredAt !== null]).sort(), [["deputy", true], ["subordinate", false]]);
  assert.equal((await db.select().from(centralStaffTable)).length, 3, "Bəhmən, Zaur and Şakir remain");
  await send(text("Salam"), AGA);
  assert.ok(menuOf(AGA).includes("entry"), "Ağahüseyn has the ordinary menu again");
  await send(text("Salam"), SHAKIR);
  assert.ok(!menuOf(SHAKIR).includes("entry"), "Şakir still has the department's menu");
  const sent = await sendAct(ZAUR, "release_act");
  assert.equal(asked(AGA, sent.id).length, 0, "Ağahüseyn is no longer asked");
});

test("restore on the owner's order: both back to the stored state, requests and history stay, others untouched, not applied again", async () => {
  const { botAuthorityChangesTable, centralStaffTable } = await import("@workspace/db");
  const requests = (await all()).length;
  const zaurBefore = (await db.select().from(centralStaffTable).where(eq(centralStaffTable.botNumberId, (await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, `+${ZAUR}`)))[0]!.id)))[0];
  assert.deepEqual((await restoreTemporaryAuthority(["Ağahüseyn Hüseynov", "Şakir Quliyev"])).restored, ["Şakir Quliyev"], "Ağahüseyn was restored before");
  assert.equal((await db.select().from(centralStaffTable)).length, 2, "only Bəhmən and Zaur remain");
  assert.deepEqual(zaurBefore, (await db.select().from(centralStaffTable).where(eq(centralStaffTable.botNumberId, zaurBefore!.botNumberId)))[0]);
  assert.ok((await db.select().from(botAuthorityChangesTable)).every((c) => c.restoredAt), "the record stays, marked restored");
  assert.equal((await all()).length, requests, "no request deleted");
  assert.deepEqual(await applyTemporaryAuthority(), { applied: [], missing: [] }, "never applied again by itself");
  for (const who of [AGA, SHAKIR]) {
    await send(text("Salam"), who);
    assert.ok(menuOf(who).includes("entry"), `${who} has the ordinary menu again`);
  }
  // Bəhmən is the only chief; a new act goes to him alone.
  const sent = await sendAct(ZAUR, "release_act");
  assert.equal(asked(BEHMEN, sent.id).length, 1);
  assert.equal(asked(AGA, sent.id).length, 0);
});

test("a person who is not registered yet is only reported as missing and nothing is stored", async () => {
  const { botAuthorityChangesTable } = await import("@workspace/db");
  await db.delete(botAuthorityChangesTable);
  await db.update(botNumbersTable).set({ lastName: "Başqa" }).where(eq(botNumbersTable.phone, `+${AGA}`));
  const result = await applyTemporaryAuthority();
  assert.deepEqual(result.missing, ["Ağahüseyn Hüseynov"]);
  assert.deepEqual(result.applied, ["Şakir Quliyev"]);
});
