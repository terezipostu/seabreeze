import { localTimings } from "./timing.mjs";
import { botRequestHeaders, botResponseHeaders, botRoute } from "./bot-gateway.mjs";
import http from "node:http";
import path from "node:path";
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".gif": "image/gif", ".ico": "image/x-icon", ".woff": "font/woff",
  ".woff2": "font/woff2", ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm", ".pdf": "application/pdf", ".mp4": "video/mp4",
};
const HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]);

function end(res, status, message) {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(message);
}

function cleanHeaders(headers) {
  const omit = new Set(HOP);
  for (const item of String(headers.connection ?? "").split(",")) omit.add(item.trim().toLowerCase());
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !omit.has(name.toLowerCase())));
}

// Only the fixed loopback API is a proxy target. No URL-controlled destination.
function proxy(req, res, apiPort, botOrigin) {
  const headers = botOrigin ? botRequestHeaders(req.headers, botOrigin) : cleanHeaders(req.headers);
  if (!botOrigin) {
    for (const name of Object.keys(headers)) {
      if (name === "forwarded" || name.startsWith("x-forwarded-")) delete headers[name];
    }
  }
  // The API already trusts one proxy hop. Do not accept a client-supplied IP.
  if (req.socket.remoteAddress) headers["x-forwarded-for"] = req.socket.remoteAddress;
  const upstream = http.request({ hostname: "127.0.0.1", port: apiPort,
    path: req.url, method: req.method, headers }, (reply) => {
    res.writeHead(reply.statusCode ?? 502, botOrigin ? botResponseHeaders(reply.headers) : cleanHeaders(reply.headers));
    reply.on("error", () => res.destroy());
    reply.pipe(res);
  });
  upstream.on("error", () => {
    if (!res.headersSent) end(res, 502, "API unavailable");
    else res.destroy();
  });
  req.on("aborted", () => upstream.destroy());
  req.on("error", () => upstream.destroy());
  res.on("close", () => { if (!res.writableFinished) upstream.destroy(); });
  req.pipe(upstream);
}

// Serve only known files in the compiled directory. No source, dotfiles,
// symlinks, source maps, or service worker in this first local build mode.
async function fileMap(root, prefix = "") {
  const map = new Map();
  const pending = [];
  for (const entry of await readdir(path.join(root, prefix), { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      for (const [key, value] of await fileMap(root, rel)) map.set(key, value);
    } else if (entry.isFile() && !rel.endsWith(".map") && rel !== "sw.js") {
      const file = path.join(root, rel);
      pending.push({ rel, file });
    }
  }
  // Compiled JS/CSS has several representations. Bound the metadata work
  // instead of waiting for each file individually or queuing the whole build.
  for (let i = 0; i < pending.length; i += 16) {
    await Promise.all(pending.slice(i, i + 16).map(async ({ rel, file }) => {
      map.set(`/${rel}`, { file, size: (await stat(file)).size });
    }));
  }
  return map;
}

function representation(files, pathname, header) {
  const weights = new Map();
  for (const item of (header || "").toLowerCase().split(",")) {
    const [name, ...params] = item.trim().split(/\s*;\s*/);
    const q = params.find(v => v.startsWith("q="));
    const weight = q === undefined ? 1 : Number(q.slice(2));
    weights.set(name, weight >= 0 && weight <= 1 ? weight : 0);
  }
  let match = null;
  let best = 0;
  for (const [name, suffix] of [["br", ".br"], ["gzip", ".gz"], ["identity", ""]]) {
    const asset = files.get(pathname + suffix);
    const fallback = name === "identity" ? (weights.get("*") === 0 ? 0 : 1) : weights.get("*") ?? 0;
    const weight = weights.get(name) ?? fallback;
    if (asset && weight > best) {
      best = weight;
      match = { asset, encoding: suffix ? name : null };
    }
  }
  return match;
}

export async function createBuiltPanel({ root, apiPort, measure, botOrigin }) {
  const files = await fileMap(root);
  const index = files.get("/index.html");
  if (!index) throw new Error("Compiled panel index.html missing");
  return http.createServer((req, res) => {
    const raw = req.url ?? "";
    if (!raw.startsWith("/") || raw.startsWith("//")) return end(res, 400, "Invalid path");
    const rawPath = raw.split("?", 1)[0];
    if (botOrigin) {
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("X-Frame-Options", "DENY");
      const route = botRoute(rawPath, req.method);
      if (!route) return end(res, 404, "Not found");
      if (route === "api") {
        if (req.headers.origin && req.headers.origin !== botOrigin) return end(res, 403, "Forbidden");
        if (req.method === "POST" && (req.headers["content-encoding"] ||
            !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? ""))) {
          return end(res, 415, "Expected JSON");
        }
        return proxy(req, res, apiPort, botOrigin);
      }
      if (route === "page") req.headers.accept = "text/html";
    }
    if (rawPath === "/api" || rawPath.startsWith("/api/")) {
      measure?.(rawPath, res, req.method);
      return proxy(req, res, apiPort);
    }
    // Encoded path separators, dot segments and control characters are never file names.
    let pathname;
    try { pathname = decodeURIComponent(rawPath); }
    catch { return end(res, 400, "Invalid path"); }
    if (/%(?:2f|5c)/i.test(rawPath) || /[\\\x00-\x1f\x7f]/.test(pathname) ||
        pathname.split("/").some(s => s === "." || s === "..")) return end(res, 400, "Invalid path");
    if (pathname === "/api" || pathname.startsWith("/api/")) return end(res, 400, "Invalid API path");
    if (req.method !== "GET" && req.method !== "HEAD") return end(res, 405, "Method not allowed");
    const nav = pathname === "/" || (String(req.headers.accept ?? "").includes("text/html") &&
      !path.posix.extname(pathname) && !pathname.startsWith("/assets/") &&
      !pathname.startsWith("/src/") && !pathname.startsWith("/node_modules/") &&
      !pathname.split("/").some(s => s.startsWith(".")));
    const original = files.get(pathname) ?? (nav ? index : undefined);
    if (!original || /\.(br|gz)$/i.test(pathname)) return end(res, 404, "Not found");
    const text = /^\/assets\/[^/]+\.(css|js)$/.test(pathname);
    const selected = text ? representation(files, pathname, req.headers["accept-encoding"]) : { asset: original, encoding: null };
    if (!selected) return end(res, 406, "No acceptable encoding");
    const { asset, encoding } = selected;
    // Only content-addressed Vite assets survive a reload. HTML and API
    // responses never inherit this policy.
    const immutable = /^\/assets\/[^/]+-[a-zA-Z0-9_-]{8,}\.(?:css|js|woff2?|png|svg|webp)$/.test(pathname);
    res.writeHead(200, { ...(text ? { vary: "Accept-Encoding" } : {}), ...(encoding ? { "content-encoding": encoding } : {}),
      "content-type": MIME[path.extname(original.file).toLowerCase()] ?? "application/octet-stream",
      "content-length": asset.size, "cache-control": immutable ? "private, max-age=31536000, immutable" : "no-store", "x-content-type-options": "nosniff" });
    if (req.method === "HEAD") return res.end();
    const stream = createReadStream(asset.file);
    stream.on("error", () => res.destroy());
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [root, panelPort, apiPort, botPort, botOrigin] = process.argv.slice(2);
  try {
    const measure = process.env.SEABREEZE_LOCAL_TIMING === "1" ? localTimings() : undefined;
    const server = await createBuiltPanel({ root, apiPort: Number(apiPort), measure });
    if (botPort) {
      if (!botOrigin || new URL(botOrigin).protocol !== "https:") throw new Error("Missing HTTPS origin");
      const bot = await createBuiltPanel({ root, apiPort: Number(apiPort), botOrigin });
      bot.on("error", err => { console.error("Bot portu açılmadı.", err.code); process.exit(1); });
      bot.listen(Number(botPort), "127.0.0.1", () => console.log("WhatsApp üçün lokal port hazırdır — " + botPort));
    }
    server.on("error", err => { console.error("Built panel failed:", err.code ?? "unknown"); process.exit(1); });
    server.listen(Number(panelPort), "0.0.0.0", () => console.log("Compiled panel listening on " + panelPort));
  } catch { console.error("Compiled panel could not start"); process.exitCode = 1; }
}
