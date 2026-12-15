import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { testBotConnection } from "./bot-test.mjs";

const env = {
  WHATSAPP_APP_SECRET: "mock-app-secret", WHATSAPP_ACCESS_TOKEN: "mock-access",
  WHATSAPP_PHONE_NUMBER_ID: "234567", WHATSAPP_API_VERSION: "v27.0",
  PUBLIC_APP_URL: "https://bot.example.org",
};

test("bot-test sends only an empty signed local event and reads the configured ID directly from Meta", async () => {
  const calls = [];
  const check = await testBotConnection(env, 8787, async (url, init) => {
    calls.push({ url: new URL(url), ...init });
    return calls.length === 1 ? new Response("OK") : Response.json({ id: env.WHATSAPP_PHONE_NUMBER_ID });
  });
  assert.equal(check, "LOCAL=200 META=OK");
  assert.equal(calls.length, 2);
  const [local, graph] = calls;
  const sign = data => createHmac("sha256", env.WHATSAPP_APP_SECRET).update(data).digest("hex");
  assert.equal(local.url.href, "http://127.0.0.1:8787/api/bot/webhook");
  assert.equal(local.method, "POST");
  assert.deepEqual(JSON.parse(local.body), { object: "whatsapp_business_account", entry: [] });
  assert.equal(local.headers["X-Hub-Signature-256"], "sha256=" + sign(local.body));
  assert.equal(local.headers.Authorization, undefined);
  assert.equal(graph.url.origin, "https://graph.facebook.com");
  assert.equal(graph.url.pathname, "/v27.0/234567");
  assert.equal(graph.url.searchParams.get("fields"), "id");
  assert.equal(graph.url.searchParams.get("appsecret_proof"), sign(env.WHATSAPP_ACCESS_TOKEN));
  assert.equal(graph.headers.Authorization, "Bearer " + env.WHATSAPP_ACCESS_TOKEN);
  assert.equal(graph.method, "GET");
  assert.doesNotMatch(graph.url.href, /mock-/);
  assert.ok(calls.every(c => c.redirect === "error" && c.signal));
});

test("reports independent outcomes without reflecting tokens, error text or request URLs", async () => {
  const probe = error => testBotConnection(env, 8787, async (_url, init) => init.method === "POST"
    ? new Response("mock-access", { status: 403 }) : Response.json({ error }, { status: 400 }));
  assert.equal(await probe({ message: "Invalid appsecret_proof mock-access" }), "LOCAL=403 META=CHECK_APP_SECRET");
  assert.equal(await probe({ message: "mock-access", code: 190 }), "LOCAL=403 META=HTTP_400_CODE_190");
  assert.equal(await testBotConnection(env, 8787, async url => { throw Error(String(url)); }), "LOCAL=UNREACHABLE META=UNREACHABLE");
  assert.equal(await testBotConnection(env, 8787, async () => Response.json({ id: "other" })), "LOCAL=200 META=UNEXPECTED_ID");
});

test("invalid parameters and obvious copy mistakes are detected before any request", async () => {
  let calls = 0;
  const probe = settings => testBotConnection({ ...env, ...settings }, 8787, () => { calls++; });
  assert.equal(await probe({ WHATSAPP_API_VERSION: "/invalid" }), "CONFIG_ERROR");
  assert.equal(await probe({ WHATSAPP_PHONE_NUMBER_ID: "123/other" }), "CONFIG_ERROR");
  for (const value of [env.WHATSAPP_ACCESS_TOKEN, "mock-secret #comment", "mock\u200Bsecret"]) {
    assert.equal(await probe({ WHATSAPP_APP_SECRET: value }), "CHECK_APP_SECRET");
  }
  assert.equal(calls, 0);
});
