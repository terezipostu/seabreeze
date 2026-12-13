import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Tiny standalone Git history, even in CI checkouts missing the production base.
function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), "sb office & install "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  const write = (name, contents) => {
    mkdirSync(path.dirname(file(name)), { recursive: true });
    writeFileSync(file(name), contents);
  };
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "independent-system");
  git("config", "user.name", "Test");
  git("config", "user.email", "fixture@localhost");
  git("config", "commit.gpgSign", "false");
  git("config", "core.autocrlf", "false");
  write(".gitignore", "node_modules\n.cache/\n.env\n");
  write(".env", "local settings");
  write("artifacts/api-server/package.json", '{"dependencies":{"@workspace/db":"workspace:*"}}');
  write("artifacts/api-server/node_modules/pg/index.js", "installed");
  write("artifacts/seabreeze-panel/package.json", '{"devDependencies":{"@workspace/api-client-react":"workspace:*"}}');
  for (const k of ["api-client-react", "api-zod", "db", "scale"]) write("lib/" + k + "/package.json", "{}");
  write("local/run.mjs", "base");
  write("pnpm-lock.yaml", "base");
  git("add", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  git("switch", "-q", "-c", "release");
  write("local/run.mjs", "official");
  write("local/startup-utils.mjs", readFileSync(new URL("./startup-utils.mjs", import.meta.url)));
  write("local/release-copy.cjs", readFileSync(new URL("./release-copy.cjs", import.meta.url), "utf8")
    .replace("2d4efc629dfdaddbfd7f455c4a056a09a24a8884", base));
  write("local/vscode.cjs", readFileSync(new URL("./vscode.cjs", import.meta.url), "utf8")
    .replace("a29ac39655143dfc5b3f9ce1989399550691e7eb", base));
  git("add", "local");
  git("commit", "-qam", "publish");
  const pin = git("rev-parse", "HEAD");
  git("update-ref", "refs/remotes/origin/independent-system", pin);
  git("switch", "-q", "independent-system");
  write("local/run.mjs", "office");
  git("commit", "-qam", "local");
  write("local/run.mjs", "unsaved local edit");
  const source = readFileSync(new URL("./release-copy.cjs", import.meta.url), "utf8")
    .replace("2d4efc629dfdaddbfd7f455c4a056a09a24a8884", base);
  const run = (args = [], env = process.env) => spawnSync(process.execPath, ["-", pin, ...args], { cwd: root, input: source, encoding: "utf8", env });
  const copy = file(".cache/sb-" + pin.slice(0, 12));
  return { file, git, pin, run, copy, write };
}

test("a divergent branch uses the pinned release twice without changing work, settings or index", t => {
  const { file, git, pin, run, copy } = fixture(t);
  const head = git("rev-parse", "HEAD");
  const before = git("status", "--porcelain");
  for (let i = 0; i < 2; i++) {
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(git("-C", copy, "rev-parse", "HEAD"), pin);
    assert.equal(git("rev-parse", "HEAD"), head);
    assert.equal(git("status", "--porcelain"), before);
    assert.equal(readFileSync(file("local/run.mjs"), "utf8"), "unsaved local edit");
    assert.equal(readFileSync(path.join(copy, "local/run.mjs"), "utf8"), "official");
    assert.equal(readFileSync(file(".env"), "utf8"), "local settings");
    assert.equal(existsSync(path.join(copy, ".env")), false);
    assert.equal(realpathSync(path.join(copy, "artifacts/seabreeze-panel/node_modules/@workspace/api-client-react")),
      realpathSync(path.join(copy, "lib/api-client-react")));
    assert.equal(realpathSync(path.join(copy, "artifacts/api-server/node_modules/pg")),
      realpathSync(file("artifacts/api-server/node_modules/pg")));
  }
  writeFileSync(path.join(copy, "local/run.mjs"), "edited copy");
  assert.notEqual(run().status, 0);
  assert.equal(readFileSync(path.join(copy, "local/run.mjs"), "utf8"), "edited copy");
});

test("require the office branch and a detached release even when the commit matches", t => {
  const { git, pin, run, copy } = fixture(t);
  git("switch", "-q", "-c", "other");
  assert.notEqual(run().status, 0);
  assert.equal(existsSync(copy), false);
  git("switch", "-q", "independent-system");
  assert.equal(run().status, 0);
  git("-C", copy, "switch", "-q", "-c", "attached", pin);
  assert.notEqual(run().status, 0);
  assert.equal(git("-C", copy, "branch", "--show-current"), "attached");
});

test("refuse an unrelated release, an incomplete merge or a pre-existing non-checkout directory", t => {
  const { git, pin, run, copy, write, file } = fixture(t);
  git("update-ref", "refs/remotes/origin/independent-system", git("rev-parse", "HEAD"));
  assert.notEqual(run().status, 0);
  git("update-ref", "refs/remotes/origin/independent-system", pin);
  write(".git/MERGE_HEAD", pin);
  assert.notEqual(run().status, 0);
  rmSync(file(".git/MERGE_HEAD"));
  assert.equal(existsSync(copy), false);
  mkdirSync(copy, { recursive: true });
  writeFileSync(path.join(copy, "preserve"), "existing");
  assert.notEqual(run().status, 0);
  assert.equal(readFileSync(path.join(copy, "preserve"), "utf8"), "existing");
});

test("the PowerShell bootstrap pins a separate terminal release without taking over local work", t => {
  const { file, git, pin, write, copy } = fixture(t);
  git("remote", "add", "origin", "https://github.com/terezipostu/seabreeze.git");
  write("artifacts/api-server/node_modules/esbuild/package.json", "{}");
  write("artifacts/seabreeze-panel/node_modules/vite/package.json", "{}");
  const source = git("show", pin + ":local/vscode.cjs");
  assert.match(source, /^[\x00-\x7F]+$/);
  const before = git("status", "--porcelain");
  const prepare = () => spawnSync(process.execPath, ["-", "prepare"], {
    input: source.replace(/\n/g, "\r\n"), cwd: file(""), encoding: "utf8",
  });
  for (let i = 0; i < 2; i++) {
    const r = prepare();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(file(".cache/sb-terminal-version"), "utf8"), pin);
    assert.equal(readFileSync(file(".cache/sb-panel.cjs"), "utf8").trim(), source);
    assert.equal(git("status", "--porcelain"), before);
    assert.equal(readFileSync(file("local/run.mjs"), "utf8"), "unsaved local edit");
    assert.equal(existsSync(path.join(copy, ".env")), false);
  }
  git("remote", "set-url", "origin", "https://example.invalid/other/repo.git");
  assert.notEqual(prepare().status, 0);
});

test("changed lockfile installs only in the separate worktree and retains a completed install", t => {
  const { file, write, run, copy, pin } = fixture(t);
  write("pnpm-lock.yaml", "changed locally");
  write("artifacts/api-server/node_modules/esbuild/package.json", "{}");
  write("artifacts/seabreeze-panel/node_modules/vite/package.json", "{}");
  write(".cache/pnpm.cjs", `
    const fs = require("node:fs"), path = require("node:path");
    if (path.basename(process.cwd()) !== "sb-${pin.slice(0,12)}" ||
        process.argv.slice(2).join(" ") !== "install --frozen-lockfile") process.exit(41);
    fs.mkdirSync("node_modules", { recursive: true });
    if (process.env.FAIL_INSTALL) process.exit(42);
    for (const tool of ["api-server/node_modules/esbuild", "seabreeze-panel/node_modules/vite"]) {
      const dir = "artifacts/" + tool;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(dir + "/package.json", "{}");
    }
  `);
  const env = { ...process.env, npm_execpath: file(".cache/pnpm.cjs") };
  const fail = () => run(["--terminal"], { ...env, FAIL_INSTALL: "1" });
  assert.notEqual(fail().status, 0);
  const installed = run(["--terminal"], env);
  assert.equal(installed.status, 0, installed.stderr);
  assert.equal(readFileSync(path.join(copy, ".cache/terminal-install"), "utf8"), pin);
  assert.equal(fail().status, 0, "a repeat start reuses the completed install");
  assert.equal(readFileSync(file("pnpm-lock.yaml"), "utf8"), "changed locally");
});
