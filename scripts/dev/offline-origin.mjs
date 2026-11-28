// Dev-only: one address (http://localhost:4599) behind which the panel can be swapped while a browser keeps
// its cookies, its local database and its service worker — needed to check offline work end to end:
// the stand-in indicator exists only in the development build, the service worker only in the production
// build, and both must share one browser origin. The real preview address is never touched, so nobody's
// browser picks up a service worker for it.
//
//   node scripts/dev/offline-origin.mjs            (run in the background)
//   echo dev  > /tmp/qa/origin-mode    the panel's dev server answers          (default)
//   echo prod > /tmp/qa/origin-mode    the production build answers (artifacts/seabreeze-panel/dist/public,
//                                      built with PORT=22399 BASE_PATH=/)
//   echo down > /tmp/qa/origin-mode    nothing answers: every connection is dropped, the API included
//
// `/api` always goes to the API server (except in `down`).
import http from "node:http";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const PORT = Number(process.env.ORIGIN_PORT ?? 4599);
const MODE_FILE = process.env.MODE_FILE ?? "/tmp/qa/origin-mode";
const API = { host: "127.0.0.1", port: 8080 };
const DEV = { host: "127.0.0.1", port: 22399 };
const DIST = path.resolve("artifacts/seabreeze-panel/dist/public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".ico": "image/x-icon", ".webp": "image/webp" };

const mode = () => {
  try { return readFileSync(MODE_FILE, "utf8").trim() || "dev"; } catch { return "dev"; }
};

function forward(to, req, res) {
  const out = http.request({ ...to, method: req.method, path: req.url, headers: { ...req.headers, host: `${to.host}:${to.port}` } }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(res);
  });
  out.on("error", () => res.destroy());
  req.pipe(out);
}

function fromBuild(req, res) {
  const rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = path.join(DIST, rel);
  if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = path.join(DIST, "index.html"); // every screen is the same page
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
  createReadStream(file).pipe(res);
}

http
  .createServer((req, res) => {
    const m = mode();
    if (m === "down") return void req.socket.destroy();
    if (req.url.startsWith("/api/") || req.url === "/api") return forward(API, req, res);
    if (m === "prod") return fromBuild(req, res);
    forward(DEV, req, res);
  })
  .listen(PORT, "127.0.0.1", () => console.log(`offline QA origin on http://localhost:${PORT} (mode file ${MODE_FILE})`));
