import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";

// Never cache sessions, server answers or the contents of the project's .env.
// Hash actual files, including uncommitted edits, rather than using Git timestamps.
function digest(root, names) {
  const hash = createHash("sha256");
  function visit(name, entry) {
    const file = path.join(root, name);
    hash.update(name + "\0");
    // Dirent has the type without two extra filesystem probes per child.
    // Keep the old string ordering and hash every byte, even on warm starts.
    const stat = entry ?? lstatSync(file, { throwIfNoEntry: false });
    if (!stat) { hash.update("missing"); return; }
    if (stat.isDirectory()) {
      const children = readdirSync(file, { withFileTypes: true });
      children.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
      for (const child of children) visit(path.join(name, child.name), child);
    } else if (stat.isFile()) {
      const bytes = readFileSync(file);
      hash.update(String(bytes.length) + "\0").update(bytes);
    } else {
      throw new Error("Unexpected link or special file: " + name);
    }
  }
  for (const name of names) visit(name);
  return hash.digest("hex");
}

export async function ensureCompiled(root, kind, build) {
  const panel = kind === "panel";
  const dir = panel ? "artifacts/seabreeze-panel" : "artifacts/api-server";
  const out = dir + (panel ? "/dist/local-built" : "/dist");
  const entry = path.join(root, out, panel ? "index.html" : "index.mjs");
  // Never publish the stamp with panel assets.
  const stamp = path.join(root, dir, "dist", ".local-" + kind + ".json");
  const packages = panel ? ["api-client-react", "scale"] : ["api-zod", "db", "scale"];
  const files = [
    "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json", "local/compiled-cache.mjs", "local/run.mjs",
    ...packages.flatMap(pkg => ["package.json", "tsconfig.json", "src"].map(name => "lib/" + pkg + "/" + name)),
    ...["package.json", "tsconfig.json", "src", ...(panel
      ? ["index.html", "vite.config.ts", "public", "sw", ".env", ".env.local", ".env.production", ".env.production.local"]
      : ["build.mjs"])].map(name => dir + "/" + name),
  ];
  const inputs = () => [process.version, process.platform, process.arch, digest(root, files)].join(":");
  const outputs = () => digest(root, panel ? [out] :
    readdirSync(path.join(root, out)).sort().filter(f => !f.startsWith(".")).map(f => out + "/" + f));
  const before = inputs();
  if (existsSync(entry) && existsSync(stamp)) {
    try {
      const old = JSON.parse(readFileSync(stamp, "utf8"));
      if (old.inputs === before && old.outputs === outputs()) return "reused";
    } catch { /* Interrupted write or unreadable output. Rebuild. */ }
  }
  rmSync(stamp, { force: true });
  await build();
  if (!existsSync(entry) || before !== inputs()) throw new Error("Yığım tamamlanmadı və ya kod dəyişdi. Yenidən başladın.");
  writeFileSync(stamp, JSON.stringify({ inputs: before, outputs: outputs() }));
  return "built";
}
