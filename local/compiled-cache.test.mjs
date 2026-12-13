import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { ensureCompiled } from "./compiled-cache.mjs";

for (const [kind, dist, entry, lib] of [
  ["panel", "seabreeze-panel/dist/local-built", "index.html", "api-client-react"],
  ["api", "api-server/dist", "index.mjs", "db"],
]) test(kind + " builds only on changed inputs or incomplete output", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "sb-build-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, "artifacts", dist);
  const src = path.join(root, "lib", lib, "src");
  mkdirSync(src, { recursive: true });
  const build = () => {
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, entry), "compiled");
    writeFileSync(path.join(out, "chunk.js"), "required");
  };
  const run = () => ensureCompiled(root, kind, build);
  assert.equal(run(), "built");
  assert.equal(run(), "reused");
  writeFileSync(path.join(src, "types.ts"), "change");
  assert.equal(run(), "built");
  rmSync(path.join(out, "chunk.js"));
  assert.equal(run(), "built");
  writeFileSync(path.join(out, entry), "corrupt");
  assert.throws(() => ensureCompiled(root, kind, () => { throw new Error("failed"); }));
  assert.equal(run(), "built");
  assert.equal(run(), "reused");
});
