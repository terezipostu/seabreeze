import { isIP } from "node:net";
import { parsePort } from "./startup-utils.mjs";

// Only the launcher reads credentials. The extra listener gets the port and
// public origin, never the token used to verify a webhook or sign a link.
export function botSettings(env, apiPort, panelPort) {
  if (!env.SEABREEZE_BOT_PORT) return null;
  const port = parsePort(env.SEABREEZE_BOT_PORT);
  if (port === apiPort || port === panelPort) throw new Error("SEABREEZE_BOT_PORT üçün ayrıca port seçin.");
  const missing = ["WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_ACCESS_TOKEN",
    "WHATSAPP_PHONE_NUMBER_ID", "PUBLIC_APP_URL", "LOCAL_STORAGE_DIR"].filter(k => !env[k]?.trim());
  if (missing.length) throw new Error("Bot üçün çatışmayan sahələr — " + missing.join(", "));
  if (!/^[1-9]\d+$/.test(env.WHATSAPP_PHONE_NUMBER_ID)) throw new Error("WHATSAPP_PHONE_NUMBER_ID sahəsinə Meta Phone Number ID yazın.");
  if (env.PRIVATE_OBJECT_DIR) throw new Error("Lokal yaddaş üçün PRIVATE_OBJECT_DIR boş olmalıdır.");
  if (env.SESSION_SECRET?.length < 32 || !env.SESSION_SECRET || env.SESSION_SECRET.startsWith("bura-uzun-tesadufi-metn-")) {
    throw new Error("SESSION_SECRET üçün ən azı 32 simvolluq unikal açar tələb olunur.");
  }
  const url = URL.parse(env.PUBLIC_APP_URL);
  if (!url || url.protocol !== "https:" || !url.hostname.includes(".") || isIP(url.hostname) ||
      /\.(?:localhost|local|example)\.?$/i.test(url.hostname) ||
      ![url.origin, url.origin + "/"].includes(env.PUBLIC_APP_URL)) {
    throw new Error("PUBLIC_APP_URL sahəsinə yalnız tunelin HTTPS ünvanını yazın. /api/bot/webhook hissəsini əlavə etməyin.");
  }
  return { port, origin: url.origin };
}

// Match raw paths before any decoding or SPA fallback. The API remains the
// authority for Meta's HMAC and for the signature and lifetime of each link.
const draft = String.raw`\d{1,9}-\d{10,16}-[a-f0-9]{32}`;
const page = new RegExp("^/bot-form/" + draft + "$");
const form = new RegExp("^/api/bot/form/" + draft + "$");
const suggest = new RegExp("^/api/bot/form/" + draft + "/suggest/(area|unit|item|signer|handover)$");
const pdf = new RegExp("^/api/bot/pdf/(d-" + draft + "|r-[0-9]{1,9}-[a-f0-9]{32})$");
const asset = /^\/assets\/[\w.-]+-[\w-]{8,}\.(?:css|js|woff2?|png|svg|webp)$/;

export function botRoute(pathname, method) {
  if ((method === "GET" || method === "POST") &&
      (pathname === "/api/bot/webhook" || form.test(pathname))) return "api";
  if (method === "GET" && (suggest.test(pathname) || pdf.test(pathname))) return "api";
  if (method === "GET" || method === "HEAD") {
    if (page.test(pathname)) return "page";
    if (asset.test(pathname) || pathname === "/favicon.svg") return "asset";
  }
  return null;
}

function pick(headers, names) {
  return Object.fromEntries(names.filter(name => headers[name] !== undefined).map(name => [name, headers[name]]));
}

export function botRequestHeaders(headers, origin) {
  return {
    ...pick(headers, ["content-type", "content-length", "x-hub-signature-256"]),
    host: new URL(origin).host, "x-forwarded-proto": "https",
  };
}

export function botResponseHeaders(headers) {
  return {
    ...pick(headers, ["content-type", "content-length", "content-disposition"]),
    "cache-control": "private, no-store",
  };
}
