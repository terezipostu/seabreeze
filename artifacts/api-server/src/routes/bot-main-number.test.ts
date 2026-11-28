/**
 * One business number only (27.11.2026): messages that arrive on another number are ignored, everything goes out from the main number,
 * and every stored contact is moved to it. Played through the real webhook with a fake WhatsApp server.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { prepareTestDatabase } from "@workspace/db/testing";
import { WhatsAppTestServer } from "../test/whatsapp-server";
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "botmainnumber" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, botNumbersTable } = await import("@workspace/db");
const { eq } = await import("drizzle-orm");
const { botServices } = await import("../lib/bot-intake");
const { moveContactsToMainNumber } = await import("../lib/bot-phone");
const { default: app } = await import("../app");
const fake = new WhatsAppTestServer();
let server: Server, base = "", n = 0;
const MAIN = "20001", OLD = "10001", A = "994500000201", B = "994500000202";
const text = (body: string) => ({ type: "text", text: { body } });
async function send(from: string, phoneId: string) {
  const envelope = fake.envelope(from, `mn-${++n}`, text("Salam")) as any;
  envelope.entry[0].changes[0].value.metadata.phone_number_id = phoneId;
  const response = await fake.notify(`${base}/api/bot/webhook`, envelope);
  assert.equal(response.status, 200, await response.text());
}

before(async () => {
  await fake.start();
  process.env["WHATSAPP_APP_SECRET"] = fake.secret;
  process.env["WHATSAPP_VERIFY_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_ACCESS_TOKEN"] = randomBytes(24).toString("hex");
  process.env["WHATSAPP_TEST_API_URL"] = fake.url;
  process.env["PUBLIC_APP_URL"] = "https://example.test";
  process.env["WHATSAPP_TEST_MAIN_PHONE_ID"] = MAIN;
  const row = (phone: string, name: string, phoneId: string | null) => ({ phone: `+${phone}`, firstName: name, lastName: "Test", position: "V", company: "SeaBreeze", kind: "request" as const, isActive: true, phoneId });
  await db.insert(botNumbersTable).values([row(A, "Bir", OLD), row(B, "İki", null)]);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  delete process.env["WHATSAPP_TEST_MAIN_PHONE_ID"];
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close(); await pool.end();
});

test("a message that arrives on the old number is ignored: no reply, nothing recorded", async () => {
  const before = fake.replies.length;
  await send(A, OLD);
  assert.equal(fake.replies.length, before);
  const [row] = await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, `+${A}`));
  assert.equal(row!.lastInboundAt, null);
});

test("start-up moves every contact to the main number, and a second run changes nothing", async () => {
  assert.deepEqual(await moveContactsToMainNumber(), { moved: 2 });
  const rows = await db.select().from(botNumbersTable);
  assert.ok(rows.every((r) => r.phoneId === MAIN));
  assert.deepEqual(await moveContactsToMainNumber(), { moved: 0 });
});

test("a message on the main number is answered, and the answer goes out from the main number", async () => {
  const before = fake.replies.length;
  await send(A, MAIN);
  await botServices.transport.send(OLD, `+${A}`, { text: "yoxlama" }); // even a stale id is replaced
  assert.ok(fake.replies.length > before);
  assert.ok(fake.paths.every((path) => !path.startsWith(`/${OLD}/`)), "nothing is sent through the old number");
  assert.ok(fake.paths.some((path) => path.startsWith(`/${MAIN}/`)));
});
