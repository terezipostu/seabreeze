import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const template = readFileSync(new URL("../../sw/sw.template.js", import.meta.url), "utf8");
const scope = "https://panel.example.test/";
const previous = "sb-panel-001";
const current = "sb-panel-002";
const shared = "assets/shared-AZ12xy78.js";
const files = ["index.html", shared, "images/logo.svg",
  ...Array.from({ length: 12 }, (_, i) => 'assets/part' + i + '-0e2kEXeZ.js')];

function worker(broken?: string) {
  const stores = new Map<string, Map<string, string>>();
  const store = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name)!;
  };
  for (const file of ["index.html", shared, "images/logo.svg", "old.js"]) {
    store(previous).set(scope + file, "previous " + file);
  }
  const listeners: Record<string, (event: unknown) => void> = {};
  const requests: string[] = [];
  let active = 0, peak = 0, ready = false;
  runInNewContext(template.replace('"__VERSION__"', '"002"')
    .replace('"__FILES__"', JSON.stringify(files)).replace('"__SKIP__"', '["api","promo"]'), {
    URL, Response,
    self: {
      registration: { scope },
      addEventListener(type: string, fn: (event: unknown) => void) { listeners[type] = fn; },
      skipWaiting() { ready = true; },
      clients: { claim() {} },
    },
    caches: {
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
      open: async (name: string) => {
        const cache = store(name);
        return {
          async match(key: string) { return cache.has(key) ? new Response(cache.get(key)) : undefined; },
          async put(key: string, res: Response) { cache.set(key, await res.text()); },
        };
      },
    },
    async fetch(url: string | Request, opts: RequestInit) {
      if (typeof url !== "string") return new Response("network");
      requests.push(url);
      assert.equal(opts.priority, "low");
      assert.equal(opts.cache, url.includes("/assets/") ? "default" : "reload");
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      return new Response(url, { status: url === scope + broken ? 503 : 200 });
    },
  });
  return {
    requests, stores, store,
    stats: () => ({ active, peak, ready }),
    install: () => new Promise<void>((resolve) => listeners.install!({ waitUntil: resolve })),
    read(file: string) {
      let result: Promise<Response> | undefined;
      listeners.fetch!({
        request: new Request(scope + file),
        respondWith(value: Promise<Response>) { result = value; },
      });
      return result?.then(res => res.text());
    },
  };
}

test("offline update limits downloads, copies unchanged chunks and refreshes unversioned files", async () => {
  const w = worker();
  await w.install();
  assert.deepEqual(w.stats(), { active: 0, peak: 3, ready: true });
  assert.equal(w.requests.length, files.length - 1);
  assert.equal(w.store(current).size, files.length);
  assert.equal(w.store(current).get(scope + shared), "previous " + shared);
  assert.equal(w.store(current).get(scope + "images/logo.svg"), scope + "images/logo.svg");
  assert.equal(await w.read("index.html"), scope + "index.html");
  assert.equal(await w.read("old.js"), "previous old.js");
  w.store("sb-panel-003").set(scope + "future.js", "incomplete");
  w.store("other").set(scope + "external.js", "unrelated");
  assert.equal(await w.read("future.js"), "network");
  assert.equal(await w.read("external.js"), "network");
  assert.equal(w.read("api/auth/me"), undefined);
  assert.equal(w.read("promo/"), undefined);
});

test("a failed install drains writes and keeps the last working version", async () => {
  const w = worker("images/logo.svg");
  await assert.rejects(w.install(), /503/);
  assert.deepEqual(w.stats(), { active: 0, peak: 3, ready: false });
  assert.equal(w.stores.has(current), false);
  assert.equal(w.store(previous).get(scope + "index.html"), "previous index.html");
  assert.ok(w.requests.length < files.length - 1);
});
