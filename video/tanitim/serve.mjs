// Local, read-only preview of the panel's production build for filming.
// Serves artifacts/seabreeze-panel/dist/public with an SPA fallback and
// proxies /api/* to the running API server (dev workflow, port 8080).
// Nothing here touches application code or data.
//
// Usage: node video/tanitim/serve.mjs            (listens on 127.0.0.1:4310)
//        FILM_PORT=4400 API_PORT=8080 node video/tanitim/serve.mjs
import http from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "../../artifacts/seabreeze-panel/dist/public");
const PORT = Number(process.env.FILM_PORT ?? 4310);
const API_PORT = Number(process.env.API_PORT ?? 8080);

if (!existsSync(path.join(ROOT, "index.html"))) {
  console.error(`Panel build not found at ${ROOT} — run: cd artifacts/seabreeze-panel && PORT=22399 BASE_PATH=/ pnpm run build`);
  process.exit(1);
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json", ".txt": "text/plain; charset=utf-8",
};

function proxy(req, res) {
  const up = http.request(
    { host: "127.0.0.1", port: API_PORT, method: req.method, path: req.url, headers: { ...req.headers, host: `127.0.0.1:${API_PORT}` } },
    (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); },
  );
  up.on("error", (err) => { res.writeHead(502, { "content-type": "text/plain" }); res.end(`API proxy error: ${err.message}`); });
  req.pipe(up);
}

function serveFile(file, res) {
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, { "content-type": MIME[ext] ?? "application/octet-stream", "cache-control": "no-store" });
  createReadStream(file).pipe(res);
}

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return proxy(req, res);
    const safe = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
    const file = path.join(ROOT, safe);
    if (file.startsWith(ROOT) && existsSync(file) && statSync(file).isFile()) return serveFile(file, res);
    return serveFile(path.join(ROOT, "index.html"), res);
  })
  .listen(PORT, "127.0.0.1", () => console.log(`film preview: http://127.0.0.1:${PORT}  (api → 127.0.0.1:${API_PORT})`));
