// Captures the UI states ("shots") used by the promo film from the read-only
// local preview (serve.mjs). Produces generated-artifacts/tanitim/shots/<name>.png
// (2× device pixels) plus <name>.json with the bounding boxes of every
// data-testid element, which the composition uses for camera moves and
// highlights. Read-only: it signs in, navigates, sets filters and opens
// dialogs, but never submits a form.
//
// Usage: FILM_USER=admin FILM_PASS=... node video/tanitim/capture.mjs [shotName ...]
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../../generated-artifacts/tanitim/shots");
const BASE = process.env.FILM_BASE ?? "http://127.0.0.1:4310";
const USER = process.env.FILM_USER ?? "admin";
const PASS = process.env.FILM_PASS;
const W = 1440, H = 810, DPR = 2;
if (!PASS) throw new Error("FILM_PASS is required (panel account used for filming)");
mkdirSync(OUT, { recursive: true });
const only = new Set(process.argv.slice(2));

const PROFILE = `/tmp/film-chrome-${process.pid}`;
const PORT = 9400 + (process.pid % 300);
const chrome = spawn("/repl/tools/bin/chromium", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
  `--window-size=${W},${H}`, `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, "--lang=az", "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function targets() {
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/json`); return await r.json(); } catch { await sleep(250); } }
  throw new Error("chrome did not start");
}
const page = (await targets()).find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
};
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error("evaluate failed: " + (r.result.exceptionDetails.exception?.description ?? expression));
  return r.result?.result?.value;
};
const waitFor = async (selector, ms = 20000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)) return true; await sleep(150); }
  throw new Error(`timeout waiting for ${selector}`);
};
const waitGone = async (selector, ms = 20000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (!(await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`))) return true; await sleep(150); }
  return false;
};
const settle = async (ms = 900) => { await waitGone('[data-testid="page-loading"], .sb-skeleton, [data-loading="true"]', 15000); await sleep(ms); };
const nav = async (route) => { await send("Page.navigate", { url: `${BASE}${route}` }); await sleep(400); await waitFor("main, [data-testid]", 20000).catch(() => {}); await settle(); };
const setValue = (testid, value) => evaluate(`(() => {
  const el = document.querySelector('[data-testid=${JSON.stringify(testid)}]'); if (!el) throw new Error('missing ' + ${JSON.stringify(testid)});
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  if (el.tagName !== 'SELECT') el.dispatchEvent(new Event('change', { bubbles: true }));
  return true; })()`);
const click = (selector) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('missing ' + ${JSON.stringify(selector)}); el.click(); return true; })()`);
const blurActive = () => evaluate("(document.activeElement && document.activeElement.blur(), true)");

async function rects() {
  return evaluate(`(() => {
    const out = {}; const seen = {};
    for (const el of document.querySelectorAll('[data-testid]')) {
      const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
      let k = el.getAttribute('data-testid'); if (out[k]) { seen[k] = (seen[k] ?? 1) + 1; k = k + '#' + seen[k]; }
      out[k] = { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    }
    out.__page = { scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight, w: innerWidth, h: innerHeight };
    // table rows (for row highlights) and short text leaves (for field highlights)
    out.__trs = [...document.querySelectorAll('tbody tr')].map((tr) => { const r = tr.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), t: (tr.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 160) }; }).filter((r) => r.w > 2 && r.h > 2);
    out.__leaf = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    let n; while ((n = walker.nextNode())) {
      if (n.children.length) continue;
      const t = (n.textContent || '').replace(/\\s+/g, ' ').trim(); if (!t || t.length > 80) continue;
      const r = n.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
      out.__leaf.push({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), t });
      if (out.__leaf.length > 4000) break;
    }
    return out; })()`);
}
async function shot(name, { fullPage = false } = {}) {
  await blurActive();
  await sleep(250);
  const r = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, fromSurface: true });
  writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(r.result.data, "base64"));
  writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(await rects()));
  if (fullPage) {
    const h = await evaluate("document.documentElement.scrollHeight");
    const full = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, fromSurface: true, clip: { x: 0, y: 0, width: W, height: Math.min(h, 4000), scale: 1 } });
    writeFileSync(path.join(OUT, `${name}.full.png`), Buffer.from(full.result.data, "base64"));
  }
  console.log("shot", name);
}
const dept = async (key) => { await evaluate(`(sessionStorage.setItem('sb.department', ${JSON.stringify(key)}), true)`); };

await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: DPR, mobile: false });
await send("Emulation.setLocaleOverride", { locale: "az-AZ" });
await send("Emulation.setTimezoneOverride", { timezoneId: "Asia/Baku" });

const want = (n) => only.size === 0 || only.has(n);

// ------------------------------------------------------------------ sign in
await nav("/login");
await waitFor('[data-testid="button-login"]');
await sleep(600);
if (want("login")) await shot("login");
await setValue("input-username", USER);
await setValue("input-password", PASS);
await click('[data-testid="button-login"]');
await waitFor('[data-testid="screen-departments"]', 20000);
await sleep(700);
if (want("picker")) await shot("picker");

// ------------------------------------------------------------------ Tərəzi
await dept("scale");
await nav("/"); await sleep(1200);
if (want("scale-home")) await shot("scale-home", { fullPage: true });

await nav("/records");
await setValue("input-date-from", "2026-10-01"); await setValue("input-date-to", "2026-10-31"); await sleep(1600); await settle();
if (want("records-oct")) await shot("records-oct", { fullPage: true });
await setValue("select-type", "scale"); await sleep(1600); await settle();
if (want("records-oct-scale")) await shot("records-oct-scale", { fullPage: true });

await nav("/records/88055"); await sleep(600);
if (want("record-88055")) await shot("record-88055", { fullPage: true });
await nav("/records/88055/receipt"); await sleep(800);
if (want("receipt-88055")) await shot("receipt-88055", { fullPage: true });
await nav("/vehicles/1273"); await sleep(800);
if (want("vehicle-74BB161")) await shot("vehicle-74BB161", { fullPage: true });
await nav("/vehicles"); await sleep(600);
if (want("vehicles")) await shot("vehicles");

await nav("/imports"); await sleep(600);
if (want("imports")) await shot("imports");
await click('[data-testid="row-import-3"]'); await waitFor('[data-testid="panel-import-wizard"]'); await sleep(900);
if (want("imports-session")) await shot("imports-session", { fullPage: true });

await nav("/journal"); await sleep(600);
if (want("journal")) await shot("journal", { fullPage: true });
await nav("/users"); await sleep(600);
if (want("users")) await shot("users");
await nav("/catalogs"); await sleep(600);
if (want("catalogs")) await shot("catalogs");

// ------------------------------------------------------------------ Daşınma
await dept("hauling");
await nav("/dasinma"); await sleep(900);
if (want("hauling-home")) await shot("hauling-home");

await nav("/dasinma/podratci"); await waitFor('[data-testid="metric-cr-trips"]'); await sleep(900);
if (want("cr-summary-all")) await shot("cr-summary-all", { fullPage: true });
await setValue("select-cr-summary-contractor", "LuxOil"); await sleep(1400); await settle();
if (want("cr-summary-luxoil")) await shot("cr-summary-luxoil");
await click('[data-testid="button-cr-period-lastMonth"]'); await sleep(1400); await settle();
if (want("cr-summary-luxoil-oct")) await shot("cr-summary-luxoil-oct", { fullPage: true });

await nav("/dasinma/podratci/setirler?dateFrom=2026-10-28&dateTo=2026-10-28&contractor=LuxOil"); await sleep(1200);
if (want("cr-rows-2810")) await shot("cr-rows-2810");
await setValue("input-cr-rows-plate", "60AC622"); await sleep(1600); await settle();
if (want("cr-rows-60AC622")) await shot("cr-rows-60AC622");

await nav("/dasinma/podratci/idxal"); await sleep(900);
if (want("cr-import")) await shot("cr-import", { fullPage: true });

// ------------------------------------------------------------------ Nəqliyyat (demo)
await dept("transport");
await nav("/neqliyyat"); await sleep(900);
if (want("tr-home")) await shot("tr-home", { fullPage: true });
await nav("/neqliyyat/texnika"); await sleep(700);
if (want("tr-machines")) await shot("tr-machines");
await evaluate("(() => { const r = document.querySelector('tbody tr'); if (!r) throw new Error('no machine row'); r.click(); return true; })()"); await sleep(900);
if (want("tr-machine-card")) await shot("tr-machine-card");
await nav("/neqliyyat/sifarisler"); await sleep(700);
if (want("tr-orders")) await shot("tr-orders");
await nav("/neqliyyat/saatlar"); await sleep(700);
if (want("tr-hours")) await shot("tr-hours");
await nav("/neqliyyat/hesabatlar"); await sleep(700);
if (want("tr-reports")) await shot("tr-reports", { fullPage: true });

// sign out so no session lingers in the profile
await evaluate("fetch('/api/auth/logout', { method: 'POST' }).then(() => true).catch(() => false)");
if (errors.length) console.log("page errors:", errors.slice(0, 5));
ws.close(); chrome.kill();
await sleep(400);
try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}
