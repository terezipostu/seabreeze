/** Disposable local test only. Never connects to a running panel. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import express from "express";
import cookieParser from "cookie-parser";
import { prepareTestDatabase } from "@workspace/db/testing";

const base = new URL(process.env.DATABASE_URL ?? "");
assert.ok(base.hostname === "127.0.0.1" && base.pathname === "/postgres" && !base.search &&
  !process.env.TEST_DATABASE_URL && process.env.NODE_ENV !== "production", "Use a disposable local postgres instance");
const id = randomBytes(6).toString("hex");
process.env.SESSION_SECRET = randomBytes(32).toString("hex");
process.env.LOG_LEVEL = "silent";
process.env.DATABASE_URL = await prepareTestDatabase({ label: "load_" + id });
const { db, pool, usersTable } = await import("@workspace/db");
const { createSession } = await import("../src/lib/auth");
const { changed, closeLiveStreams } = await import("../src/lib/live-updates");
const { default: app } = await import("../src/app");
const users = await db.insert(usersTable).values(Array.from({ length: 100 }, (_, i) =>
  ({ username: "bench" + i, fullName: "Synthetic " + i, role: "admin" as const, passwordHash: "disabled" }))).returning();
await pool.query(`insert into records(operation_type, plate_number, entry_at, exit_at, net_kg, sender_company_name)
  select 'scale', 'TEST-' || n, now() - n * interval '1 minute', now() - (n-1) * interval '1 minute',
  1000+n, 'Demo-' || n%20 from generate_series(1,5000) n`);
await pool.query("analyze records");

// Provision distinct browser cookies against the throwaway DB via the normal
// session writer. Never expose this fixture as an application route.
const fixture = express();
fixture.use(cookieParser(process.env.SESSION_SECRET));
let issued = 0;
fixture.get("/" + id, async (_req, res) => {
  const user = users[issued++];
  if (!user) { res.sendStatus(404); return; }
  await createSession(res, user.id, randomBytes(32).toString("hex"));
  res.sendStatus(204);
});
const serve = async (api: typeof fixture) => {
  const server = api.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  return { server, url: "http://127.0.0.1:" + addr.port };
};
const setup = await serve(fixture);
const cookies: string[] = [];
try {
  for (const _ of users) {
    const r = await fetch(setup.url + "/" + id);
    assert.equal(r.status, 204);
    cookies.push(r.headers.get("set-cookie")!.split(";")[0]!);
  }
} finally { setup.server.close(); }

const { server, url } = await serve(app);
const paths = ["/api/dashboard/summary", "/api/hauling/dashboard", "/api/cargo/overview"];
async function read(i: number, path: string) {
  const start = performance.now();
  const r = await fetch(url + path, { headers: { cookie: cookies[i]! }, signal: AbortSignal.timeout(30000) });
  await r.json();
  assert.equal(r.status, 200, path + " gave " + r.status);
  return performance.now() - start;
}
try {
  assert.equal((await fetch(url + "/api/live/changes")).status, 401);
  const signal = AbortSignal.timeout(5000);
  const cookie = cookies[0]!;
  assert.equal((await fetch(url + "/api/live/changes", { headers: { cookie } })).status, 406);
  const live = await fetch(url + "/api/live/changes", { headers: { cookie, Accept: "text/event-stream" }, signal });
  assert.equal(live.status, 200);
  const stream = live.body!.getReader();
  const chunk = async () => new TextDecoder().decode((await stream.read()).value);
  assert.equal(await chunk(), "data: ready\n\n");
  changed("scale"); changed("scale"); changed("hauling");
  assert.equal(await chunk(), "data: scale,hauling\n\n");
  await stream.cancel();
  for (const path of paths) await read(0, path);
  for (const clients of [10, 30, 50, 100]) {
    const start = performance.now();
    const latencies = await Promise.all(cookies.slice(0, clients).map(async (_, i) => {
      const samples = [];
      for (let n = 0; n < paths.length; ++n) samples.push(await read(i, paths[(i + n) % paths.length]!));
      return samples;
    }));
    const sorted = latencies.flat().sort((a, b) => a - b);
    const pct = (n: number) => Math.round(sorted[Math.ceil(sorted.length * n) - 1]!);
    console.log(JSON.stringify({ clients, ok: sorted.length, p50: pct(.5), p95: pct(.95), max: pct(1), elapsedMs: Math.round(performance.now() - start) }));
  }
} finally {
  closeLiveStreams();
  server.close();
  await pool.end();
}
