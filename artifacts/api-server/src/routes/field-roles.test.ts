/**
 * The field hierarchy (24.11.2026): Layihə Rəhbəri → Sahə Rəisi / Sahə Anbardarı.
 *  - the three kinds make all four types of request; a release act goes straight to the managers (no first stage since 26.11.2026)
 *  - a declaration's «Məsul şəxs» is the creator's registered name, locked
 *  - a panel account of one of the three roles is bound to ONE bot number (by id) and sees only its own requests
 *  - everything else in the panel and the API is closed to them
 * Bot numbers (+994500000…): 81 PL1, 82 PL2 (project leads); 83 FC1, 84 SA1 (under PL1); 85 FC2, 86 SA2 (under PL2); 87 FC0 (no project lead);
 * 88 FCx (under PL1, switched off); 99 Departament Müdiri; 55 Texniki Admin.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "fieldroles" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, botNumbersTable, botDraftsTable, botMediaTable, botRequestsTable, usersTable } = await import("@workspace/db");
const { eq } = await import("drizzle-orm");
const { botServices } = await import("../lib/bot-intake");
const { managerButtonId } = await import("../lib/bot-messages");
const { backfillRequestCreators } = await import("../lib/bot-backfill");
const { default: app } = await import("../app");
const fake = new WhatsAppTestServer();
let server: Server, base = "", n = 0;
const files = new Map<string, Buffer>();
const oldStorage = botServices.storage;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const P1 = "994500000081", P2 = "994500000082", F1 = "994500000083", S1 = "994500000084", F2 = "994500000085", S2 = "994500000086", F0 = "994500000087", FX = "994500000088", M = "994500000099", T = "994500000055";
const text = (body: string) => ({ type: "text", text: { body } });
const button = (id: string) => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id } } });
const listPick = (id: string) => ({ type: "interactive", interactive: { type: "list_reply", list_reply: { id } } });
const image = { type: "image", image: { id: "photo1", caption: "" } };
async function send(content: Record<string, unknown>, from: string) {
  const response = await fake.notify(`${base}/api/bot/webhook`, fake.envelope(from, `msg-${++n}`, content));
  assert.equal(response.status, 200, await response.text());
}
const to = (phone: string) => fake.replies.filter((r) => r.to === phone);
const bodyOf = (r: any): string => r?.text?.body ?? r?.interactive?.body?.text ?? "";
const buttonsOf = (r: any): { id: string; title: string }[] => (r?.interactive?.action?.buttons ?? []).map((b: any) => b.reply);
const managerMessages = (phone: string, id: number) => to(phone).filter((r) => buttonsOf(r).some((b) => b.id === managerButtonId(id, "approved")));
const linkOf = (from: string) => to(from).map((r) => /\/bot-form\/([\w-]+)/.exec(bodyOf(r))?.[1]).filter(Boolean).at(-1)!;
const postForm = (link: string, body: unknown) => fetch(`${base}/api/bot/form/${link}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const loadForm = async (link: string) => (await fetch(`${base}/api/bot/form/${link}`)).json() as Promise<any>;
const requestsOf = () => db.select().from(botRequestsTable).orderBy(botRequestsTable.id);
const rowOf = async (id: number) => (await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, id)))[0]!;
const idOf = async (phone: string) => (await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, `+${phone}`)))[0]!.id;
const person = (phone: string, first: string, last: string, kind: string, extra: Record<string, unknown> = {}) => ({ phone: `+${phone}`, firstName: first, lastName: last, position: `${first} vəzifəsi`, company: "Şirkət", kind: kind as any, isActive: true, phoneId: "10001", lastInboundAt: new Date(), ...extra });
const ITEMS = [{ name: "Qum", quantity: "2,5", unit: "ton", note: "" }];
const ACT = {
  area: "bakı ofis", organization: "Podratçı Tikinti MMC", contactPhone: "+994 55 111 22 33", responsible: "başqa ad", plate: "10aa123", purposes: ["sale"], purposeOther: "", items: ITEMS,
  chief: { name: "Rəis Bir", organization: "", phone: "" }, handover: { name: "Anbar Bir", organization: "", phone: "" },
};

const passwords = new Map<string, string>();
async function account(username: string, role: string, extra: Record<string, unknown> = {}) {
  const password = randomBytes(12).toString("hex");
  passwords.set(username, password);
  const [u] = await db.insert(usersTable).values({ username, fullName: username, role: role as any, passwordHash: await bcrypt.hash(password, 4), ...extra }).returning();
  return u!;
}
async function login(username: string) {
  const res = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password: passwords.get(username) }) });
  assert.equal(res.status, 200, await res.clone().text());
  return res.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
}
const call = async (cookie: string, path: string, init: RequestInit = {}) => {
  const res = await fetch(`${base}/api${path}`, { ...init, headers: { cookie, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  return { status: res.status, json: await res.clone().json().catch(() => null) as any, res };
};
let adminCookie = "", plCookie = "", fcCookie = "", saCookie = "";

/** The sender's side of a document up to and including «Əminəm». */
async function makeDoc(from: string, type: "release_act" | "declaration", body: Record<string, unknown>) {
  const before = (await requestsOf()).length;
  await send(text("Salam"), from);
  await send(listPick(type), from);
  await send(image, from); await send(image, from);
  assert.equal((await postForm(linkOf(from), body)).status, 200);
  await send(button(buttonsOf(to(from).at(-1)).find((b) => b.title === "Bitdi")!.id), from);
  await send(button(buttonsOf(to(from).at(-1)).find((b) => b.title === "Əminəm")!.id), from);
  const all = await requestsOf();
  assert.equal(all.length, before + 1);
  return all.at(-1)!;
}
const actBy = async (from: string, picks: Record<string, unknown>) => makeDoc(from, "release_act", { ...ACT, ...picks });

before(async () => {
  await fake.start();
  process.env["WHATSAPP_APP_SECRET"] = fake.secret;
  process.env["WHATSAPP_VERIFY_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_ACCESS_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_TEST_API_URL"] = fake.url;
  botServices.storage = { configured: () => true, async put(k, b) { files.set(k, b); }, async get(k) { return files.get(k)!; }, async remove(k) { files.delete(k); } };
  fake.files.set("photo1", png);
  await db.insert(botNumbersTable).values([
    person(P1, "Layihə", "Birinci", "project_lead"), person(P2, "Layihə", "İkinci", "project_lead"),
    // Only the intended decision makers have the explicitly granted permission.
    person(M, "Müdir", "Müdirov", "department_head", { generalApproval: true }),
    person(T, "Texnik", "Adminov", "tech_admin", { generalApproval: true }),
  ]);
  const p1 = await idOf(P1), p2 = await idOf(P2);
  await db.insert(botNumbersTable).values([
    person(F1, "Sahə", "Rəisi Bir", "field_chief", { supervisorId: p1 }), person(S1, "Anbar", "Bir", "storekeeper", { supervisorId: p1 }),
    person(F2, "Sahə", "Rəisi İki", "field_chief", { supervisorId: p2 }), person(S2, "Anbar", "İki", "storekeeper", { supervisorId: p2 }),
    person(F0, "Sahə", "Rəisi Sıfır", "field_chief"), person(FX, "Sahə", "Rəisi Keçmiş", "field_chief", { supervisorId: p1, isActive: false }),
  ]);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await account("fr_admin", "admin");
  adminCookie = await login("fr_admin");
  await account("fr_pl", "project_manager", { botNumberId: p1 });
  await account("fr_fc", "site_chief", { botNumberId: await idOf(F1) });
  await account("fr_sa", "site_storekeeper", { botNumberId: await idOf(S1) });
  [plCookie, fcCookie, saCookie] = [await login("fr_pl"), await login("fr_fc"), await login("fr_sa")];
});
beforeEach(async () => { await db.delete(botDraftsTable); });
after(async () => {
  botServices.storage = oldStorage;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close(); await pool.end();
});

test("the three field kinds get the normal greeting with all four types, not a «role recognised» notice", async () => {
  for (const who of [P1, F1, S1]) {
    await send(text("Salam"), who);
    const last = to(who).at(-1);
    const rows = (last.interactive?.action?.sections ?? []).flatMap((s: any) => s.rows).map((r: any) => r.title);
    assert.deepEqual(rows, ["Əraziyə giriş", "Ərazidən çıxış", "Giriş Bəyannaməsi", "Buraxılış aktı"], who);
  }
});

test("a release act of any of the three kinds goes straight to the managers and the panel: no approvers, his typed «Malı çıxaran» stays as typed", async () => {
  const first = await actBy(P1, {});
  const row = await rowOf(first.id);
  assert.deepEqual([row.approvalStage, row.approvals, row.document?.responsible, row.createdByNumberId], ["final", null, "Başqa Ad", await idOf(P1)]);
  for (const who of [M, T]) assert.equal(managerMessages(who, first.id).length, 1, who);
  await send(button(managerButtonId(first.id, "approved")), M);
  assert.equal((await rowOf(first.id)).status, "approved");
  const second = await actBy(P1, {});
  assert.equal((await rowOf(second.id)).status, "pending");
  const fromChief = await actBy(F1, {});
  const chief = await rowOf(fromChief.id);
  assert.deepEqual([chief.approvalStage, chief.createdByNumberId], ["final", await idOf(F1)]);
  // A creator without a Layihə Rəhbəri sends one too; nobody of the hierarchy is asked anything.
  const loose = await actBy(F0, {});
  assert.equal((await rowOf(loose.id)).approvalStage, "final");
  assert.equal(to(S1).filter((r) => bodyOf(r).includes("Məlumatlar qəbul edildi")).length, 0);
  // S1 makes two; the second is cancelled by a manager.
  await actBy(S1, {});
  const cancelled = await actBy(S1, {});
  await send(button(managerButtonId(cancelled.id, "cancelled")), M);
  assert.equal((await rowOf(cancelled.id)).status, "cancelled");
});

test("a declaration by a field creator goes straight to the final stage and the declarant is the name typed on the form", async () => {
  const sent = await makeDoc(F1, "declaration", { area: "blok a", responsible: "kimsə", obligation: true, organization: "Podratçı MMC", contactPhone: "+994 55 111 22 33", driverName: "sürücü ad", driverPhone: "+994 50 222 33 44", plate: "10 aa 123", items: ITEMS });
  const row = await rowOf(sent.id);
  assert.equal(row.approvalStage, "final");
  assert.equal(row.approvals, null);
  assert.equal(row.document?.responsible, "Kimsə"); // typed since the form of 28.11.2026 (the sender is often not the declarant)
  assert.equal(row.createdByNumberId, await idOf(F1));
  assert.equal(managerMessages(M, sent.id).length, 1);
});

test("«Mənim müraciətlərim»: each account sees only the requests made from its own number, with its own figures", async () => {
  const pl = (await call(plCookie, "/my/requests")).json, fc = (await call(fcCookie, "/my/requests")).json, sa = (await call(saCookie, "/my/requests")).json;
  // Made above: P1 two release acts (one approved, one waiting for the final decision); F1 one release act + one declaration; S1 two release acts (one of them cancelled).
  assert.deepEqual([pl.items.length, fc.items.length, sa.items.length], [2, 2, 2]);
  assert.deepEqual(pl.stats, { total: 2, pending: 1, approved: 1, cancelled: 0, entry: 0, exit: 0, declaration: 0, releaseAct: 2 });
  assert.deepEqual([fc.stats.total, fc.stats.declaration, fc.stats.releaseAct, fc.stats.pending], [2, 1, 1, 2]);
  assert.deepEqual([sa.stats.cancelled, sa.stats.total], [1, 2]);
  const mine = await idOf(F1);
  for (const r of await requestsOf()) assert.equal(fc.items.some((i: any) => i.id === r.id), r.createdByNumberId === mine);
  // Type filter narrows the list, never the figures.
  const onlyDecl = (await call(fcCookie, "/my/requests?type=declaration")).json;
  assert.deepEqual([onlyDecl.items.length, onlyDecl.stats.total], [1, 2]);
  const beyond = (await call(fcCookie, "/my/requests?type=declaration&page=2")).json;
  assert.deepEqual(beyond.items, []);
  assert.equal(beyond.total, 1);
  assert.deepEqual(beyond.stats, onlyDecl.stats);
  assert.equal((await call(fcCookie, "/my/requests?type=entry")).json.items.length, 0);
  assert.equal(sa.items[0].approvalStage, "final");
  // Dates: today includes everything, a past range nothing.
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baku" }).format(new Date());
  assert.equal((await call(fcCookie, `/my/requests?dateFrom=${day}&dateTo=${day}`)).json.items.length, 2);
  assert.equal((await call(fcCookie, "/my/requests?dateFrom=2020-01-01&dateTo=2020-01-02")).json.items.length, 0);
  assert.equal((await call(fcCookie, "/my/requests?dateFrom=2020-01-05&dateTo=2020-01-02")).status, 400);
  // Not in the panel's own lists, so a Layihə Rəhbəri does not automatically see subordinates' requests.
  assert.ok(!pl.items.some((i: any) => i.createdByNumberId === mine));
});

test("an account of another role has no «my requests»; an unlinked or wrongly linked field account gets a clear 409", async () => {
  assert.equal((await call(adminCookie, "/my/requests")).status, 403);
  await account("fr_loose", "site_chief");
  const loose = await login("fr_loose");
  assert.equal((await call(loose, "/my/requests")).status, 409);
  await db.update(usersTable).set({ botNumberId: await idOf(S2) }).where(eq(usersTable.username, "fr_loose")); // a storekeeper number on a Sahə Rəisi account
  assert.equal((await call(loose, "/my/requests")).status, 409);
  await db.delete(usersTable).where(eq(usersTable.username, "fr_loose"));
});

test("the photos of one's own request open, the photos of anybody else's do not", async () => {
  const sent = (await requestsOf()).find((r) => r.requestType === "declaration" && r.document?.responsible === "Kimsə")!;
  const [media] = await db.select().from(botMediaTable).where(eq(botMediaTable.requestId, sent.id));
  assert.ok(media);
  assert.equal((await call(fcCookie, `/bot/media/${media.id}`)).status, 200);
  assert.equal((await call(plCookie, `/bot/media/${media.id}`)).status, 403);
  assert.equal((await call(saCookie, `/bot/media/${media.id}`)).status, 403);
  assert.equal((await call(adminCookie, `/bot/media/${media.id}`)).status, 200);
});

test("everything else is closed to the three roles: panel screens, records, reports, users, bot numbers, settings, decisions", async () => {
  const gets = ["/records", "/records/on-site", "/dashboard/summary", "/dashboard/shift", "/reports/daily", "/reports/scale", "/reports/tv", "/vehicles", "/drivers", "/companies", "/products", "/projects",
    "/imports", "/import-rows", "/users", "/users/bot-numbers", "/bot/numbers", "/bot/status", "/bot/requests", "/bot/requests/count", "/bot/archive", "/settings", "/activity", "/devices",
    "/correction-requests", "/notices", "/cargo", "/warehouse/requests", "/hauling/status", "/scale/connection", "/system/scale-wipe", "/system/initial-reset"];
  for (const [who, cookie] of [["PL", plCookie], ["FC", fcCookie], ["SA", saCookie]] as const) {
    for (const path of gets) assert.equal((await call(cookie, path)).status, 403, `${who} GET ${path}`);
    const own = (await call(cookie, "/users/bot-numbers")).status;
    assert.equal(own, 403);
    const writes: [string, string, unknown][] = [["POST", "/users", { username: "xx_new", password: "secret1", role: "admin", firstName: "A", lastName: "B" }], ["POST", "/bot/numbers", {}], ["POST", "/records", {}],
      ["POST", "/bot/requests/1/decision", { status: "approved" }], ["PATCH", "/settings", {}], ["POST", "/notices", {}], ["POST", "/imports", {}], ["PATCH", "/users/1", { isActive: false }]];
    for (const [method, path, body] of writes) assert.equal((await call(cookie, path, { method, body: JSON.stringify(body) })).status, 403, `${who} ${method} ${path}`);
    const me = (await call(cookie, "/auth/me")).json;
    assert.deepEqual(me.permissions, ["myrequests.view"], who);
  }
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.username, "xx_new"))).length, 0);
  // The own-request detail uses the protected PDF endpoints. Test ownership
  // explicitly, rather than assuming the first request is someone else's.
  const all = await requestsOf();
  const ownNumberId = await idOf(P1), otherNumberId = await idOf(F1);
  const own = all.find(r => r.createdByNumberId === ownNumberId && r.requestType === "release_act");
  const other = all.find(r => r.createdByNumberId === otherNumberId && r.requestType === "declaration");
  assert.ok(own && other, "the fixture contains documents of two different owners");
  for (const suffix of ["pdf", "pdf-data"]) {
    const ownPath: string = `/bot/requests/${own.id}/${suffix}`;
    const otherPath: string = `/bot/requests/${other.id}/${suffix}`;
    const response = await call(plCookie, ownPath);
    assert.equal(response.status, 200, `own document: ${suffix}`);
    if (suffix === "pdf-data") {
      assert.equal(response.json.mimeType, "application/pdf");
      assert.equal(Buffer.from(response.json.base64, "base64").subarray(0, 5).toString(), "%PDF-");
    } else {
      assert.match(response.res.headers.get("content-type") ?? "", /^application\/pdf/);
    }
    assert.equal((await call(fcCookie, ownPath)).status, 403, `other owner: ${suffix}`);
    assert.equal((await call(plCookie, otherPath)).status, 403, `other document: ${suffix}`);
    assert.equal((await call(saCookie, otherPath)).status, 403, `third owner: ${suffix}`);
    assert.equal((await call("", ownPath)).status, 401, `no session: ${suffix}`);
  }
});

test("accounts: a field role needs ONE active number of its own kind that nobody else uses, linked by id; other roles have none; «Audit» is not given any more", async () => {
  const body = (extra: Record<string, unknown>) => ({ method: "POST", body: JSON.stringify({ username: "fr_new", password: "secret1", firstName: "Yeni", lastName: "İstifadəçi", ...extra }) });
  const f2 = await idOf(F2), s2 = await idOf(S2), fx = await idOf(FX);
  assert.equal((await call(adminCookie, "/users", body({ role: "site_chief" }))).status, 400); // no number
  assert.equal((await call(adminCookie, "/users", body({ role: "site_chief", botNumberId: s2 }))).status, 400); // a storekeeper number
  assert.equal((await call(adminCookie, "/users", body({ role: "site_chief", botNumberId: fx }))).status, 400); // switched off
  assert.equal((await call(adminCookie, "/users", body({ role: "site_chief", botNumberId: 999999 }))).status, 400);
  assert.equal((await call(adminCookie, "/users", body({ role: "admin", botNumberId: f2 }))).status, 400); // another role: no number
  assert.equal((await call(adminCookie, "/users", body({ role: "audit" }))).status, 400);
  assert.equal((await call(adminCookie, "/users", body({ role: "site_chief", botNumberId: await idOf(F1) }))).status, 409); // already used by fr_fc
  const ok = await call(adminCookie, "/users", body({ role: "site_chief", botNumberId: f2 }));
  assert.equal(ok.status, 201);
  assert.deepEqual([ok.json.botNumberId, ok.json.botNumberName, ok.json.role], [f2, "Sahə Rəisi İki", "site_chief"]);
  const dup = await call(adminCookie, "/users", { method: "POST", body: JSON.stringify({ username: "fr_new2", password: "secret1", firstName: "Yeni", lastName: "İki", role: "site_chief", botNumberId: f2 }) });
  assert.equal(dup.status, 409);
  // The picker lists the numbers with the account each belongs to.
  const list = (await call(adminCookie, "/users/bot-numbers")).json as any[];
  assert.equal(list.find((x) => x.id === f2).linkedUserId, ok.json.id);
  const p2id = await idOf(P2);
  assert.equal(list.find((x) => x.id === p2id).linkedUserId, null);
  assert.ok(!list.some((x) => x.kind === "department_head" || x.kind === "tech_admin"));
  // Changing the role away clears the link; a field role cannot be given without a number.
  // 25.11.2026: «Anbardar» without a number is the Mərkəzi anbar one (read-only there), so no number is no longer an error for him.
  assert.equal((await call(adminCookie, `/users/${ok.json.id}`, { method: "PATCH", body: JSON.stringify({ role: "site_storekeeper" }) })).status, 200);
  const moved = await call(adminCookie, `/users/${ok.json.id}`, { method: "PATCH", body: JSON.stringify({ role: "site_storekeeper", botNumberId: s2 }) });
  assert.deepEqual([moved.status, moved.json.botNumberId], [200, s2]);
  const away = await call(adminCookie, `/users/${ok.json.id}`, { method: "PATCH", body: JSON.stringify({ role: "manager" }) });
  assert.deepEqual([away.status, away.json.botNumberId], [200, null]);
  // The one-account-per-number rule also holds in the database itself.
  const f1id = await idOf(F1);
  await assert.rejects(() => db.update(usersTable).set({ botNumberId: f1id }).where(eq(usersTable.id, ok.json.id)));
  await db.delete(usersTable).where(eq(usersTable.id, ok.json.id));
});

test("the role list is the nine agreed names and the bot kinds are the seven; the labels are the same everywhere", async () => {
  const meta = (await call(adminCookie, "/meta")).json;
  const names = Object.fromEntries(meta.roles.map((r: any) => [r.key, r.label]));
  assert.deepEqual(
    ["super_admin", "admin", "op_excel", "op_1c", "manager", "top_manager", "project_manager", "site_chief", "site_storekeeper"].map((k) => names[k]),
    ["Super Admin", "Texniki Admin", "Qeydiyyat Operatoru", "Tərəzi Operatoru", "Rəhbər", "Üst Rəhbər", "Layihə Rəhbəri", "Sahə Rəisi", "Anbardar"],
  );
});

test("the start-up backfill ties older requests to their number by phone, only where the number is still unknown, and is safe to repeat", async () => {
  const [row] = await db.insert(botRequestsTable).values({
    number: 9001, kind: "entry", requestType: "regular", project: "A", material: "B", destination: "C", purpose: "D", plate: "10AA100", rawText: "",
    sender: { phone: `+${P2}`, firstName: "Layihə", lastName: "İkinci", position: "V", company: "Ş" }, sourceKind: "standard", status: "pending",
  } as any).returning();
  assert.equal(row!.createdByNumberId, null);
  assert.equal(await backfillRequestCreators(), 1);
  assert.equal((await rowOf(row!.id)).createdByNumberId, await idOf(P2));
  assert.equal(await backfillRequestCreators(), 0);
});
