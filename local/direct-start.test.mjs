import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { botSettings } from "./bot-gateway.mjs";

// Simulate a Windows Explorer start without an npm/PowerShell profile.
// No database, user .env, or package manager should be touched by these checks.
function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), "sb panel & test "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (file, data) => {
    const full = path.join(cwd, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, data);
  };
  cpSync(new URL("./", import.meta.url), path.join(cwd, "local"), { recursive: true });
  write(".env", "DATABASE_URL=mock\nSESSION_SECRET=test\nPANEL_PORT=17845\nAPI_PORT=17846\n");
  const env = { ...process.env, PATH: path.join(cwd, "empty") };
  delete env.npm_execpath;
  delete env.SEABREEZE_REGISTRATION_GUARD;
  const run = (...args) => spawnSync(process.execPath, ["local/run.mjs", ...args], { cwd, env, encoding: "utf8", timeout: 10000 });
  return { write, run };
}

test("index setup does not look for pnpm or Vite", t => {
  const { write, run } = fixture(t);
  write("local/read-indexes.mjs", "export function installReadIndexes() { console.log('indexes tested') }");
  const result = run("indexes");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /indexes tested/);
});

test("the optional bot preflight checks local settings without starting the API or displaying secrets", t => {
  const { write, run } = fixture(t);
  const env = { SEABREEZE_BOT_PORT: "8787", SESSION_SECRET: "private-session".repeat(3),
    DATABASE_URL: "private-database", WHATSAPP_PHONE_NUMBER_ID: "123456789012345",
    WHATSAPP_VERIFY_TOKEN: "private-verify", WHATSAPP_APP_SECRET: "private-secret",
    WHATSAPP_ACCESS_TOKEN: "private-access", PUBLIC_APP_URL: "https://bot.example.org/", LOCAL_STORAGE_DIR: "./local-data" };
  const check = settings => botSettings(settings, 8080, 5173);
  assert.equal(check({}), null);
  assert.deepEqual(check(env), { port: 8787, origin: "https://bot.example.org" });
  for (const url of ["http://bot.example.org", "https://user:pass@bot.example.org", "https://localhost",
    "https://127.0.0.1", "https://bot.example.org/api/bot/webhook", "https://bot.example.org?token=a"]) {
    assert.throws(() => check({ ...env, PUBLIC_APP_URL: url }), /PUBLIC_APP_URL/);
  }
  for (const port of ["8080", "5173", "0", "1.2"]) assert.throws(() => check({ ...env, SEABREEZE_BOT_PORT: port }));
  assert.throws(() => check({ ...env, WHATSAPP_PHONE_NUMBER_ID: "+994000000000" }), /PHONE_NUMBER_ID/);
  assert.throws(() => check({ ...env, PRIVATE_OBJECT_DIR: "unused" }), /PRIVATE_OBJECT_DIR/);
  function probe(overrides) {
    write(".env", Object.entries({ ...env, ...overrides }).map(([k, v]) => k + "=" + v).join("\n"));
    const result = run("bot-check");
    assert.doesNotMatch(result.stdout + result.stderr, /private-|123456789012345/);
    return result;
  }
  const missing = probe({ WHATSAPP_VERIFY_TOKEN: "" });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /WHATSAPP_VERIFY_TOKEN/);
  const ready = probe({ PRIVATE_OBJECT_DIR: "" });
  assert.equal(ready.status, 0, ready.stderr);
  assert.ok(ready.stdout.includes("https://bot.example.org/api/bot/webhook"));
  assert.ok(ready.stdout.includes("http://127.0.0.1:8787"));
  const duplicate = probe({ PRIVATE_OBJECT_DIR: "\nWHATSAPP_APP_SECRET=private-second" });
  assert.match(duplicate.stderr, /DUPLICATE_APP_SECRET/);
});

test("a missing install is distinguished from an inaccessible pnpm command", t => {
  const { run } = fixture(t);
  const result = run("built");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /paketləri natamamdır/);
});

test("local builds use installed Node tools with no pnpm on PATH", t => {
  const { write, run } = fixture(t);
  write("artifacts/api-server/node_modules/esbuild/index.js", "");
  write("artifacts/api-server/build.mjs", "import fs from 'node:fs';fs.mkdirSync('dist');fs.writeFileSync('dist/index.mjs','');console.log('api built');");
  write("artifacts/seabreeze-panel/node_modules/vite/package.json", "{}");
  write("local/read-indexes.mjs", "export function installReadIndexes() { console.log('unexpected index check') }");
  // Stop the fixture before a real server starts.
  write("artifacts/seabreeze-panel/node_modules/vite/bin/vite.js",
    "if (process.argv.slice(2).join(' ') === 'build --config vite.config.ts' && process.env.VITE_SEABREEZE_LOCAL_BUILT === '1') console.log('panel built');process.exit(2)");
  const result = run("built");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /api built/);
  assert.match(result.stdout, /panel built/);
  assert.doesNotMatch(result.stdout, /unexpected index check/);
});

test("both compilers can run together and a failed build cannot start either server", t => {
  const { write, run } = fixture(t);
  write("artifacts/api-server/node_modules/esbuild/index.js", "");
  write("artifacts/seabreeze-panel/node_modules/vite/package.json", "{}");
  // Each builder must see its peer before it can finish.
  const barrier = `
    const fs = await import('node:fs');
    fs.writeFileSync('started', '');
    for (let i = 0; i < 200 && !fs.existsSync(other); ++i)
      await new Promise(resolve => setTimeout(resolve, 20));
    if (!fs.existsSync(other)) throw new Error('peer unavailable');
  `;
  write("artifacts/api-server/build.mjs", `
    const other = '../seabreeze-panel/started';
    ${barrier}
    for (let i = 0; i < 200 && !fs.existsSync('../../started'); ++i)
      await new Promise(resolve => setTimeout(resolve, 20));
    if (!fs.existsSync('../../started')) throw new Error('index check unavailable');
    await new Promise(resolve => setTimeout(resolve, 120));
    fs.mkdirSync('dist');
    fs.writeFileSync('dist/index.mjs', 'console.log("unexpected API start")');
    console.log('API finished');
  `);
  write("artifacts/seabreeze-panel/node_modules/vite/bin/vite.js", `
    (async () => {
      const other = '../api-server/started';
      ${barrier}
      process.exit(7);
    })();
  `);
  write("local/read-indexes.mjs", `
    export async function installReadIndexes() {
      const other = 'artifacts/api-server/started';
      ${barrier}
      console.log('checked indexes');
      throw new Error('sensitive database details');
    }
  `);
  write("local/registration-guard.mjs", `
    export async function installRegistrationGuard() {
      console.log('checked registration');
      throw new Error('private installation error');
    }
  `);
  const result = run("built", "--check-indexes");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /checked registration/);
  assert.match(result.stderr, /Sürətli qeydiyyat funksiyası qurulmadı/);
  assert.doesNotMatch(result.stderr, /private installation error/);
  assert.match(result.stdout, /checked indexes/);
  assert.match(result.stderr, /İndekslər tam qurulmadı/);
  assert.doesNotMatch(result.stderr, /sensitive database details/);
  assert.match(result.stdout, /API finished/);
  assert.match(result.stderr, /Panel yığılmadı \(7\)/);
  assert.doesNotMatch(result.stdout, /unexpected API start|Panel ünvanı/);
});
