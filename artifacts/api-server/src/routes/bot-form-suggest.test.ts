/**
 * The suggestion lists of the electronic forms («Malın götürüldüyü ərazi», «Malın adı», «Ölçü vahidi»):
 *  - they open only with the form's own live link
 *  - the company's starting lists are there: 25 areas, 30 goods, 10 units; filling them twice adds nothing
 *  - letters typed narrow the list without any search button (matches anywhere, names that BEGIN with the letters first,
 *    capitals and the Azerbaijani letters do not matter); units are found by name or by short writing and give the short writing
 *  - a goods name or unit written on a SENT form joins the list once; the area list never grows from forms
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { prepareTestDatabase } from "@workspace/db/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "formsuggest" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, botNumbersTable, botFormAreasTable, botFormItemsTable, botFormUnitsTable } = await import("@workspace/db");
const { botServices } = await import("../lib/bot-intake");
const { forgetFormSuggestions } = await import("../lib/bot-form-suggest");
const { ensureFormLists, rememberFormValues, FORM_AREAS, FORM_ITEMS, FORM_UNITS } = await import("../lib/form-lists");
const { default: app } = await import("../app");
const fake = new WhatsAppTestServer();
let server: Server, base = "", n = 0;
const oldStorage = botServices.storage;
const files = new Map<string, Buffer>();
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const A = "994500000001";
const text = (body: string) => ({ type: "text", text: { body } });
const listPick = (id: string) => ({ type: "interactive", interactive: { type: "list_reply", list_reply: { id } } });
const image = { type: "image", image: { id: "photo1", caption: "" } };
async function send(content: Record<string, unknown>, from: string) {
  const response = await fake.notify(`${base}/api/bot/webhook`, fake.envelope(from, `msg-${++n}`, content));
  assert.equal(response.status, 200, await response.text());
}
const bodyOf = (r: any): string => r?.text?.body ?? r?.interactive?.body?.text ?? "";
const linkOf = (from: string) => fake.replies.filter((r) => r.to === from).map((r) => /\/bot-form\/([\w-]+)/.exec(bodyOf(r))?.[1]).filter(Boolean).at(-1)!;
const suggest = async (link: string, field: string, q = "") => {
  const res = await fetch(`${base}/api/bot/form/${link}/suggest/${field}?q=${encodeURIComponent(q)}`);
  const body = await res.json() as { value: string; label: string }[];
  return { status: res.status, list: Array.isArray(body) ? body.map((o) => o.label) : body, values: Array.isArray(body) ? body.map((o) => o.value) : [] };
};
let link = "";

before(async () => {
  await fake.start();
  process.env["WHATSAPP_APP_SECRET"] = fake.secret;
  process.env["WHATSAPP_VERIFY_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_ACCESS_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_TEST_API_URL"] = fake.url;
  botServices.storage = { configured: () => true, async put(k, b) { files.set(k, b); }, async get(k) { return files.get(k)!; }, async remove(k) { files.delete(k); } };
  fake.files.set("photo1", png);
  await db.insert(botNumbersTable).values({ phone: `+${A}`, firstName: "Ad", lastName: "Soyad", position: "Vəzifə", company: "Şirkət", kind: "standard", isActive: true, phoneId: "10001", lastInboundAt: new Date() });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await send(text("Salam"), A); await send(listPick("release_act"), A); await send(image, A); await send(image, A);
  link = linkOf(A);
  assert.ok(link);
});
after(async () => {
  botServices.storage = oldStorage;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close(); await pool.end();
});

test("the starting lists hold the company's 25 areas, 30 goods and 10 units, once, however often they are filled", async () => {
  assert.deepEqual(await suggest(link, "area", "").then((r) => r.list), []); // nothing before the lists are filled
  await ensureFormLists();
  await ensureFormLists();
  forgetFormSuggestions();
  assert.equal(FORM_AREAS.length, 25);
  assert.equal(FORM_ITEMS.length, 30);
  assert.equal(FORM_UNITS.length, 10);
  assert.equal((await db.select().from(botFormAreasTable)).length, 25);
  assert.equal((await db.select().from(botFormItemsTable)).length, 30);
  assert.equal((await db.select().from(botFormUnitsTable)).length, 10);
  assert.equal((await suggest(link, "area")).list.length, 25);
  assert.equal((await suggest(link, "item")).list.length, 30);
  assert.equal((await suggest(link, "unit")).list.length, 10);
});

test("«park» finds the six areas, the ones that begin with it first; capitals and the Azerbaijani letters do not matter", async () => {
  const expected = ["PARK RESİDENCE 3", "PARK RESİDENCE 4", "PARK RESİDENCE 5", "PARKİNG 2", "PARKİNG 3", "SKY PARK"];
  for (const typed of ["Park", "park", "PARK", "pArk"]) assert.deepEqual((await suggest(link, "area", typed)).list, expected, typed);
  assert.deepEqual((await suggest(link, "area", "parking")).list, ["PARKİNG 2", "PARKİNG 3"]); // i for İ
  assert.deepEqual((await suggest(link, "area", "PARKING")).list, ["PARKİNG 2", "PARKİNG 3"]); // capital I for İ
  assert.deepEqual((await suggest(link, "area", "rixos")).list, ["RİXOS HOTEL", "RİXOS VİLLAS"]);
  assert.deepEqual((await suggest(link, "area", "ag seher")).list, ["SATIŞ OFİSİ (AĞ ŞƏHƏR)"]);
  assert.deepEqual((await suggest(link, "area", "yoxdur")).list, []);
  // the area is stored as the company wrote it
  assert.deepEqual((await suggest(link, "area", "satış ofisi (nizami")).values, ["SATIŞ OFİSİ (Nizami küç.156-158)"]);
});

test("goods: the first letters find them, 'cinqil' finds «Çınqıl»", async () => {
  assert.deepEqual((await suggest(link, "item", "sem")).list, ["Sement"]);
  assert.deepEqual((await suggest(link, "item", "cinqil")).list, ["Çınqıl"]);
  assert.deepEqual((await suggest(link, "item", "ARM")).list, ["Armatur"]);
  assert.deepEqual((await suggest(link, "item", "boru")).list, ["Metal boru", "PVC boru"]);
});

test("units: found by name or by short writing, and the short writing goes into the field; the list keeps the company's order", async () => {
  assert.deepEqual((await suggest(link, "unit")).values, ["ədəd", "kq", "ton", "m", "m²", "m³", "l", "kisə", "rulon", "dəst"]);
  assert.deepEqual((await suggest(link, "unit", "kilo")).values, ["kq"]);
  assert.deepEqual((await suggest(link, "unit", "kq")).values, ["kq"]);
  assert.deepEqual((await suggest(link, "unit", "kvadrat")).values, ["m²"]);
  assert.deepEqual((await suggest(link, "unit", "m³")).values, ["m³"]);
  assert.deepEqual((await suggest(link, "unit", "kub")).list, ["Kubmetr (m³)"]);
  assert.deepEqual((await suggest(link, "unit", "ton")).list, ["Ton"]);
});

test("a sent form adds a new goods name and a new unit once, never an old one in other capitals, and never an area", async () => {
  const doc = { area: "Başqa Yer", responsible: "A B", purposes: [], purposeOther: "", obligationAcceptedAt: null, items: [
    { name: "SEMENT", quantity: 1, unit: "KQ", note: "" }, { name: "Gil", quantity: 2, unit: "Palet", note: "" }, { name: "gil", quantity: 3, unit: "palet", note: "" },
  ] } as any;
  await db.transaction((tx) => rememberFormValues(tx as any, doc));
  await db.transaction((tx) => rememberFormValues(tx as any, doc));
  forgetFormSuggestions();
  assert.equal((await db.select().from(botFormItemsTable)).length, 31);
  assert.equal((await db.select().from(botFormUnitsTable)).length, 11);
  assert.deepEqual((await suggest(link, "item", "gil")).list, ["Gil"]);
  assert.deepEqual((await suggest(link, "unit", "pal")).values, ["Palet"]);
  assert.equal((await db.select().from(botFormAreasTable)).length, 25);
});

test("a wrong or dead link and an unknown list are refused", async () => {
  assert.equal((await suggest("bad-token", "area")).status, 404);
  assert.equal((await suggest(link, "nothing")).status, 404);
  assert.equal((await suggest(link + "0", "area")).status, 404);
});
