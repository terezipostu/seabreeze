/**
 * Bot latency bench (not a test; run by hand):
 *   cd artifacts/api-server && pnpm exec tsx src/bench/bot-latency.ts
 *
 * WhatsApp and object storage are replaced by in-memory stand-ins that wait a fixed time, so what is left
 * over after taking those waits away is what the application itself spends (database work, locks, code).
 * The same incoming messages are used for every version of the bot flow.
 *   provider waits: media download 150 ms, object-storage write 40 ms, outgoing message 120 ms
 */
import { randomBytes } from "node:crypto";
import { prepareTestDatabase } from "@workspace/db/testing";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "botbench" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, botNumbersTable } = await import("@workspace/db");
const { botServices, processBotNotification } = await import("../src/lib/bot-intake");

const DOWNLOAD_MS = 150, STORE_MS = 40, SEND_MS = 120;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let provider = 0; // total time spent inside the stand-ins (summed over concurrent calls)
const timed = async <T>(ms: number, value: () => T): Promise<T> => {
  const t0 = performance.now();
  await sleep(ms);
  provider += performance.now() - t0;
  return value();
};
botServices.storage = {
  configured: () => true,
  put: (_k, _b) => timed(STORE_MS, () => undefined),
  get: async () => png,
  remove: async () => undefined,
};
botServices.transport = {
  configured: () => true,
  send: () => timed(SEND_MS, () => undefined),
  download: () => timed(DOWNLOAD_MS, () => png),
};

const USERS = Number(process.env["BENCH_USERS"] ?? 10);
await db.insert(botNumbersTable).values(
  Array.from({ length: USERS + 1 }, (_, i) => ({
    phone: `+99450000${String(i).padStart(4, "0")}`, firstName: "Ad", lastName: `Soyad${i}`, position: "V", company: "Ş", kind: "standard" as const,
  })),
);
let n = 0;
const from = (i: number) => `99450000${String(i).padStart(4, "0")}`;
const hook = (i: number, content: Record<string, unknown>) => ({
  object: "whatsapp_business_account",
  entry: [{ changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "10001" }, messages: [{ from: from(i), id: `bench-${++n}`, timestamp: "1", ...content }] } }] }],
});
const text = (body: string) => ({ type: "text", text: { body } });
const button = (id: string) => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id } } });
const image = { type: "image", image: { id: "photo", caption: "" } };
const origin = "http://bench.local";
const deliver = (i: number, content: Record<string, unknown>) => processBotNotification(hook(i, content), botServices, new Date(), { origin });

async function single(label: string, i: number, content: Record<string, unknown>) {
  provider = 0;
  const t0 = performance.now();
  await deliver(i, content);
  const total = performance.now() - t0;
  console.log(`${label.padEnd(34)} total ${total.toFixed(0).padStart(5)} ms | provider ${provider.toFixed(0).padStart(4)} ms | app ${(total - provider).toFixed(0).padStart(4)} ms`);
}

console.log("— one message at a time (user 0) —");
await single("greeting («Salam»)", 0, text("Salam"));
await single("kind button", 0, button("entry"));
await single("photo 1", 0, image);
await single("photo 2", 0, image);

console.log("— two photos of one user at the same moment (user 1) —");
await deliver(1, text("Salam")); await deliver(1, button("entry"));
{
  const t0 = performance.now();
  await Promise.all([deliver(1, image), deliver(1, image)]);
  const wall = performance.now() - t0;
  console.log(`2 photos, same user               wall  ${wall.toFixed(0).padStart(5)} ms (floor with fully parallel provider waits: ${DOWNLOAD_MS + STORE_MS + SEND_MS} ms)`);
}

console.log(`— ${USERS - 2} users, each sending one photo at the same moment —`);
for (let i = 2; i < USERS; i += 1) { await deliver(i, text("Salam")); await deliver(i, button("entry")); }
{
  const t0 = performance.now();
  await Promise.all(Array.from({ length: USERS - 2 }, (_, k) => deliver(k + 2, image)));
  const wall = performance.now() - t0;
  console.log(`${USERS - 2} users, 1 photo each            wall  ${wall.toFixed(0).padStart(5)} ms (floor: ${DOWNLOAD_MS + STORE_MS + SEND_MS} ms)`);
}

await pool.end();
