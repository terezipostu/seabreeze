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
  git("add", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  git("switch", "-q", "-c", "release");
  write("local/run.mjs", "official");
  git("commit", "-qam", "publish");
  const pin = git("rev-parse", "HEAD");
  git("update-ref", "refs/remotes/origin/independent-system", pin);
  git("switch", "-q", "independent-system");
  write("local/run.mjs", "office");
  git("commit", "-qam", "local");
  write("local/run.mjs", "unsaved local edit");
  const source = readFileSync(new URL("./release-copy.cjs", import.meta.url), "utf8")
    .replace("2d4efc629dfdaddbfd7f455c4a056a09a24a8884", base);
  const run = () => spawnSync(process.execPath, ["-", pin], { cwd: root, input: source, encoding: "utf8" });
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
