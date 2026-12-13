import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { databaseRegion, localTimings, measureDatabase } from "./timing.mjs";

test("database timing ignores setup, reports a numeric median and releases the connection", async () => {
  const times = [1, 98, 100, 102, 105, 115];
  const calls = [];
  const create = () => ({
    on() {}, async connect() { calls.push("open"); }, async end() { calls.push("close"); },
    async query(sql) { calls.push(sql); },
  });
  assert.equal(await measureDatabase("test", create, () => times.shift()), "10.0");
  assert.deepEqual(calls, ["open", "select 1", "select 1", "select 1", "select 1", "close"]);
  await assert.rejects(measureDatabase("test", () => ({ ...create(), async query() { throw new Error("offline"); } })));
  assert.equal(calls.at(-1), "close");
});

test("only three completed successful requests for each known route are logged, even in parallel", () => {
  const log = [];
  const measure = localTimings(line => log.push(line));
  const request = (path, statusCode) => {
    const response = Object.assign(new EventEmitter(), { statusCode });
    measure(path, response);
    return response;
  };
  request("/api/auth/me", 401).emit("finish");
  request("/api/private-data", 200).emit("finish");
  request("/api/records", 200).emit("close");
  assert.equal(log.length, 0);
  const pending = Array.from({ length: 6 }, () => request("/api/records", 200));
  for (const r of pending) r.emit("finish");
  request("/api/auth/me", 200).emit("finish");
  assert.equal(log.length, 4);
  for (const s of log.slice(0, 3)) assert.match(s, /^\[Sürət\] Qeydlər API — \d+ ms$/);
  assert.match(log[3], /Sessiya API/);
});

test("proxy measures successful requests and strips the entire query before measurement", async t => {
  const { createServer } = await import("node:http");
  const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { createBuiltPanel } = await import("./panel-built.mjs");
  const root = await mkdtemp(join(tmpdir(), "timing-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "index.html"), "<html></html>");
  async function listen(server) {
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return server.address().port;
  }
  const apiPort = await listen(createServer((_req, res) => res.end("ok")));
  const lines = [];
  const measure = localTimings(line => lines.push(line));
  const port = await listen(await createBuiltPanel({ root, apiPort, measure }));
  const response = await fetch("http://127.0.0.1:" + port + "/api/records?search=private");
  assert.equal(await response.text(), "ok");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[Sürət\] Qeydlər API — \d+ ms$/);
});

test("list timings distinguish reads from changes, with fixed labels only", () => {
  const log = [];
  const measure = localTimings(line => log.push(line));
  const send = (path, method) => {
    const response = Object.assign(new EventEmitter(), { statusCode: 200 });
    measure(path, response, method);
    response.emit("finish");
  };
  for (const path of ["/api/users", "/api/users/bot-numbers", "/api/vehicles", "/api/drivers", "/api/activity", "/api/warehouse/requests"]) {
    send(path, "POST");
    send(path, "GET");
  }
  send("/api/auth/login", "POST");
  assert.equal(log.length, 7);
  assert.ok(log.every(line => !line.includes("/api/")));
  assert.match(log[6], /Giriş API/);
});

test("region output is limited to a recognised pooler region, never a URL", () => {
  assert.equal(databaseRegion("postgresql://user@aws-0-ap-northeast-1.pooler.supabase.com:5432/example"), "ap-northeast-1");
  for (const unknown of ["", "not a URL", "postgres://localhost/db", "postgres://db.example.supabase.co",
    "postgres://aws-1-eu-west-3.pooler.supabase.com.test", "https://aws-0-eu-west-1.pooler.supabase.com"]) {
    assert.equal(databaseRegion(unknown), undefined);
  }
});
