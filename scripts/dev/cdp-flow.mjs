// Dev-only: drives a headless Chromium that is ALREADY running through a scripted flow, so several flows
// can follow each other in the same browser (same cookies, same IndexedDB, same service worker) — e.g.
// one flow on the dev server, then the server is swapped for the production build, then the next flow.
//
//   /repl/tools/bin/chromium --headless=new --no-sandbox --disable-gpu --remote-debugging-port=9333 \
//       --user-data-dir=/tmp/qa/profile --window-size=1366,900 about:blank        (run in the background)
//   CDP_PORT=9333 OUT=/tmp/qa/shots node scripts/dev/cdp-flow.mjs /tmp/qa/flow-a.mjs
//
// A flow file default-exports `async (ctx) => result`; the result, the console errors and the uncaught
// exceptions are printed as JSON. A step that fails stops the flow, takes a screenshot (`FAILED.jpg`) and
// exits with status 1 — a thrown step never looks like an empty result.
//
// When the flow ends (or fails half-way) the debugger detaches and every block it set (`blockApi`,
// `noNetwork`) is lifted: whatever the panel still keeps in that browser is then delivered to the dev
// database. Clean the database before the next run.
// A flow may open a second tab (`PUT http://127.0.0.1:<port>/json/new?about:blank`, its own WebSocket):
// the first tab is then in the background, where `Page.captureScreenshot` never answers — send
// `Page.bringToFront` before `ctx.shot`. A second tab that loads the panel sends what the first one
// keeps for the same account; for plain requests under the shared session load a page that is not the
// panel (`/api/healthz`).
import { mkdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

const PORT = Number(process.env.CDP_PORT ?? 9333);
const BASE = process.env.BASE ?? `https://${process.env.REPLIT_DEV_DOMAIN}`;
const OUT = process.env.OUT ?? "/tmp/qa/shots";
const flowFile = process.argv[2];
if (!flowFile) throw new Error("usage: node scripts/dev/cdp-flow.mjs <flow.mjs>");
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = list.find((t) => t.type === "page");
if (!page) throw new Error("no page target in the running browser");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let seq = 0;
const pending = new Map();
const logs = [];
const dialogs = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") logs.push(m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 400));
  if (m.method === "Runtime.exceptionThrown") logs.push("EXC " + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 400));
  if (m.method === "Page.javascriptDialogOpening") { dialogs.push(m.params.message); void send("Page.handleJavaScriptDialog", { accept: true }); }
};
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });

async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.error) throw new Error(`evaluate: ${r.error.message}`);
  if (r.result?.exceptionDetails) throw new Error(`in page: ${r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text}\n  while running: ${expression.slice(0, 200)}`);
  return r.result?.result?.value;
}
const q = (sel) => JSON.stringify(sel);

const ctx = {
  BASE,
  sleep,
  send,
  evaluate,
  dialogs,
  logs,
  url: () => evaluate("location.pathname + location.search"),
  async shot(name) {
    const r = await send("Page.captureScreenshot", { format: "jpeg", quality: 72 });
    writeFileSync(path.join(OUT, `${name}.jpg`), Buffer.from(r.result.data, "base64"));
  },
  async viewport(width, height, mobile = false) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  },
  /** A full page load. */
  async nav(route, settle = 1500) {
    await send("Page.navigate", { url: route.startsWith("http") ? route : `${BASE}${route}` });
    await sleep(settle);
    await ctx.prime();
  },
  async reload(settle = 1500) {
    await send("Page.reload", { ignoreCache: false });
    await sleep(settle);
    await ctx.prime();
  },
  /** After every full load: the print dialog must not hang the run. */
  async prime() {
    await evaluate(`(() => { window.__prints = window.__prints ?? 0; window.print = () => { window.__prints++; }; })()`).catch(() => undefined);
  },
  exists: (sel) => evaluate(`!!document.querySelector(${q(sel)})`),
  count: (sel) => evaluate(`document.querySelectorAll(${q(sel)}).length`),
  text: (sel) => evaluate(`(() => { const el = document.querySelector(${q(sel)}); return el ? el.innerText.replace(/\\s+/g, " ").trim() : null; })()`),
  texts: (sel) => evaluate(`Array.from(document.querySelectorAll(${q(sel)}), (el) => el.innerText.replace(/\\s+/g, " ").trim())`),
  attr: (sel, name) => evaluate(`document.querySelector(${q(sel)})?.getAttribute(${q(name)}) ?? null`),
  async waitFor(sel, ms = 15000) {
    const until = Date.now() + ms;
    while (Date.now() < until) { if (await ctx.exists(sel).catch(() => false)) return; await sleep(200); }
    throw new Error(`timeout waiting for ${sel} (at ${await ctx.url().catch(() => "?")})`);
  },
  async waitGone(sel, ms = 15000) {
    const until = Date.now() + ms;
    while (Date.now() < until) { if (!(await ctx.exists(sel).catch(() => true))) return; await sleep(200); }
    throw new Error(`timeout waiting for ${sel} to go (at ${await ctx.url().catch(() => "?")})`);
  },
  /** Waits until the JS expression is truthy in the page; answers its value. */
  async waitUntil(expression, ms = 15000, what = expression) {
    const until = Date.now() + ms;
    let last;
    while (Date.now() < until) { last = await evaluate(expression).catch(() => undefined); if (last) return last; await sleep(200); }
    throw new Error(`timeout waiting until ${String(what).slice(0, 160)} (at ${await ctx.url().catch(() => "?")})`);
  },
  async waitUrl(re, ms = 15000) {
    const until = Date.now() + ms;
    let at = "";
    while (Date.now() < until) { at = await ctx.url().catch(() => ""); if (re.test(at)) return at; await sleep(200); }
    throw new Error(`timeout waiting for the address ${re} (at ${at})`);
  },
  async click(sel) {
    await ctx.waitFor(sel);
    await evaluate(`(() => { const el = document.querySelector(${q(sel)}); if (el.disabled) throw new Error("disabled: " + ${q(sel)}); el.scrollIntoView({ block: "center" }); el.click(); })()`);
    await sleep(250);
  },
  /** A click made with the pointer at the element's centre — menus that open on pointer-down need it. */
  async mouseClick(sel) {
    await ctx.waitFor(sel);
    const at = await evaluate(`(() => { const el = document.querySelector(${q(sel)}); el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1, pointerType: "mouse" });
    await sleep(300);
  },
  /** Real typing, key by key, into the element (its text is cleared first). */
  async type(sel, value) {
    await ctx.waitFor(sel);
    await evaluate(`(() => { const el = document.querySelector(${q(sel)}); el.scrollIntoView({ block: "center" }); el.focus(); el.select?.(); })()`);
    if (await evaluate(`document.activeElement?.value !== ""`)) {
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
    }
    for (const ch of value) {
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch, unmodifiedText: ch });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: ch });
    }
    await sleep(120);
  },
  blur: () => evaluate(`document.activeElement?.blur()`),
  /** `true`: every request to the API fails at once, as when the server cannot be reached while the local network is up. */
  async blockApi(on) {
    await send("Network.setBlockedURLs", { urls: on ? ["*/api/*"] : [] });
  },
  /** `true`: the browser itself is without a network (navigator.onLine is false). */
  async noNetwork(on) {
    await send("Network.emulateNetworkConditions", { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  },
  async login(user, pass) {
    await ctx.nav("/login");
    await ctx.waitFor('[data-testid="button-login"]');
    await ctx.type('[data-testid="input-username"]', user);
    await ctx.type('[data-testid="input-password"]', pass);
    await ctx.click('[data-testid="button-login"]');
    await ctx.waitFor('[data-testid="screen-departments"], [data-testid="text-breadcrumb"]', 20000);
  },
  /** The chosen department lives in the tab's session storage: choose it, then load `route`. */
  async open(route, department = "scale") {
    await evaluate(`sessionStorage.setItem("sb.department", ${q(department)})`);
    await ctx.nav(route);
  },
  /** Dev build only: the stand-in indicator becomes «the port» and shows `kg` (stable gross). */
  async scale(kg) {
    await ctx.waitUntil(`!!window.__sbScale`, 10000, "the stand-in indicator");
    await evaluate(`window.__sbScale.attach().then(() => true)`);
    await evaluate(`(window.__sbScale.show({ kg: ${Number(kg)} }), true)`);
    await sleep(700);
  },
  show: (kg) => evaluate(`(window.__sbScale.show({ kg: ${Number(kg)} }), true)`).then(() => sleep(700)),
  /** Forgets everything the browser keeps for the site: cookies, local database, service worker, caches. */
  async clearSite() {
    await send("Page.navigate", { url: "about:blank" });
    await sleep(300);
    await send("Storage.clearDataForOrigin", { origin: new URL(BASE).origin, storageTypes: "all" });
  },
  /** What the panel keeps in the browser's own database. */
  idb: () => evaluate(`new Promise((resolve, reject) => {
    const open = indexedDB.open("sb-panel-offline");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains("ops")) { db.close(); return resolve({ ops: [], kv: [] }); }
      const tx = db.transaction(["ops", "kv"], "readonly");
      const ops = tx.objectStore("ops").getAll();
      const keys = tx.objectStore("kv").getAllKeys();
      tx.oncomplete = () => { db.close(); resolve({ ops: ops.result.map((o) => ({ kind: o.kind, state: o.state, receiptNo: o.receiptNo ?? null, userId: o.userId, clientKey: o.clientKey, serverRecordId: o.serverRecordId ?? null, reason: o.reason ?? null, lastError: o.lastError ?? null })), kv: keys.result }); };
    };
  })`),
};

await send("Page.enable");
await send("Runtime.enable");
await send("Network.enable");
await send("Emulation.setFocusEmulationEnabled", { enabled: true });
await ctx.viewport(Number(process.env.WIDTH ?? 1366), Number(process.env.HEIGHT ?? 900));

let result;
let failed = null;
try {
  const flow = (await import(pathToFileURL(path.resolve(flowFile)).href)).default;
  result = await flow(ctx);
} catch (e) {
  failed = e instanceof Error ? e.message : String(e);
  await ctx.shot("FAILED").catch(() => undefined);
}
console.log(JSON.stringify({ result, failed, at: await ctx.url().catch(() => null), dialogs, logs }, null, 2));
ws.close();
process.exit(failed ? 1 : 0);
