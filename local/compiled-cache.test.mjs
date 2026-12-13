import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { ensureCompiled } from "./compiled-cache.mjs";

for (const [kind, dist, entry, lib] of [
  ["panel", "seabreeze-panel/dist/local-built", "index.html", "api-client-react"],
  ["api", "api-server/dist", "index.mjs", "db"],
]) test(kind + " builds only on changed inputs or incomplete output", async t => {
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
  assert.equal(await run(), "built");
  assert.equal(await run(), "reused");
  writeFileSync(path.join(src, "types.ts"), "change");
  assert.equal(await run(), "built");
  const source = path.join(src, "types.ts");
  const time = statSync(source).mtime;
  writeFileSync(source, "edited");
  utimesSync(source, time, time);
  assert.equal(await run(), "built", "same-length source edit");
  writeFileSync(path.join(out, "chunk.js"), "modified");
  assert.equal(await run(), "built", "same-length output edit");
  rmSync(path.join(out, "chunk.js"));
  assert.equal(await run(), "built");
  writeFileSync(path.join(out, entry), "corrupt");
  await assert.rejects(ensureCompiled(root, kind, async () => { throw new Error("failed"); }), /failed/);
  assert.equal(await run(), "built");
  assert.equal(await run(), "reused");
  symlinkSync(out, path.join(src, "linked"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(run(), /Unexpected link or special file/);
});
