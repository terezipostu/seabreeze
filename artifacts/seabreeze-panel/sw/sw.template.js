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

// A busy first load still needs sockets for the user's login and first screen.
// Only Vite content-addressed assets are identical across releases.
const IMMUTABLE = /^assets\/[^/]+-[a-zA-Z0-9_-]{8,}\.(?:css|js|woff2?|png|svg|webp)$/;
const MAX_DOWNLOADS = 3;

async function previousCache() {
  const name = (await caches.keys()).filter((key) => key.startsWith(PREFIX) && key < CACHE).sort().pop();
  return name ? caches.open(name) : null;
}

async function storeFile(cache, previous, file) {
  const url = urlOf(file);
  const immutable = IMMUTABLE.test(file);
  const hit = immutable && previous && await previous.match(url);
  if (hit) return cache.put(url, hit);
  const res = await fetch(url, {
    cache: immutable ? "default" : "reload", credentials: "same-origin", priority: "low",
  });
  if (!res.ok) throw new Error("precache " + file + ": " + res.status);
  // A redirect response cannot answer a navigation. Store a plain response.
  const type = res.headers.get("content-type") || "application/octet-stream";
  if (immutable && type.toLowerCase().startsWith("text/html")) {
    throw new Error("HTML returned for " + file);
  }
  await cache.put(url, new Response(await res.blob(), { headers: { "content-type": type } }));
}

async function install() {
  const previous = await previousCache();
  const cache = await caches.open(CACHE);
  let next = 0;
  let failure;
  async function download() {
    while (!failure && next < FILES.length) {
      const file = FILES[next++];
      try {
        await storeFile(cache, previous, file);
      } catch (error) {
        failure = error || new Error("precache " + file);
      }
    }
  }
  // Wait for outstanding writes before removing an incomplete version.
  await Promise.all(Array.from({ length: MAX_DOWNLOADS }, download));
  if (failure) {
    await caches.delete(CACHE);
    throw failure;
  }
  await self.skipWaiting();
}

self.addEventListener("install", (event) => event.waitUntil(install()));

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
  const hit = await current.match(key);
  if (hit) return hit;
  // Never read from an unrelated cache or from a newer install in progress.
  if (!KNOWN.has(key)) {
    const previous = await previousCache();
    const old = previous && await previous.match(key);
    if (old) return old;
  }
  return fetch(req);
}
