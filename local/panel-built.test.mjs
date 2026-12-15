import { test } from "node:test";
import assert from "node:assert/strict";
import { brotliCompressSync, gzipSync } from "node:zlib";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { createBuiltPanel } from "./panel-built.mjs";

async function listen(server) {
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  return server.address().port;
}
async function close(server) {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
async function fixture(t, botOrigin) {
  const root = await mkdtemp(path.join(os.tmpdir(), "sb-built-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "assets"));
  await writeFile(path.join(root, "index.html"), "<html>panel</html>");
  await writeFile(path.join(root, "assets", "app.js"), "export const value = 1;");
  await writeFile(path.join(root, "assets", "index-A8_df8K4.js"), "export default 3;");
  await writeFile(path.join(root, "assets", "app.js.br"), brotliCompressSync("export const value = 1;"));
  await writeFile(path.join(root, "assets", "app.js.gz"), gzipSync("export const value = 1;"));
  await writeFile(path.join(root, ".env"), "secret");
  await writeFile(path.join(root, "sw.js"), "worker");
  await writeFile(path.join(root, "assets", "app.js.map"), "map");
  const api = http.createServer(async (req, res) => {
    let body = ""; for await (const part of req) body += part;
    res.writeHead(201, { "content-type": "application/json", "set-cookie": ["one=1; HttpOnly", "two=2; SameSite=Lax"] });
    res.end(JSON.stringify({ url: req.url, method: req.method, body, cookie: req.headers.cookie,
      forwarded: req.headers["x-forwarded-for"], host: req.headers.host,
      auth: req.headers.authorization, signature: req.headers["x-hub-signature-256"], proto: req.headers["x-forwarded-proto"] }));
  });
  const apiPort = await listen(api);
  t.after(() => close(api));
  const panel = await createBuiltPanel({ root, apiPort, botOrigin });
  const port = await listen(panel);
  t.after(() => close(panel));
  return { base: `http://127.0.0.1:${port}`, port, api };
}

test("bot port forwards raw Meta JSON and challenge, without panel credentials or client-controlled origin", async t => {
  const { base } = await fixture(t, "https://bot.example.org");
  const target = "/api/bot/webhook?hub.mode=subscribe&hub.challenge=abc%2B1&hub.verify_token=test";
  assert.equal((await (await fetch(base + target)).json()).url, target);
  const body = ' { "message" : "Tərəzi 🚚" }\n';
  const signature = "sha256=" + "a".repeat(64);
  const res = await fetch(base + "/api/bot/webhook", { method: "POST", body, headers: {
    "content-type": "application/json; charset=utf-8", "x-hub-signature-256": signature,
    cookie: "sb_session=fake", authorization: "Bearer test", "x-forwarded-for": "203.0.113.1",
    "x-forwarded-proto": "http", "x-forwarded-host": "other.example.org",
  } });
  assert.equal(res.status, 201);
  assert.equal(res.headers.has("set-cookie"), false);
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  assert.match(res.headers.get("cache-control"), /no-store/);
  assert.deepEqual(await res.json(), { url: "/api/bot/webhook", method: "POST", body, signature,
    forwarded: "127.0.0.1", proto: "https", host: "bot.example.org" });
});

test("only compiled assets and the exact bot routes can use the tunnel", async t => {
  const origin = "https://bot.example.org";
  const { base, api } = await fixture(t, origin);
  const sig = "a".repeat(32), token = "21-1700000000000-" + sig;
  const form = "/api/bot/form/" + token;
  const pdf = "/api/bot/pdf/r-17-" + sig;
  const page = await fetch(base + "/bot-form/" + token);
  assert.equal(await page.text(), "<html>panel</html>");
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  assert.equal((await fetch(base + "/assets/index-A8_df8K4.js")).status, 200);
  for (const path of [form, form + "/suggest/handover?q=ABC", pdf + "?download=1", "/api/bot/pdf/d-" + token]) {
    assert.equal((await (await fetch(base + path)).json()).url, path);
  }
  const post = { method: "POST", body: "{}", headers: { origin, "content-type": "application/json" } };
  assert.equal((await fetch(base + form, post)).status, 201);
  let forwarded = 0;
  api.on("request", () => { forwarded++; });
  for (const path of ["/", "/index.html", "/login", "/anbar", "/.env", "/assets/app.js", "/assets/app.js.map",
    "/api/auth/me", "/api/records", "/api/bot/webhook/", "/api/bot/requests", "/api/bot/webhook%2F..%2Fauth",
    "/api/bot/form/bad", form + "/people", form + "/suggest/people", "/bot-form/fake", "/%61pi/auth/me"]) {
    assert.equal((await fetch(base + path, { headers: { accept: "text/html" } })).status, 404, path);
  }
  assert.equal((await fetch(base + pdf, post)).status, 404);
  assert.equal((await fetch(base + form, { ...post, headers: { ...post.headers, origin: "https://other.example.org" } })).status, 403);
  assert.equal((await fetch(base + form, { method: "POST", body: "not JSON" })).status, 415);
  assert.equal((await fetch(base + "/api/bot/webhook", { method: "DELETE" })).status, 404);
  assert.equal(forwarded, 0);
});

test("built files, navigation, HEAD and safe cache headers", async t => {
  const { base } = await fixture(t);
  const page = await fetch(base + "/dasinma/reviews", { headers: { accept: "text/html" } });
  assert.equal(page.headers.get("cache-control"), "no-store");
  const hashed = await fetch(base + "/assets/index-A8_df8K4.js");
  assert.match(hashed.headers.get("cache-control"), /immutable/);
  assert.equal(await page.text(), "<html>panel</html>");
  const js = await fetch(base + "/assets/app.js");
  assert.equal(js.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(js.headers.get("cache-control"), "no-store");
  assert.equal(await js.text(), "export const value = 1;");
  const head = await fetch(base + "/assets/app.js", { method: "HEAD", headers: { "accept-encoding": "identity" } });
  assert.equal(head.headers.get("content-length"), "23");
  assert.equal(await head.text(), "");
});
test("no private files, source maps, dev files, or worker", async t => {
  const { base } = await fixture(t);
  for (const p of ["/.env", "/sw.js", "/assets/app.js.map", "/assets/missing.js", "/src/main.tsx", "/node_modules/x"]) {
    const res = await fetch(base + p, { headers: { accept: "text/html" } });
    assert.equal(res.status, 404, p);
  }
  assert.equal((await fetch(base + "/assets%2fapp.js")).status, 400);
  assert.equal((await fetch(base + "/%61pi/healthz")).status, 400);
  assert.equal((await fetch(base + "/", { method: "POST" })).status, 405);
});
test("fixed API proxy preserves request, response cookies and status", async t => {
  const { base } = await fixture(t);
  const res = await fetch(base + "/api/example?x=2", { method: "POST", body: "payload",
    headers: { cookie: "sb_session=fake", "x-forwarded-for": "203.0.113.7" } });
  assert.equal(res.status, 201);
  assert.deepEqual(res.headers.getSetCookie(), ["one=1; HttpOnly", "two=2; SameSite=Lax"]);
  assert.deepEqual(await res.json(), { url: "/api/example?x=2", method: "POST", body: "payload",
    cookie: "sb_session=fake", forwarded: "127.0.0.1", host: new URL(base).host });
  assert.equal((await (await fetch(base + "/api/example%2Fvalue")).json()).url, "/api/example%2Fvalue");
});
test("API unavailable is 502, never the panel HTML", async t => {
  const { base, api } = await fixture(t);
  await close(api);
  const res = await fetch(base + "/api/healthz");
  assert.equal(res.status, 502);
  assert.equal(await res.text(), "API unavailable");
});

test("static assets negotiate precompressed bytes, cache variants and preserve content type", async t => {
  const { base } = await fixture(t);
  for (const [accept, expected] of [["br, gzip", "br"], ["br;q=0,gzip", "gzip"], ["identity", null], ["gzip;q=0.4,br;q=0.1,identity;q=0", "gzip"]]) {
    const r = await fetch(base + "/assets/app.js", { headers: { "accept-encoding": accept } });
    assert.equal(r.headers.get("content-encoding"), expected);
    assert.equal(r.headers.get("vary"), "Accept-Encoding");
    assert.match(r.headers.get("content-type"), /javascript/);
    assert.equal(await r.text(), "export const value = 1;");
  }
  assert.equal((await fetch(base + "/assets/app.js.br")).status, 404);
  assert.equal((await fetch(base + "/assets/app.js", { headers: { "accept-encoding": "*;q=0" } })).status, 406);
});
