// Dev-only: sign in to the panel in headless Chromium and screenshot routes.
// Usage: USER=op_1c PASS=... ROUTES=/,/records/new OUT=/tmp/shots node scripts/dev/cdp-shoot.mjs
// Optional: ACTIONS_<index>=js   (JS evaluated on that route before the shot, e.g. click a button); WIDTH/HEIGHT for the viewport
//           HOVER_<index>="sel >> sel >> …"  (the real mouse pointer travels in a straight line from each element's centre to the next, after ACTIONS;
//                                             HOVER_STEP_MS sets the pause between its 16 steps, default 45 — raise it to imitate a slow hand)
//           PROBE_<index>=js    (JS evaluated right before the shot; its value is printed under "probes")
//           MEDIA_<index>=print (the route is shot the way it goes to paper); KEY_<index>=Escape (a real key press after ACTIONS and HOVER)
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";

const BASE = process.env.BASE ?? `https://${process.env.REPLIT_DEV_DOMAIN}`;
const USER = process.env.USER_NAME ?? process.env.USER ?? "admin";
const PASS = process.env.PASS;
const ROUTES = (process.env.ROUTES ?? "/").split(",");
const OUT = process.env.OUT ?? "/tmp/shots";
const PROFILE = `/tmp/chrome-prof-${process.pid}`;
const PORT = 9222 + (process.pid % 500);
if (!PASS) throw new Error("PASS is required");
mkdirSync(OUT, { recursive: true });

const chrome = spawn("/repl/tools/bin/chromium", [
  "--headless=new", "--no-sandbox", "--disable-gpu", `--window-size=${process.env.WIDTH ?? 1366},${process.env.HEIGHT ?? 900}`,
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function targets() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json`); return await r.json(); } catch { await sleep(250); }
  }
  throw new Error("chrome did not start");
}
const page = (await targets()).find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0; const pending = new Map(); const logs = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Runtime.consoleAPICalled" && (m.params.type === "error" || m.params.type === "warning")) logs.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
  if (m.method === "Runtime.exceptionThrown") logs.push("EXC " + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
};
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
const shot = async (name) => { const r = await send("Page.captureScreenshot", { format: "jpeg", quality: 70 }); writeFileSync(`${OUT}/${name}.jpg`, Buffer.from(r.result.data, "base64")); };
const nav = async (url) => { await send("Page.navigate", { url }); await sleep(1800); };
const waitFor = async (selector, ms = 20000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)) return true; await sleep(250); }
  throw new Error(`timeout waiting for ${selector}`);
};

await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: Number(process.env.WIDTH ?? 1366), height: Number(process.env.HEIGHT ?? 900), deviceScaleFactor: Number(process.env.SCALE ?? 1), mobile: false });

// ---- login
await nav(`${BASE}/login`);
await waitFor('[data-testid="button-login"]');
await shot("00-login");
await evaluate(`(() => {
  const set = (sel, v) => { const el = document.querySelector(sel); const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; s.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); };
  set('[data-testid="input-username"]', ${JSON.stringify(USER)});
  set('[data-testid="input-password"]', ${JSON.stringify(PASS)});
  document.querySelector('[data-testid="button-login"]').click();
})()`);
await waitFor('[data-testid="screen-departments"], [data-testid="link-nav-home"], nav', 20000).catch(() => {});
await sleep(1500);

// ---- real pointer movement (hover menus): centre of each element in turn, in small steps so the gaps between them are crossed too
const probes = {};
const centre = async (selector) => {
  await waitFor(selector, 8000);
  return evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
};
const moveTo = (x, y) => send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, pointerType: "mouse" });
const STEP_MS = Number(process.env.HOVER_STEP_MS ?? 45);
async function travel(selectors) {
  let at = null;
  for (const selector of selectors) {
    const to = await centre(selector);
    if (at) for (let k = 1; k < 16; k++) { await moveTo(at.x + ((to.x - at.x) * k) / 16, at.y + ((to.y - at.y) * k) / 16); await sleep(STEP_MS); }
    await moveTo(to.x, to.y);
    await sleep(500);
    at = to;
  }
}

// ---- routes
for (let i = 0; i < ROUTES.length; i++) {
  const route = ROUTES[i];
  await nav(`${BASE}${route}`);
  const action = process.env[`ACTIONS_${i}`];
  await waitFor("main, [data-testid]", 20000).catch(() => {});
  await sleep(800);
  if (action) { await evaluate(action); await sleep(1500); }
  const hover = process.env[`HOVER_${i}`];
  if (hover) await travel(hover.split(">>").map((x) => x.trim()).filter(Boolean));
  const key = process.env[`KEY_${i}`];
  if (key) {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key, code: key });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key });
    await sleep(900);
  }
  const media = process.env[`MEDIA_${i}`];
  await send("Emulation.setEmulatedMedia", { media: media ?? "" });
  if (media) await sleep(400);
  const probe = process.env[`PROBE_${i}`];
  if (probe) probes[i] = await evaluate(probe);
  await shot(`${String(i + 1).padStart(2, "0")}-${route.replace(/[^a-z0-9]+/gi, "_") || "root"}`);
}
console.log(JSON.stringify({ title: await evaluate("document.title"), url: await evaluate("location.href"), probes, logs }, null, 2));
ws.close(); chrome.kill();
await sleep(500);
try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}
