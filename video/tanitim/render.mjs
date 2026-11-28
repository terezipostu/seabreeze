// Renders the film frame by frame: headless Chromium shows comp/index.html,
// `seek(t)` is called for every frame and the 1920×1080 screenshot is piped
// into ffmpeg (libx264, CFR 60 fps). Produces a video-only master; mix.mjs adds
// the sound. Frames are deterministic, so the work can be split into shards
// that run in parallel and are concatenated losslessly afterwards.
//
// Usage:
//   node video/tanitim/render.mjs --out generated-artifacts/tanitim/render/video.mp4
//   node video/tanitim/render.mjs --shard 0/3 --out .../part-0.mp4        (parallel)
//   node video/tanitim/render.mjs --from 12 --to 17 --png /tmp/frames      (debug stills, 1 per second)
import { spawn } from "node:child_process";
import http from "node:http";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const GEN = path.resolve(here, "../../generated-artifacts/tanitim");
const COMP = path.join(here, "comp");
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => (a.startsWith("--") ? [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true] : null)).filter(Boolean));

const tl = JSON.parse(readFileSync(path.join(GEN, "timeline.json"), "utf8"));
const FPS = tl.film.fps, W = tl.film.width, H = tl.film.height;
const totalFrames = Math.round(tl.total * FPS);
let f0 = 0, f1 = totalFrames;
if (args.shard) { const [i, n] = args.shard.split("/").map(Number); f0 = Math.floor((totalFrames * i) / n); f1 = Math.floor((totalFrames * (i + 1)) / n); }
if (args.from) f0 = Math.round(Number(args.from) * FPS);
if (args.to) f1 = Math.min(totalFrames, Math.round(Number(args.to) * FPS));
const step = args.png ? (Number(args.step) || FPS) : 1;

// ------------------------------------------------------------ static server
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2", ".mp3": "audio/mpeg" };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);
  const file = url.startsWith("/comp/") ? path.join(COMP, url.slice(6)) : url.startsWith("/gen/") ? path.join(GEN, url.slice(5)) : null;
  if (!file || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const PORT = server.address().port;

// ------------------------------------------------------------ chromium + CDP
const PROFILE = `/tmp/film-render-${process.pid}`;
const DBG = 9700 + (process.pid % 250);
const chrome = spawn("/repl/tools/bin/chromium", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", "--disable-lcd-text",
  "--font-render-hinting=none", "--disable-font-subpixel-positioning", `--window-size=${W},${H}`, `--remote-debugging-port=${DBG}`, `--user-data-dir=${PROFILE}`, "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function targets() { for (let i = 0; i < 80; i++) { try { return await (await fetch(`http://127.0.0.1:${DBG}/json`)).json(); } catch { await sleep(250); } } throw new Error("chrome did not start"); }
const page = (await targets()).find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0; const pending = new Map(); const pageErrors = [];
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === "Runtime.exceptionThrown") pageErrors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); };
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => { const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error("evaluate failed: " + (r.result.exceptionDetails.exception?.description ?? expression)); return r.result?.result?.value; };

await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: `http://127.0.0.1:${PORT}/comp/index.html` });
await sleep(500);
for (let i = 0; i < 40 && !(await evaluate("typeof window.load === 'function'")); i++) await sleep(250);
const info = await evaluate(`window.load('/gen/timeline.json')`);
if (pageErrors.length) throw new Error("page errors: " + pageErrors.join("\n"));
console.log(`comp loaded: ${info.scenes} scenes, ${info.total}s; rendering frames ${f0}..${f1 - 1} of ${totalFrames}`);

// ------------------------------------------------------------ output
let ff = null; let out;
if (args.png) { mkdirSync(args.png, { recursive: true }); }
else {
  out = args.out ?? path.join(GEN, "render", "video.mp4");
  mkdirSync(path.dirname(out), { recursive: true });
  ff = spawn("ffmpeg", [
    "-y", "-hide_banner", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-i", "pipe:0", "-an",
    "-vf", "scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p",
    "-c:v", "libx264", "-preset", "slow", "-crf", "14", "-maxrate", "25M", "-bufsize", "50M", "-profile:v", "high", "-level", "4.2",
    "-pix_fmt", "yuv420p", "-r", String(FPS), "-g", String(FPS * 2), "-keyint_min", String(FPS), "-sc_threshold", "0",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    "-fps_mode", "cfr", "-movflags", "+faststart", out,
  ], { stdio: ["pipe", "inherit", "inherit"] });
}
const write = (buf) => new Promise((res) => { if (ff.stdin.write(buf)) res(); else ff.stdin.once("drain", res); });

const started = Date.now();
for (let f = f0; f < f1; f += step) {
  const t = f / FPS;
  await evaluate(`window.seek(${t})`);
  const r = await send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false });
  const buf = Buffer.from(r.result.data, "base64");
  if (args.png) writeFileSync(path.join(args.png, `f${String(f).padStart(6, "0")}_${t.toFixed(2)}s.png`), buf);
  else await write(buf);
  const done = (f - f0) / step + 1;
  if (done % 300 === 0 || f + step >= f1) { const el = (Date.now() - started) / 1000; console.log(`  ${f + 1}/${f1} frames, ${(done / el).toFixed(1)} fps, eta ${Math.round(((f1 - f - 1) / step) / (done / el))}s`); }
}
if (ff) { ff.stdin.end(); await new Promise((r) => ff.on("close", r)); }
if (pageErrors.length) console.log("page errors:", pageErrors.slice(0, 5));
ws.close(); chrome.kill(); server.close();
await sleep(300);
try { (await import("node:fs")).rmSync(PROFILE, { recursive: true, force: true }); } catch {}
console.log("done", args.png ?? out);
