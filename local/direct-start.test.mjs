import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";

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
  const run = mode => spawnSync(process.execPath, ["local/run.mjs", mode], { cwd, env, encoding: "utf8", timeout: 10000 });
  return { write, run };
}

test("index setup does not look for pnpm or Vite", t => {
  const { write, run } = fixture(t);
  write("local/read-indexes.mjs", "export function installReadIndexes() { console.log('indexes tested') }");
  const result = run("indexes");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /indexes tested/);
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
  // Stop the fixture before a real server starts.
  write("artifacts/seabreeze-panel/node_modules/vite/bin/vite.js",
    "if (process.argv.slice(2).join(' ') === 'build --config vite.config.ts' && process.env.VITE_SEABREEZE_LOCAL_BUILT === '1') console.log('panel built');process.exit(2)");
  const result = run("built");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /api built/);
  assert.match(result.stdout, /panel built/);
});
