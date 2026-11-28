/**
 * Bot stage timings (not a test; run by hand):
 *   cd artifacts/api-server && pnpm exec tsx bench/bot-stages.ts            # provider waits as below
 *   BENCH_FAST=1 pnpm exec tsx bench/bot-stages.ts                          # no provider waits: the application's own time
 * The four stages of one request, from the incoming message to the last message the user sees:
 *   1 first message → greeting     2 second photo → form link
 *   3 form saved → summary shown   4 «Əminəm» → acceptance (and the notice to the Departament Müdiri)
 * WhatsApp and object storage are in-memory stand-ins; every outgoing call waits a fixed time. Each stage is run
 * ROUNDS times and the median is printed. Works on both the old and the new transport (extra methods are optional).
 *   provider waits: media download 150 ms, storage write 40 ms, storage read 20 ms, send 120 ms, media upload 100 ms
 */
import { randomBytes } from "node:crypto";
import { prepareTestDatabase } from "@workspace/db/testing";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "botstages" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, botNumbersTable, botDraftsTable } = await import("@workspace/db");
const { eq } = await import("drizzle-orm");
const { botServices, processBotNotification } = await import("../src/lib/bot-intake");
const { botFormUrl } = await import("../src/lib/bot-form-token");
const { saveBotForm, loadBotForm } = await import("../src/lib/bot-form");

const FAST = process.env["BENCH_FAST"] === "1";
const w = (ms: number) => (FAST ? 0 : ms);
const DOWNLOAD_MS = w(150), STORE_MS = w(40), READ_MS = w(20), SEND_MS = w(120), UPLOAD_MS = w(100);
const ROUNDS = Number(process.env["BENCH_ROUNDS"] ?? 7);
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let lastSent = 0; // completion time of the latest outgoing message
const stamp = () => { lastSent = performance.now(); };
botServices.storage = {
  configured: () => true,
  put: async () => { await sleep(STORE_MS); },
  get: async () => { await sleep(READ_MS); return png; },
  remove: async () => undefined,
};
botServices.transport = {
  configured: () => true,
  send: async () => { await sleep(SEND_MS); stamp(); return "wamid.bench"; },
  download: async () => { await sleep(DOWNLOAD_MS); return png; },
  ...({
    upload: async () => { await sleep(UPLOAD_MS); return "media.bench"; },
    sendImage: async () => { await sleep(SEND_MS); stamp(); return "wamid.bench"; },
    businessNumber: async () => { await sleep(w(80)); return "15551847913"; },
  } as object),
} as typeof botServices.transport;

const USERS = ROUNDS + 1;
await db.insert(botNumbersTable).values([
  ...Array.from({ length: USERS }, (_, i) => ({
    phone: `+99450000${String(i).padStart(4, "0")}`, firstName: "Ad", lastName: `Soyad${i}`, position: "V", company: "Ş", kind: "standard" as const,
  })),
  { phone: "+994509999999", firstName: "Müdir", lastName: "Müdirov", position: "M", company: "Ş", kind: "department_head" as const, lastInboundAt: new Date(), phoneId: "10001" },
]);
let n = 0;
const from = (i: number) => `99450000${String(i).padStart(4, "0")}`;
const hook = (phone: string, content: Record<string, unknown>) => ({
  object: "whatsapp_business_account",
  entry: [{ changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "10001" }, messages: [{ from: phone, id: `bench-${++n}`, timestamp: "1", ...content }] } }] }],
});
const text = (body: string) => ({ type: "text", text: { body } });
const button = (id: string) => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id } } });
const image = { type: "image", image: { id: "photo", caption: "" } };
const origin = "http://bench.local";
const deliver = (i: number, content: Record<string, unknown>) => processBotNotification(hook(from(i), content), botServices, new Date(), { origin });
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

const stages: Record<string, number[]> = { "1 first message → greeting": [], "2 second photo → form link": [], "3 form saved → summary": [], "4 «Əminəm» → acceptance": [] };
const keys = Object.keys(stages);
async function stage(key: string, run: () => Promise<unknown>) {
  const t0 = performance.now();
  lastSent = 0;
  await run();
  stages[key]!.push((lastSent || performance.now()) - t0);
}
const answers = { project: "Layihə X", material: "Qum", plate: "99-AA-001", destination: "Sahə 2", purpose: "Dolğu" };
for (let i = 0; i < ROUNDS; i += 1) {
  await stage(keys[0]!, () => deliver(i, text("Salam")));
  await deliver(i, button("entry"));
  await deliver(i, image);
  await stage(keys[1]!, () => deliver(i, image));
  const [number] = await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, `+${from(i)}`));
  const [draft] = await db.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, number!.id));
  const token = botFormUrl(origin, number!.id, draft!.startedAt).split("/").pop()!;
  // The person opens the form and types for a while (the photos are handed to the provider meanwhile), unless BENCH_COLD=1.
  if (process.env["BENCH_COLD"] !== "1") { await loadBotForm(token); await sleep(FAST ? 20 : 600); }
  await stage(keys[2]!, () => saveBotForm(token, answers));
  const confirm = [...(await db.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, number!.id)))][0]!;
  await deliver(i, button(`done:confirm:${confirm.startedAt.getTime()}`));
  await stage(keys[3]!, () => deliver(i, button(`sure:final:${confirm.startedAt.getTime()}`)));
}
console.log(FAST ? "— no provider waits (the application's own time) —" : "— provider waits: download 150, store 40, read 20, send 120, upload 100 ms —");
for (const key of keys) console.log(`${key.padEnd(32)} median ${median(stages[key]!).toFixed(0).padStart(5)} ms  (min ${Math.min(...stages[key]!).toFixed(0)}, max ${Math.max(...stages[key]!).toFixed(0)})`);
await pool.end();
