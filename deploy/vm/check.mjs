// Read-only, unauthenticated checks for the deployed origin. Do not follow
// redirects or log response bodies, tokens, cookies or connection strings.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

const url = new URL(process.argv[2] ?? process.env.PUBLIC_APP_URL ?? "about:blank");
assert.ok(url.protocol === "https:" && url.href === url.origin + "/", "Pass only the HTTPS origin");

async function check(path, status, type, cache, encoding) {
  const start = performance.now();
  const response = await fetch(url.origin + path, {
    redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { "accept-encoding": encoding ?? "identity" },
  });
  const body = await response.text();
  assert.equal(response.status, status, path + " status");
  assert.match(response.headers.get("content-type") ?? "", type, path + " type");
  const policy = response.headers.get("cache-control") ?? "";
  assert.match(policy, cache, path + " cache");
  if (path.startsWith("/api/")) {
    assert.doesNotMatch(policy, /\b(public|immutable)\b/i);
  }
  if (encoding) assert.equal(response.headers.get("content-encoding"), encoding, path + " compression");
  console.log(status, path, Math.round(performance.now() - start) + " ms");
  return body;
}

const html = await check("/", 200, /text\/html/i, /no-cache|no-store/i);
const entry = html.match(/src="(\/assets\/index-[\w-]+\.js)"/)?.[1];
const early = html.match(/src="(\/assets\/early-session-[\w-]+\.js)"/)?.[1];
assert.ok(entry && early, "Expected the VM build with early session support");
for (const encoding of ["br", "gzip"]) {
  await check(entry, 200, /javascript/i, /immutable/i, encoding);
}
await check(early, 200, /javascript/i, /immutable/i);
const sw = await check("/sw.js", 200, /javascript/i, /no-cache|no-store/i);
assert.ok(sw.includes(JSON.stringify(entry.slice(1))), "Worker and HTML are from different releases");
const health = await check("/api/healthz", 200, /application\/json/i, /no-store/i);
assert.equal(JSON.parse(health).status, "ok");
await check("/api/auth/me", 401, /application\/json/i, /no-store/i);
for (const path of ["/dasinma", "/neqliyyat", "/anbar"]) {
  const page = await check(path, 200, /text\/html/i, /no-cache|no-store/i);
  assert.ok(page.includes(entry), path + " points to another build");
}
