// Optional developer tooling. No GitHub downloads on normal startup and no
// analysis packages, credentials or reports in the deployed panel.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const root = fileURLToPath(new URL("../../", import.meta.url));
const panel = join(root, "artifacts", "seabreeze-panel");
const tools = join(root, ".cache", "panel-analysis");
mkdirSync(tools, { recursive: true });

// Download only pinned revisions. Check out just the two reference directories
// and the analyzer's reviewed entry point and license. No package install scripts.
function checkout(repo, revision, files) {
  const dest = join(tools, revision);
  if (!existsSync(dest)) {
    const cwd = mkdtempSync(join(tools, "download-"));
    const git = (...args) => execFileSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, stdio: "inherit" });
    try {
      git("init", "--quiet");
      git("fetch", "--quiet", "--depth=1", "--no-tags", "https://github.com/" + repo + ".git", revision);
      git("restore", "--source=" + revision, "--worktree", "--", ...files);
      renameSync(cwd, dest);
    } finally {
      if (existsSync(cwd)) rmSync(cwd, { recursive: true, force: true });
    }
  }
  for (const file of files) if (!existsSync(join(dest, file))) throw Error("Incomplete tool cache for " + repo);
  return dest;
}

for (const [repo, revision, skill] of [
  ["vercel-labs/agent-skills", "18e8440f8e9eebe072fe1617bf19af957e942a97", "react-best-practices"],
  ["supabase/agent-skills", "c9be0e931b7930f7d02126d04774d904c381e7d7", "supabase-postgres-best-practices"],
]) {
  const folder = "skills/" + skill;
  const dir = checkout(repo, revision, [folder]);
  console.log("Reference", join(dir, folder, "SKILL.md"));
}
const analyzerDir = checkout("doesdev/rollup-plugin-analyzer", "18727071b2ea174356cc2c1f3ee1e63ecc10969f",
  ["index.js", "package.json", "LICENSE"]);
const entry = join(analyzerDir, "index.js");
if (createHash("sha256").update(readFileSync(entry)).digest("hex") !==
    "abfbabcefb18980a3d43b95f514daab60fa8037ff816beeff799fd5bbfe97e9f") throw Error("Analyzer checksum mismatch");
const require = createRequire(import.meta.url);
const analyze = require(entry);

process.chdir(panel);
Object.assign(process.env, { PORT: "5173", BASE_PATH: "/", NODE_ENV: "production", VITE_SEABREEZE_LOCAL_BUILT: "1" });
const vite = createRequire(join(panel, "package.json")).resolve("vite/package.json");
const { build } = await import(pathToFileURL(resolve(dirname(vite), "dist/node/index.js")).href);
let analysis;
const result = await build({
  configFile: join(panel, "vite.config.ts"),
  build: { write: false, reportCompressedSize: false },
  logLevel: "error",
  plugins: [analyze({ skipFormatted: true, onAnalysis: data => { analysis = data; } })],
});
if (!analysis) throw Error("No module analysis");
const files = new Map(result.output.map(file => [file.fileName, file]));
const html = files.get("index.html")?.source;
if (!html) throw Error("Missing panel entry");
const initial = new Set(Array.from(String(html).matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g), match => match[1]));
if (!initial.size) throw Error("No entry scripts");
const ids = new Set();
let bytes = 0, gzip = 0;
for (const name of initial) {
  const chunk = files.get(name);
  const size = gzipSync(chunk.code).length;
  bytes += Buffer.byteLength(chunk.code);
  gzip += size;
  console.log(name, size, "gzip bytes");
  for (const id of Object.keys(chunk.modules)) ids.add(id.replace(panel, ""));
}
console.log("Initial JS references", { bytes, gzip });
console.log("Largest entry modules before minification");
for (const row of analysis.modules.filter(m => ids.has(m.id)).slice(0, 12)) {
  console.log(row.size, row.id.replace(root, "").replaceAll("\\", "/").split("node_modules/").at(-1));
}
