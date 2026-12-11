import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { parsePort, checkPort, resolvePnpm } from "./startup-utils.mjs";

test("validates port range and format", () => {
  assert.equal(parsePort("5173"), 5173);
  for (const p of ["0", "-1", "65536", "1.5", "1e3", "abc"]) assert.throws(() => parsePort(p));
});
test("Windows pnpm JS entry uses Node without shell interpolation", () => {
  const entry = "C:\\Program Files\\nodejs\\node_modules\\pnpm\\bin\\pnpm.cjs";
  assert.deepEqual(resolvePnpm("win32", entry, "node.exe", p => p === entry), { command: "node.exe", prefix: [entry] });
});
test("Windows standalone executable and Unix launcher", () => {
  const entry = "C:\\Tools\\pnpm.exe";
  assert.deepEqual(resolvePnpm("win32", entry, "node.exe", p => p === entry), { command: entry, prefix: [] });
  assert.deepEqual(resolvePnpm("linux", undefined, "node", () => false), { command: "pnpm", prefix: [] });
});
test("occupied port is detected and free port is accepted", async () => {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, resolve); });
  const port = server.address().port;
  try { await assert.rejects(checkPort(port), /artıq istifadə olunur/); }
  finally { await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve())); }
  await checkPort(port);
});
