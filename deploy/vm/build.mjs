// Run inside a new release directory, never over the currently served files.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const artifacts = fileURLToPath(new URL("../../artifacts/", import.meta.url));
const panel = path.join(artifacts, "seabreeze-panel");
const api = path.join(artifacts, "api-server");
const env = { ...process.env, NODE_ENV: "production" };

execFileSync(process.execPath, ["build.mjs"], { cwd: api, env, stdio: "inherit" });
execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build"], {
  cwd: panel, stdio: "inherit",
  env: {
    ...env, PORT: "5173", BASE_PATH: "/",
    VITE_SEABREEZE_LOCAL_BUILT: "0", VITE_SEABREEZE_EARLY_SESSION: "1",
  },
});

const root = path.join(panel, "dist/public");
const html = readFileSync(path.join(root, "index.html"), "utf8");
const entry = html.match(/src="\/(assets\/index-[\w-]+\.js)"/)?.[1];
const early = html.match(/src="\/(assets\/early-session-[\w-]+\.js)"/)?.[1];
if (!entry || !early) throw new Error("Missing panel entry or session module");
const worker = readFileSync(path.join(root, "sw.js"), "utf8");
for (const name of [entry, early, "index.html"]) {
  if (!worker.includes(JSON.stringify(name))) throw new Error("Offline build missing " + name);
}
for (const file of [
  ...[entry, early, entry + ".br", entry + ".gz"].map(name => path.join(root, name)),
  ...["index.mjs", "receipt-worker.mjs", "data.trie"].map(name => path.join(api, "dist", name)),
]) {
  if (!statSync(file).size) throw new Error("Empty file " + file);
}
console.log("Production build checked. No server started.");
