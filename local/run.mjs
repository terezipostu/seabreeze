// Local run (VS Code / Windows / macOS / Linux), outside Replit.
//   node local/run.mjs setup   -> creates the tables in the database from DATABASE_URL
//   node local/run.mjs dev     -> starts the API server and the panel
// Settings come from the `.env` file in the project root (copy `.env.local.example` to `.env`).
import { readFileSync, existsSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePort, checkPort, resolvePnpm } from "./startup-utils.mjs";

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
let apiPort, panelPort, launcher;
try {
  apiPort = parsePort(env.API_PORT || "8080");
  panelPort = parsePort(env.PANEL_PORT || "5173");
  if (apiPort === panelPort) throw new Error("API_PORT və PANEL_PORT fərqli olmalıdır.");
  launcher = resolvePnpm(process.platform, process.env.npm_execpath, process.execPath, existsSync);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
const run = (args, extra = {}) => {
  const result = spawnSync(launcher.command, [...launcher.prefix, ...args], {
    cwd: root, stdio: "inherit", shell: false, env: { ...env, ...extra },
  });
  if (result.error) console.error("pnpm prosesi başladılmadı:", result.error.code ?? "unknown");
  return result;
};

const mode = process.argv[2];
if (mode === "setup") {
  process.exit(run(["--filter", "@workspace/db", "run", "push"]).status ?? 1);
}
if (mode !== "dev") {
  console.error("İstifadə: node local/run.mjs setup  |  node local/run.mjs dev");
  process.exit(1);
}

try {
  await checkPort(apiPort);
  await checkPort(panelPort);
} catch (err) {
  console.error(err.message);
  console.error("Əvvəlki server terminalını yoxlayın. Heç bir mövcud proses avtomatik dayandırılmadı.");
  process.exit(1);
}

const apiEnv = { PORT: String(apiPort), NODE_ENV: "development", PUBLIC_APP_URL: env.PUBLIC_APP_URL || `http://localhost:${panelPort}`, CORS_ALLOWED_ORIGINS: env.CORS_ALLOWED_ORIGINS || `http://localhost:${panelPort}` };
console.log("API serveri qurulur...");
if ((run(["--filter", "@workspace/api-server", "run", "build"], apiEnv).status ?? 1) !== 0) process.exit(1);

const children = [];
let stopping = false;
function stop(exitCode) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) continue;
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", shell: false });
    else child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(exitCode), 500);
}
const start = (name, args, extra) => {
  const child = spawn(launcher.command, [...launcher.prefix, ...args], {
    cwd: root, stdio: "inherit", shell: false, env: { ...env, ...extra },
  });
  children.push(child);
  child.once("error", (err) => {
    console.error(`${name} başladılmadı (${err.code ?? "unknown"}).`);
    stop(1);
  });
  child.once("exit", (code) => {
    if (stopping) return;
    console.error(`${name} gözlənilmədən dayandı (kod ${code ?? "signal"}).`);
    stop(code && code > 0 ? code : 1);
  });
};
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

start("API serveri", ["--filter", "@workspace/api-server", "run", "start"], apiEnv);
start("Panel", ["--filter", "@workspace/seabreeze-panel", "run", "dev"], { PORT: String(panelPort), BASE_PATH: "/", API_PROXY_TARGET: `http://127.0.0.1:${apiPort}` });
console.log(`\nPanel ünvanı (server hazır olduqda): http://localhost:${panelPort}\n`);
