// Local run (VS Code / Windows / macOS / Linux), outside Replit.
//   node local/run.mjs setup   -> creates the tables in the database from DATABASE_URL
//   node local/run.mjs dev     -> starts the API server and the panel
// Settings come from the `.env` file in the project root (copy `.env.local.example` to `.env`).
import { readFileSync, existsSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(root, ".env");
if (!existsSync(envFile)) {
  console.error("`.env` faylı tapılmadı. `.env.local.example` faylını kopyalayıb adını `.env` edin və doldurun.");
  process.exit(1);
}

const fromFile = {};
for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
  if (!m || line.trim().startsWith("#")) continue;
  fromFile[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
}
const env = { ...process.env, ...fromFile };
for (const key of ["DATABASE_URL", "SESSION_SECRET"]) {
  if (!env[key]) { console.error(`.env faylında ${key} yazılmayıb.`); process.exit(1); }
}
const apiPort = env.API_PORT || "8080";
const panelPort = env.PANEL_PORT || "5173";
const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const run = (args, extra = {}) => spawnSync(pnpm, args, { cwd: root, stdio: "inherit", shell: process.platform === "win32", env: { ...env, ...extra } });

const mode = process.argv[2];
if (mode === "setup") {
  process.exit(run(["--filter", "@workspace/db", "run", "push"]).status ?? 1);
}
if (mode !== "dev") {
  console.error("İstifadə: node local/run.mjs setup  |  node local/run.mjs dev");
  process.exit(1);
}

const apiEnv = { PORT: apiPort, NODE_ENV: "development", PUBLIC_APP_URL: env.PUBLIC_APP_URL || `http://localhost:${panelPort}`, CORS_ALLOWED_ORIGINS: env.CORS_ALLOWED_ORIGINS || `http://localhost:${panelPort}` };
console.log("API serveri qurulur...");
if ((run(["--filter", "@workspace/api-server", "run", "build"], apiEnv).status ?? 1) !== 0) process.exit(1);

const children = [];
const start = (name, args, extra) => {
  const child = spawn(pnpm, args, { cwd: root, stdio: "inherit", shell: process.platform === "win32", env: { ...env, ...extra } });
  child.on("exit", (code) => { console.log(`${name} dayandı (kod ${code}).`); stop(); });
  children.push(child);
};
let stopping = false;
function stop() {
  if (stopping) return; stopping = true;
  for (const child of children) {
    if (!child.pid) continue;
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
    else child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(0), 500);
}
process.on("SIGINT", stop); process.on("SIGTERM", stop);

start("API serveri", ["--filter", "@workspace/api-server", "run", "start"], apiEnv);
start("Panel", ["--filter", "@workspace/seabreeze-panel", "run", "dev"], { PORT: panelPort, BASE_PATH: "/", API_PROXY_TARGET: `http://127.0.0.1:${apiPort}` });
console.log(`\nPanel: http://localhost:${panelPort}\n`);
