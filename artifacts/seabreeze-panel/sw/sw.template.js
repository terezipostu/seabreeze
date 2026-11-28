/*
 * The panel's own files (the page, the scripts, the styles, the fonts, the
 * logo), kept in the browser so the panel opens — and opens again after a
 * reload — while the server cannot be reached.
 *
 * Written into the build by sw/plugin.ts, which fills in the three values
 * below. It answers only for the panel's files: a request to the API, or to
 * another section published under the same address, is never touched.
 */
const VERSION = "__VERSION__";
const FILES = "__FILES__";
const SKIP = "__SKIP__";

const PREFIX = "sb-panel-";
const CACHE = PREFIX + VERSION;
const SCOPE = new URL(self.registration.scope);
const urlOf = (file) => new URL(file, SCOPE).href;
const INDEX = urlOf("index.html");
const KNOWN = new Set(FILES.map(urlOf));

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // All of the version or none of it: a half-fetched version must never answer.
      await Promise.all(
        FILES.map(async (file) => {
          const res = await fetch(urlOf(file), { cache: "reload", credentials: "same-origin" });
          if (!res.ok) throw new Error("precache " + file + ": " + res.status);
          // Stored as a plain answer of its own: one that came through a redirect cannot answer a page load,
          // and the server's caching headers have no say over what is kept here.
          const type = res.headers.get("content-type") || "application/octet-stream";
          await cache.put(urlOf(file), new Response(await res.blob(), { status: 200, headers: { "content-type": type } }));
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const older = (await caches.keys()).filter((name) => name.startsWith(PREFIX) && name !== CACHE).sort();
      // The version before this one stays: a page that was open during the update still asks for its files.
      older.pop();
      await Promise.all(older.map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  const rel = url.pathname.slice(SCOPE.pathname.length);
  if (SKIP.some((prefix) => rel === prefix || rel.startsWith(prefix + "/"))) return;

  const plain = url.origin + url.pathname;
  if (req.mode === "navigate") {
    // Every screen of the panel is the same page; a file of the panel opened on its own is that file.
    event.respondWith(fromCache(KNOWN.has(plain) ? plain : INDEX, req));
    return;
  }
  event.respondWith(fromCache(plain, req));
});

/** The kept copy first — of this version, then of the one before — and the network only for what is not kept. */
async function fromCache(key, req) {
  const current = await caches.open(CACHE);
  const hit = (await current.match(key)) || (await caches.match(key));
  return hit || fetch(req);
}
