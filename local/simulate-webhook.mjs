// Local bot test WITHOUT touching Meta's webhook settings (the live Replit bot keeps running).
//   node local/simulate-webhook.mjs verify                     -> checks the tunnel address + verify token (what Meta does when you save a webhook)
//   node local/simulate-webhook.mjs send +994XXXXXXXXX "Salam"  -> delivers a signed message "from" that number to the local server
//   node local/simulate-webhook.mjs send +994XXXXXXXXX "Salam" --tunnel  -> same, but through PUBLIC_APP_URL (the full public path)
// The number must be registered in the local panel (Bot nömrələri). The bot's answer is sent for real through WhatsApp to that number.
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(root, ".env");
const fromFile = {};
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith("#")) continue;
    fromFile[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}
const env = { ...process.env, ...fromFile };
const args = process.argv.slice(2);
const viaTunnel = args.includes("--tunnel");
const [mode, phoneArg, ...rest] = args.filter((a) => a !== "--tunnel");
const local = `http://127.0.0.1:${env.API_PORT || "8080"}`;
const base = viaTunnel ? (env.PUBLIC_APP_URL || "").replace(/\/$/, "") : local;
const url = `${base}/api/bot/webhook`;

function fail(text) { console.error(text); process.exit(1); }

if (mode === "verify") {
  if (!env.WHATSAPP_VERIFY_TOKEN) fail(".env faylında WHATSAPP_VERIFY_TOKEN yoxdur.");
  const publicBase = (env.PUBLIC_APP_URL || "").replace(/\/$/, "");
  if (!publicBase) fail(".env faylında PUBLIC_APP_URL yoxdur (tunel ünvanı).");
  const challenge = String(Math.floor(Math.random() * 1e9));
  const q = `hub.mode=subscribe&hub.verify_token=${encodeURIComponent(env.WHATSAPP_VERIFY_TOKEN)}&hub.challenge=${challenge}`;
  const res = await fetch(`${publicBase}/api/bot/webhook?${q}`).catch((e) => fail(`Tunel ünvanına qoşulmaq olmadı: ${e.message}`));
  const body = await res.text();
  if (res.status === 200 && body === challenge) console.log("OK: tunel ünvanı serverə çatır və təsdiq sözü düzgündür (Meta-nın yoxlaması keçərdi).");
  else fail(`XƏTA: cavab ${res.status}. Tunel açıqdırmı, server işləyirmi, WHATSAPP_VERIFY_TOKEN düzgündürmü?`);
  process.exit(0);
}

if (mode !== "send" || !/^\+?[1-9]\d{7,14}$/.test(phoneArg || "") || !rest.length) {
  fail('İstifadə: node local/simulate-webhook.mjs verify  |  node local/simulate-webhook.mjs send +994XXXXXXXXX "mətn" [--tunnel]');
}
for (const key of ["WHATSAPP_APP_SECRET", "WHATSAPP_PHONE_NUMBER_ID"]) if (!env[key]) fail(`.env faylında ${key} yoxdur.`);
if (viaTunnel && !base) fail(".env faylında PUBLIC_APP_URL yoxdur.");

const from = phoneArg.replace(/^\+/, "");
const payload = {
  object: "whatsapp_business_account",
  entry: [{
    id: "SIMULATED",
    changes: [{
      field: "messages",
      value: {
        messaging_product: "whatsapp",
        metadata: { display_phone_number: "SIM", phone_number_id: env.WHATSAPP_PHONE_NUMBER_ID },
        contacts: [{ profile: { name: "Test" }, wa_id: from }],
        messages: [{ from, id: `wamid.SIM${randomUUID().replace(/-/g, "")}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: rest.join(" ") } }],
      },
    }],
  }],
};
const raw = JSON.stringify(payload);
const signature = `sha256=${createHmac("sha256", env.WHATSAPP_APP_SECRET).update(raw).digest("hex")}`;
const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signature }, body: raw })
  .catch((e) => fail(`Serverə qoşulmaq olmadı (${url}): ${e.message}`));
console.log(`Cavab: ${res.status} ${res.status === 200 ? "(mesaj qəbul edildi, botun cavabı WhatsApp-a göndərilir)" : await res.text()}`);