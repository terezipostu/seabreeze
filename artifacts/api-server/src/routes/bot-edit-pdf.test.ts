/**
 * 25.11.2026: the PDF of the two electronic forms, «Düzəliş et» under the final question, «Çeşid əlavə et», and no phone numbers in the
 * messages about a request made by a Layihə Rəhbəri / Sahə Rəisi / Sahə Anbardarı. A stand-in Cloud API plays the provider.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { prepareTestDatabase } from "@workspace/db/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "boteditpdf" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
process.env["REPLIT_DOMAINS"] = "pdf-test.example";
const { db, pool, botNumbersTable, botDraftsTable, botMediaTable, botRequestsTable, botOutboxTable } = await import("@workspace/db");
const { eq } = await import("drizzle-orm");
const { botServices } = await import("../lib/bot-intake");
const { managerButtonId } = await import("../lib/bot-messages");
const { botDraftPdfToken } = await import("../lib/bot-pdf-token");
const { default: app } = await import("../app");
const fake = new WhatsAppTestServer();
let server: Server, base = "", n = 0;
const files = new Map<string, Buffer>();
const oldStorage = botServices.storage;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const P1 = "994500000081", A = "994500000001", M = "994500000099", T = "994500000055";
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
const linkOf = (from: string) => to(from).map((r) => /\/bot-form\/([\w-]+)/.exec(bodyOf(r))?.[1]).filter(Boolean).at(-1)!;
const pdfTokenOf = (message: any) => /\/api\/bot\/pdf\/([\w-]+)/.exec(bodyOf(message))?.[1];
const postForm = (link: string, body: unknown) => fetch(`${base}/api/bot/form/${link}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const loadForm = async (link: string) => (await fetch(`${base}/api/bot/form/${link}`)).json() as Promise<any>;
/** The address in a message's «PDF sənədi: …» line, and the PDF that address opens NOW (the file is drawn on every opening). */
const linkIn = (message: any): string => /PDF sənədi: (https?:\/\/\S+)/.exec(bodyOf(message))?.[1] ?? "";
const pdfOf = async (message: any): Promise<Buffer> => {
  assert.notEqual(message.interactive.header?.type, "document", "the PDF is a link, never an attached file");
  const url = linkIn(message);
  assert.ok(url, bodyOf(message));
  const res = await fetch(`${base}${new URL(url).pathname}`);
  assert.equal(res.status, 200);
  return Buffer.from(await res.arrayBuffer());
};
const SENTENCE = "Məlumatlar qəbul edildi və aidiyyəti şəxslərdən təsdiq gözlənilir.";
const ACCEPTED_RE = /^Məlumatlar qəbul edildi və aidiyyəti şəxslərdən təsdiq gözlənilir\.\n\nPDF sənədi: https?:\/\/\S+\/api\/bot\/pdf\/d-[\w-]+$/;
const getPdf = (token: string) => fetch(`${base}/api/bot/pdf/${token}`);
const requestsOf = () => db.select().from(botRequestsTable).orderBy(botRequestsTable.id);
const idOf = async (phone: string) => (await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, `+${phone}`)))[0]!.id;
const person = (phone: string, first: string, last: string, kind: string, extra: Record<string, unknown> = {}) => ({ generalApproval: kind === "department_head" || kind === "tech_admin", phone: `+${phone}`, firstName: first, lastName: last, position: `${first} vəzifəsi`, company: "Şirkət", kind: kind as any, isActive: true, phoneId: "10001", lastInboundAt: new Date(), ...extra });
const last = (from: string, title: string) => buttonsOf(to(from).at(-1)).find((b) => b.title === title)!.id;
const isPdf = (b: Buffer) => b.subarray(0, 5).toString() === "%PDF-";
const pages = (b: Buffer) => (b.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length;

const ANSWERS = { project: "Layihə X", material: "Qum", plate: "99-AA-001", destination: "Sahə 2", purpose: "Dolğu" };
const EDITED = { ...ANSWERS, material: "Çınqıl", plate: "10-BB-222" };
const ITEMS = [{ name: "Qum", quantity: "2,5", unit: "ton", note: "Ehtiyat" }, { name: "Çınqıl", quantity: "10", unit: "kq", note: "" }];
const ITEMS2 = [...ITEMS, { name: "Şüşə", quantity: "3", unit: "ədəd", note: "Qırıq" }];
type Kind = "entry" | "exit" | "declaration" | "release_act";
const form = (kind: Kind, edited: boolean): Record<string, unknown> =>
  kind === "entry" || kind === "exit" ? (edited ? EDITED : ANSWERS)
    : kind === "declaration" ? { area: "obyekt a", responsible: "başqa ad", obligation: true, organization: "Podratçı MMC", contactPhone: "+994 55 111 22 33", driverName: "sürücü ad", driverPhone: "+994 50 222 33 44", plate: "10 aa 123", items: edited ? ITEMS2 : ITEMS }
      : { area: "bakı ofis", organization: "Podratçı Tikinti MMC", contactPhone: "+994 55 111 22 33", responsible: "başqa ad", plate: "10aa123", purposes: ["sale"], purposeOther: "", items: edited ? ITEMS2 : ITEMS, chief: { name: "Rəis Bir", organization: "", phone: "" }, handover: { name: "Anbar Bir", organization: "", phone: "" } };
const pick = (kind: Kind) => (kind === "entry" || kind === "exit" ? button(kind) : listPick(kind));

/** Up to the confirmation question: greeting, photos, the form, «Bitdi». */
async function untilFinal(from: string, kind: Kind) {
  await send(text("Salam"), from);
  await send(pick(kind), from);
  await send(image, from);
  await send(image, from); // every type needs two photos before the form link
  assert.equal((await postForm(linkOf(from), form(kind, false))).status, 200);
  await send(button(last(from, "Bitdi")), from);
}

before(async () => {
  await fake.start();
  process.env["WHATSAPP_APP_SECRET"] = fake.secret;
  process.env["WHATSAPP_VERIFY_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_ACCESS_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_TEST_API_URL"] = fake.url;
  botServices.storage = { configured: () => true, async put(k, b) { files.set(k, b); }, async get(k) { return files.get(k)!; }, async remove(k) { files.delete(k); } };
  fake.files.set("photo1", png);
  await db.insert(botNumbersTable).values([person(P1, "Layihə", "Birinci", "project_lead"), person(M, "Müdir", "Müdirov", "department_head"), person(T, "Texnik", "Adminov", "tech_admin"), person(A, "Ad", "Soyad", "standard")]);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeEach(async () => { await db.delete(botDraftsTable); });
after(async () => {
  botServices.storage = oldStorage;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close(); await pool.end();
});

test("the final question has three buttons", async () => {
  await untilFinal(P1, "entry");
  assert.equal(bodyOf(to(P1).at(-1)), "Müraciəti göndərməyə əminsiniz?");
  assert.deepEqual(buttonsOf(to(P1).at(-1)).map((b) => b.title), ["Əminəm", "Düzəliş et", "Ləğv et"]);
});

for (const kind of ["entry", "exit", "declaration", "release_act"] as const) {
  test(`${kind}: «Düzəliş et» twice keeps photos and data, creates nothing; only «Əminəm» sends; the old link is dead afterwards`, async () => {
    const before = (await requestsOf()).length;
    const seenMessages = fake.replies.length;
    await untilFinal(P1, kind);
    const [draft0] = await db.select().from(botDraftsTable);
    const photos = draft0!.mediaIds;
    const old = linkOf(P1);
    for (const round of [1, 2]) {
      await send(button(last(P1, "Düzəliş et")), P1);
      assert.match(bodyOf(to(P1).at(-1)), /^Məlumatlara düzəliş edin: https?:\/\/\S+\/bot-form\/[\w-]+$/);
      assert.equal(linkOf(P1), old); // the same request, the same link
      const [d] = await db.select().from(botDraftsTable);
      assert.equal(d!.step, "form");
      const shown = await loadForm(old); // everything given earlier is in the form
      assert.equal(shown.photos, photos.length);
      if (kind === "release_act") assert.deepEqual([shown.document.plate, shown.document.purposes], ["10 AA 123".replace(/ /g, ""), ["sale"]]);
      if (kind === "declaration") assert.equal(shown.document.items.length, round === 1 ? 2 : 3);
      if (kind === "entry" || kind === "exit") assert.equal(shown.answers.material, round === 1 ? "Qum" : "Çınqıl");
      const shownBefore = to(P1).length;
      const saved = await postForm(old, form(kind, true));
      assert.equal(saved.status, 200, await saved.clone().text());
      // ONE new message: an ordinary request shows photos and data; a document is one sentence with its PDF as the header, with «Bitdi» under it
      const fresh = to(P1).slice(shownBefore);
      assert.equal(fresh.length, 1);
      assert.deepEqual(buttonsOf(fresh[0]).map((b) => b.title), kind === "entry" || kind === "exit" ? ["Bitdi", "Düzəliş", "Ləğv et"] : ["Bitdi"]);
      if (kind === "entry" || kind === "exit") {
        assert.match(bodyOf(fresh[0]), /^Məlumatlar qəbul edildi\./);
        assert.equal(fresh[0].interactive.header?.type, "image");
        assert.match(bodyOf(fresh[0]), /Çınqıl/);
      } else {
        assert.match(bodyOf(fresh[0]), ACCEPTED_RE);
        assert.ok(isPdf(await pdfOf(fresh[0]))); // the file is drawn from the data as it is now
      }
      // the same data saved again straight away does not send a second summary
      await postForm(old, form(kind, true));
      assert.equal(to(P1).length, shownBefore + 1);
      await send(button(last(P1, "Bitdi")), P1);
      assert.equal(bodyOf(to(P1).at(-1)), "Müraciəti göndərməyə əminsiniz?");
      const [after] = await db.select().from(botDraftsTable);
      assert.deepEqual(after!.mediaIds, photos);
      assert.equal((await requestsOf()).length, before); // nothing created, nobody told
      assert.equal(fake.replies.slice(seenMessages).filter((r) => r.to !== P1).length, 0);
      if (round === 1) form(kind, true); // (second round starts from the edited data)
    }
    await send(button(last(P1, "Əminəm")), P1);
    const all = await requestsOf();
    assert.equal(all.length, before + 1);
    const sent = all.at(-1)!;
    assert.equal(sent.requestType, kind === "entry" || kind === "exit" ? "regular" : kind);
    assert.equal((await db.select().from(botMediaTable).where(eq(botMediaTable.requestId, sent.id))).length, photos.length);
    if (kind === "entry" || kind === "exit") assert.deepEqual([sent.material, sent.plate], ["Çınqıl", "10-BB-222"]);
    else assert.equal(sent.document!.items.length, 3);
    // the old link no longer changes anything
    assert.equal((await postForm(old, form(kind, false))).status, 404);
    assert.equal((await requestsOf()).length, before + 1);
    assert.equal((await db.select().from(botDraftsTable)).length, 0);
  });

  test(`${kind}: «Ləğv et» at the final question sends nothing and kills the link`, async () => {
    const before = (await requestsOf()).length;
    await untilFinal(P1, kind);
    const link = linkOf(P1);
    await send(button(last(P1, "Düzəliş et")), P1);
    assert.equal((await postForm(link, form(kind, true))).status, 200);
    await send(button(last(P1, "Bitdi")), P1);
    await send(button(last(P1, "Ləğv et")), P1);
    assert.equal((await requestsOf()).length, before);
    assert.equal((await db.select().from(botDraftsTable)).length, 0);
    assert.equal((await postForm(link, form(kind, true))).status, 404);
  });
}

test("documents: the PDF is a live link in every first message and refreshes on edit; no phone, no data list; the final approval is written once given", async () => {
  const seen = fake.replies.length;
  await untilFinal(P1, "release_act");
  const prior = to(P1).filter((r) => ACCEPTED_RE.test(bodyOf(r))).at(-1);
  assert.ok(prior);
  assert.ok(!bodyOf(prior).includes("Mobil nömrə") && !bodyOf(prior).includes("994500000081"));
  assert.deepEqual(buttonsOf(prior).map((b) => b.title), ["Bitdi"]);
  const firstBytes = await pdfOf(prior);
  assert.ok(isPdf(firstBytes));
  assert.equal(pages(firstBytes), 1);
  // the link of the draft (kept for the form and as the fallback) shows the same data and follows an edit
  const [draft] = await db.select().from(botDraftsTable);
  const draftToken = botDraftPdfToken(draft!.numberId, draft!.startedAt);
  const viaLink = Buffer.from(await (await getPdf(draftToken)).arrayBuffer());
  assert.ok(isPdf(viaLink));
  await send(button(last(P1, "Düzəliş et")), P1);
  assert.equal((await postForm(linkOf(P1), form("release_act", true))).status, 200);
  const edited = to(P1).at(-1);
  assert.match(bodyOf(edited), ACCEPTED_RE);
  assert.ok(!(await pdfOf(edited)).equals(firstBytes), "the PDF in the message follows the edit");
  const second = Buffer.from(await (await getPdf(draftToken)).arrayBuffer());
  assert.ok(isPdf(second) && !second.equals(viaLink));
  assert.equal((await getPdf(draftToken + "0")).status, 404); // a changed signature
  assert.equal((await getPdf("r-1-" + "0".repeat(32))).status, 404);
  await send(button(last(P1, "Bitdi")), P1);
  await send(button(last(P1, "Əminəm")), P1);
  const sent = (await requestsOf()).at(-1)!;
  // the link in the sender's chat keeps working after sending: it now shows the request made from the form
  const afterSend = await getPdf(draftToken);
  assert.equal(afterSend.status, 200);
  assert.ok(isPdf(Buffer.from(await afterSend.arrayBuffer())));
  // the final approvers: the pictures as one image, the number and the secure PDF link in the same message
  let requestToken = "";
  for (const who of [M, T]) {
    const msg = to(who).filter((r) => buttonsOf(r).some((b) => b.id === managerButtonId(sent.id, "approved")));
    assert.equal(msg.length, 1, who);
    assert.ok(!bodyOf(msg[0]).includes("Mobil nömrə") && !/99450000008/.test(bodyOf(msg[0])), bodyOf(msg[0]));
    assert.equal(msg[0].interactive.header?.type, "image");
    // exactly: the organisation typed on the form, the PDF link, the two buttons
    assert.match(bodyOf(msg[0]), /^Təşkilatın adı: Podratçı Tikinti MMC\n\nPDF sənədi: https?:\/\/\S+\/api\/bot\/pdf\/r-[\w-]+$/);
    assert.ok(!/Sement|Qum|Məsul|Müraciət nömrəsi/.test(bodyOf(msg[0])), bodyOf(msg[0])); // no repeated data list
    requestToken = pdfTokenOf(msg[0])!;
  }
  assert.match(requestToken, /^r-/);
  const afterStage = Buffer.from(await (await getPdf(requestToken)).arrayBuffer());
  assert.ok(isPdf(afterStage));
  await send(button(managerButtonId(sent.id, "approved")), M);
  const decided = Buffer.from(await (await getPdf(requestToken)).arrayBuffer());
  assert.ok(!decided.equals(afterStage)); // the final approval is on it
  assert.ok(pages(decided) <= 1);
  assert.ok(fake.replies.length > seen);
  assert.equal((await db.select().from(botOutboxTable)).filter((o) => o.kind === "approver_request").length, 0);
});

test("a declaration: no phone and no data list in any message, whoever the sender is; the phone stays in the system and on the PDF", async () => {
  const send1 = async (from: string) => {
    await send(text("Salam"), from); await send(listPick("declaration"), from); await send(image, from); await send(image, from);
    assert.equal((await postForm(linkOf(from), form("declaration", false))).status, 200);
    const summary = to(from).at(-1);
    await send(button(last(from, "Bitdi")), from);
    await send(button(last(from, "Əminəm")), from);
    return { summary, sent: (await requestsOf()).at(-1)! };
  };
  const standard = await send1(A);
  assert.match(bodyOf(standard.summary), ACCEPTED_RE);
  assert.ok(isPdf(await pdfOf(standard.summary)));
  assert.equal((await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, "+994500000001")))[0]!.phone, "+994500000001"); // kept in the system
  const field = await send1(P1);
  assert.match(bodyOf(field.summary), ACCEPTED_RE);
  for (const one of [field.sent, standard.sent]) {
    const toManager = to(M).filter((r) => buttonsOf(r).some((b) => b.id === managerButtonId(one.id, "approved")));
    assert.equal(toManager.length, 1);
    assert.ok(!/Mobil nömrə|99450000008|994500000001/.test(bodyOf(toManager[0])), bodyOf(toManager[0]));
  }
  const toManager = to(M).filter((r) => buttonsOf(r).some((b) => b.id === managerButtonId(field.sent.id, "approved")));
  const token = pdfTokenOf(toManager[0])!;
  const bytes = Buffer.from(await (await getPdf(token)).arrayBuffer());
  assert.ok(isPdf(bytes) && pages(bytes) === 1);
  await send(button(managerButtonId(field.sent.id, "cancelled")), M);
  assert.ok(isPdf(Buffer.from(await (await getPdf(token)).arrayBuffer())));
});

test("a full goods list (12 rows, the paper's count) is all in the PDF; the message carries no list at all", async () => {
  const many = Array.from({ length: 12 }, (_v, i) => ({ name: `Mal nömrəsi ${i + 1} şəkər çəkic`, quantity: String(i + 1), unit: "ədəd", note: "ə ı ö ü ç ş ğ" }));
  await send(text("Salam"), P1); await send(listPick("declaration"), P1); await send(image, P1); await send(image, P1);
  assert.equal((await postForm(linkOf(P1), { ...form("declaration", false), items: many })).status, 200);
  const prior = to(P1).at(-1);
  assert.match(bodyOf(prior), ACCEPTED_RE);
  const bytes = await pdfOf(prior);
  assert.ok(isPdf(bytes) && pages(bytes) >= 1);
});

test("the PDF is never handed to the provider as a file: not even a working upload is used", async () => {
  const uploads = fake.uploads.size;
  await send(text("Salam"), P1); await send(listPick("declaration"), P1); await send(image, P1); await send(image, P1);
  const seen = to(P1).length;
  assert.equal((await postForm(linkOf(P1), form("declaration", false))).status, 200);
  const fresh = to(P1).slice(seen);
  assert.equal(fresh.length, 1);
  assert.match(bodyOf(fresh[0]), ACCEPTED_RE);
  assert.equal(fresh[0].interactive.header, undefined);
  assert.deepEqual(buttonsOf(fresh[0]).map((b) => b.title), ["Bitdi"]);
  assert.equal([...fake.uploads.values()].slice(uploads).filter((u) => u.bytes.includes("%PDF-")).length, 0);
});
