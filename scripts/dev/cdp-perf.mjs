// Dev-only: measure what the browser downloads and how long routes take to settle.
// Usage: USER_NAME=admin PASS=... ROUTES=/,/records node scripts/dev/cdp-perf.mjs
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";

const BASE = process.env.BASE ?? `https://${process.env.REPLIT_DEV_DOMAIN}`;
const USER = process.env.USER_NAME ?? "admin";
const PASS = process.env.PASS;
const ROUTES = (process.env.ROUTES ?? "/").split(",");
const PROFILE = `/tmp/chrome-perf-${process.pid}`;
const PORT = 9222 + (process.pid % 500);
if (!PASS) throw new Error("PASS is required");

const chrome = spawn("/repl/tools/bin/chromium", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--window-size=1366,900",
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function targets() {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/json`); return await r.json(); } catch { await sleep(250); } }
  throw new Error("chrome did not start");
}
const page = (await targets()).find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0; const pending = new Map();
let reqs = [];
const started = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Network.requestWillBeSent") started.set(m.params.requestId, { url: m.params.request.url, t0: m.params.timestamp });
  if (m.method === "Network.loadingFinished") {
    const s = started.get(m.params.requestId); if (!s) return;
    reqs.push({ url: s.url, ms: Math.round((m.params.timestamp - s.t0) * 1000), bytes: m.params.encodedDataLength });
  }
};
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
const waitFor = async (selector, ms = 30000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)) return true; await sleep(100); }
  throw new Error(`timeout waiting for ${selector}`);
};
const settle = async () => { // wait until no request finished for 1.2s
  let last = reqs.length; let quiet = 0;
  while (quiet < 1200) { await sleep(200); if (reqs.length === last) quiet += 200; else { quiet = 0; last = reqs.length; } }
};
const report = (label, t0) => {
  const total = reqs.reduce((a, r) => a + r.bytes, 0);
  const byKind = {};
  for (const r of reqs) {
    const k = r.url.includes("/api/") ? "api" : r.url.includes("node_modules") || r.url.includes("/@") ? "deps" : /\.(png|jpg|svg|webp|woff2?)/.test(r.url) ? "assets" : r.url.includes("fonts.g") ? "fonts" : "src";
    byKind[k] = byKind[k] ?? { n: 0, bytes: 0 }; byKind[k].n++; byKind[k].bytes += r.bytes;
  }
  const slow = [...reqs].sort((a, b) => b.ms - a.ms).slice(0, 6).map((r) => `${r.ms}ms ${(r.bytes / 1024).toFixed(0)}KB ${r.url.replace(BASE, "")}`);
  const big = [...reqs].sort((a, b) => b.bytes - a.bytes).slice(0, 6).map((r) => `${(r.bytes / 1024).toFixed(0)}KB ${r.url.replace(BASE, "")}`);
  console.log(`\n== ${label}: ${Date.now() - t0}ms, ${reqs.length} requests, ${(total / 1024).toFixed(0)}KB`);
  console.log("  by kind:", JSON.stringify(byKind));
  console.log("  slowest:\n   " + slow.join("\n   "));
  console.log("  biggest:\n   " + big.join("\n   "));
  reqs = [];
};

await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });

let t0 = Date.now();
await send("Page.navigate", { url: `${BASE}/login` });
await waitFor('[data-testid="button-login"]');
await settle();
report("cold /login", t0);

await evaluate(`(() => {
  const set = (sel, v) => { const el = document.querySelector(sel); const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; s.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); };
  set('[data-testid="input-username"]', ${JSON.stringify(USER)});
  set('[data-testid="input-password"]', ${JSON.stringify(PASS)});
  document.querySelector('[data-testid="button-login"]').click();
})()`);
t0 = Date.now();
await waitFor('[data-testid="link-logo"]');
await settle();
report("after login → /", t0);

for (const r of ROUTES) {
  t0 = Date.now();
  await evaluate(`(() => { history.pushState({}, "", ${JSON.stringify(r)}); dispatchEvent(new PopStateEvent("popstate")); })()`);
  await settle();
  report(`spa nav ${r}`, t0);
}
// warm reload of the dashboard
t0 = Date.now();
await send("Page.navigate", { url: `${BASE}/` });
await waitFor('[data-testid="link-logo"]');
const shellAt = Date.now() - t0;
await waitFor('[data-testid="text-breadcrumb"]');
await evaluate(`new Promise(r => { const i = setInterval(() => { if (!document.querySelector('[data-testid="page-loading"]') && document.querySelector('main [class*="sb-card"]')) { clearInterval(i); r(1); } }, 50); })`);
const contentAt = Date.now() - t0;
await settle();
console.log(`\n  warm reload: shell visible after ${shellAt}ms, dashboard content after ${contentAt}ms`);
report("warm reload / (incl. background prefetch)", t0);

ws.close(); chrome.kill(); await sleep(500); try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}
