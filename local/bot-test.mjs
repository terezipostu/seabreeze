import { createHmac } from "node:crypto";

const sign = (secret, data) => createHmac("sha256", secret).update(data).digest("hex");

// Called explicitly from the local terminal, never by a public request or during startup.
// Use the same environment as the API. No real contacts, messages, or delivery statuses.
export async function testBotConnection(env, port, request = fetch) {
  const secret = env.WHATSAPP_APP_SECRET, token = env.WHATSAPP_ACCESS_TOKEN;
  const id = env.WHATSAPP_PHONE_NUMBER_ID, version = env.WHATSAPP_API_VERSION ?? "v23.0";
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !secret || !token ||
      !/^[1-9]\d+$/.test(id) || !/^v\d+\.\d+$/.test(version)) return "CONFIG_ERROR";
  if (secret === token || secret === env.WHATSAPP_VERIFY_TOKEN || secret === env.SESSION_SECRET ||
      /[\s#"'\u200B\uFEFF]/u.test(secret)) return "CHECK_APP_SECRET";

  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
  let local = "UNREACHABLE";
  try {
    const res = await request(`http://127.0.0.1:${port}/api/bot/webhook`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json", "X-Hub-Signature-256": "sha256=" + sign(secret, body) },
      body,
    });
    local = String(res.status);
    await res.body?.cancel();
  } catch { /* Never print the underlying request or exception. */ }

  // Only Meta receives the bearer token and proof. Do not send either via the tunnel.
  let meta = "UNREACHABLE";
  try {
    const url = new URL(`https://graph.facebook.com/${version}/${id}`);
    url.searchParams.set("fields", "id");
    url.searchParams.set("appsecret_proof", sign(secret, token));
    const res = await request(url, {
      method: "GET", redirect: "error", signal: AbortSignal.timeout(12000),
      headers: { Authorization: "Bearer " + token },
    });
    meta = "HTTP_" + res.status;
    const data = await res.json();
    if (res.ok) meta = data?.id === id ? "OK" : "UNEXPECTED_ID";
    else if (/appsecret_proof/i.test(data?.error?.message ?? "")) meta = "CHECK_APP_SECRET";
    else if (Number.isInteger(data?.error?.code)) meta += "_CODE_" + data.error.code;
  } catch { /* A Graph error can include private information. */ }
  return `LOCAL=${local} META=${meta}`;
}
