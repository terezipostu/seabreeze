// Local run (VS Code / Windows / macOS / Linux), outside Replit.
//   node local/run.mjs registration -> installs the optional private registration function
//   node local/run.mjs indexes -> adds only the panel read indexes
//   node local/run.mjs setup   -> creates the tables in the database from DATABASE_URL
//   node local/run.mjs dev     -> starts the API server and the panel
//   node local/run.mjs built   -> starts the API and the compiled local panel
// Settings come from the `.env` file in the project root (copy `.env.local.example` to `.env`).
import { readFileSync, existsSync, realpathSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { ensureCompiled } from "./compiled-cache.mjs";
import { requestApiStop } from "./shutdown-utils.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePort, checkPort, resolvePnpm } from "./startup-utils.mjs";
import { botSettings } from "./bot-gateway.mjs";
import { testBotConnection } from "./bot-test.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// In a detached release the launcher's original working directory still
// owns configuration, relative storage paths, and the optional geo database.
const installed = process.argv[3] === "--installed";
const installation = installed ? process.cwd() : root;
if (installed && (!/^sb-[0-9a-f]{12}$/.test(path.basename(root)) ||
    path.relative(realpathSync(path.dirname(root)), realpathSync(path.join(installation, ".cache"))) !== "")) {
  throw new Error("Buraxılış qovluğu uyğun gəlmir.");
}
const envFile = path.join(installation, ".env");
if (!existsSync(envFile)) {
  console.error("`.env` faylı tapılmadı. `.env.local.example` faylını kopyalayıb adını `.env` edin və doldurun.");
  process.exit(1);
}

const fromFile = {};
let appSecretCount = 0;
for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
  if (!m || line.trim().startsWith("#")) continue;
  if (m[1].toUpperCase() === "WHATSAPP_APP_SECRET") appSecretCount++;
  fromFile[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
}
const env = { ...process.env, ...fromFile };
for (const key of ["DATABASE_URL", "SESSION_SECRET"]) {
  if (!env[key]) { console.error(`.env faylında ${key} yazılmayıb.`); process.exit(1); }
}
const mode = process.argv[2];
let apiPort, panelPort, bot;
try {
  apiPort = parsePort(env.API_PORT || "8080");
  panelPort = parsePort(env.PANEL_PORT || "5173");
  if (apiPort === panelPort) throw new Error("API_PORT və PANEL_PORT fərqli olmalıdır.");
  if (mode === "built" || mode === "bot-check") bot = botSettings(env, apiPort, panelPort);
  if (bot && appSecretCount > 1) console.warn("[bot-test] DUPLICATE_APP_SECRET — .env faylında WHATSAPP_APP_SECRET təkrarlanır.");
  if (mode === "bot-check") {
    if (!bot) throw new Error("Bot portu bağlıdır. .env faylında SEABREEZE_BOT_PORT təyin edin.");
    console.log("Lokal bot parametrlərinin formatı uyğundur. Meta və baza ilə əlaqə yoxlanılmayıb.");
    console.log("Tunel üçün http://127.0.0.1:" + bot.port);
    console.log("Callback URL — " + bot.origin + "/api/bot/webhook");
    process.exit(0);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
async function setupRegistrationGuard() {
  if (env.SEABREEZE_REGISTRATION_GUARD === "0") return;
  try {
    const { installRegistrationGuard } = await import("./registration-guard.mjs");
    await installRegistrationGuard(env.DATABASE_URL);
    console.log("Qaimə və anbar qeydiyyatı üçün baza funksiyası hazırdır.");
  } catch {
    console.warn("Sürətli qeydiyyat funksiyası qurulmadı. Mövcud qeydiyyat qaydası saxlanıldı.");
    if (mode === "registration") process.exitCode = 1;
  }
}
if (mode === "registration") {
  await setupRegistrationGuard();
  process.exit(process.exitCode ?? 0);
}
if (mode === "indexes") {
  try {
    const { installReadIndexes } = await import("./read-indexes.mjs");
    await installReadIndexes(env.DATABASE_URL);
  } catch (err) {
    console.error("İndekslər qurulmadı.", err.message);
    process.exitCode = 1;
  }
  process.exit(process.exitCode ?? 0);
}
if (mode === "setup") {
  // Only explicit database setup needs pnpm. Launch and indexes use Node.
  try {
    const launcher = resolvePnpm(process.platform, process.env.npm_execpath, process.execPath, existsSync);
    const result = spawnSync(launcher.command, [...launcher.prefix, "--filter", "@workspace/db", "run", "push"], {
      cwd: root, stdio: "inherit", shell: false, env,
    });
    if (result.error) throw result.error;
    process.exit(result.status ?? 1);
  } catch (err) {
    console.error("Quraşdırma üçün pnpm başladılmadı.", err.message);
    process.exit(1);
  }
}
const built = mode === "built";
if (mode !== "dev" && !built) {
  console.error("İstifadə: node local/run.mjs registration  |  node local/run.mjs indexes  |  node local/run.mjs setup  |  node local/run.mjs dev  |  node local/run.mjs built");
  process.exit(1);
}

try {
  await checkPort(apiPort);
  await checkPort(panelPort);
  if (bot) await checkPort(bot.port);
} catch (err) {
  console.error(err.message);
  console.error("Əvvəlki server terminalını yoxlayın. Heç bir mövcud proses avtomatik dayandırılmadı.");
  process.exit(1);
}

const apiEnv = {
  ...(built ? {
    SEABREEZE_LOCAL_POOL: env.SEABREEZE_LOCAL_POOL ?? "1",
    SEABREEZE_HAULING_SNAPSHOT: env.SEABREEZE_HAULING_SNAPSHOT ?? "1",
  } : {}),
  PORT: String(apiPort),
  NODE_ENV: "development",
  PUBLIC_APP_URL: bot?.origin || env.PUBLIC_APP_URL || `http://localhost:${panelPort}`,
  CORS_ALLOWED_ORIGINS: env.CORS_ALLOWED_ORIGINS || `http://localhost:${panelPort}`,
};
const panelEnv = { PORT: String(panelPort), BASE_PATH: "/", API_PROXY_TARGET: `http://127.0.0.1:${apiPort}` };
// Use the installed workspace tools, even when Explorer did not inherit the
// terminal's pnpm shim. No shell, global Vite, package download or PATH edit.
const apiDir = path.join(root, "artifacts", "api-server");
const panelDir = path.join(root, "artifacts", "seabreeze-panel");
function toolPaths() {
  try {
    const panelRequire = createRequire(path.join(panelDir, "package.json"));
    const vite = path.join(path.dirname(panelRequire.resolve("vite/package.json")), "bin", "vite.js");
    if (!existsSync(vite)) throw new Error("vite/bin/vite.js");
    createRequire(path.join(apiDir, "package.json")).resolve("esbuild");
    return { vite };
  } catch (err) {
    console.error("Layihə paketləri natamamdır. seabreeze-main qovluğunda pnpm install əmrini işlədin.", err.message);
    process.exit(1);
  }
}
const { vite } = toolPaths();
async function compile(kind, cwd, args, options) {
  const name = kind === "api" ? "API serveri" : "Panel";
  const build = async () => {
    console.log(`${name} yığılır...`);
    const child = spawn(process.execPath, args, {
      cwd, stdio: ["ignore", "inherit", "inherit"], shell: false, env: { ...env, ...options },
    });
    const [code, signal] = await once(child, "close");
    if (code !== 0) throw new Error(`${name} yığılmadı (${signal ?? code}).`);
  };
  if (!built) return build();
  if (await ensureCompiled(root, kind, build) === "reused") console.log(`${name} hazırdır.`);
}

// Outputs are in separate trees. Wait for both builders even on failure so a
// retry cannot race a still-running compiler or serve a partial build.
const builds = [compile("api", apiDir, ["./build.mjs"], apiEnv)];
if (built) builds.push(compile("panel", panelDir, [vite, "build", "--config", "vite.config.ts"], {
  ...panelEnv, NODE_ENV: "production", VITE_SEABREEZE_LOCAL_BUILT: "1",
}));
// The pinned launcher requests these optional database optimizations only
// on installation. Neither failure can prevent the existing panel starting.
if (built && process.argv.slice(3).includes("--check-indexes")) {
  builds.push(setupRegistrationGuard());
  builds.push((async () => {
    console.log("Məlumat bazasının oxu indeksləri yoxlanılır...");
    try {
      const { installReadIndexes } = await import("./read-indexes.mjs");
      await installReadIndexes(env.DATABASE_URL);
    } catch {
      console.warn("İndekslər tam qurulmadı. Sonra node local/run.mjs indexes ilə təkrar yoxlaya bilərsiniz.");
    }
  })());
}
const failures = (await Promise.allSettled(builds)).filter(result => result.status === "rejected");
if (failures.length) {
  for (const failure of failures) console.error(failure.reason.message);
  process.exit(1);
}

// The API is a direct Node child, not a pnpm/cmd wrapper. IPC provides a
// cooperative stop on Windows too; do not signal/kill it in the normal path.
let apiChild, panelChild, input;
let stopping = false;
function forceOwned(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", shell: false });
  } else {
    child.kill("SIGKILL");
  }
}
function stopPanel() {
  if (!panelChild?.pid || panelChild.exitCode !== null || panelChild.signalCode !== null) return;
  // Preserve the launcher's own panel-tree cleanup, after the API drain.
  if (process.platform === "win32") forceOwned(panelChild);
  else panelChild.kill("SIGTERM");
}
async function stop(exitCode) {
  if (stopping) return;
  stopping = true;
  input?.close();
  console.log("\nAPI serveri təhlükəsiz dayandırılır...");
  try {
    const result = await requestApiStop(apiChild, {
      timeoutMs: 135_000, // longer than API's 120s drain plus log flush
      force: () => forceOwned(apiChild),
    });
    if (result.forced || result.code !== 0 || result.signal) {
      exitCode = 1;
      console.error("API serveri tam təhlükəsiz dayandırılmadı; yenidən başlananda bərpa yoxlanmalıdır.");
    } else {
      console.log("API serveri dayandı.");
    }
  } catch {
    exitCode = 1;
    console.error("API dayandırılması təsdiqlənmədi.");
  } finally {
    stopPanel();
    setTimeout(() => process.exit(exitCode), 500);
  }
}
function watch(name, child) {
  child.once("error", (err) => {
    console.error(`${name} başladılmadı (${err.code ?? "unknown"}).`);
    void stop(1);
  });
  child.once("exit", (code) => {
    if (stopping) return;
    console.error(`${name} gözlənilmədən dayandı (kod ${code ?? "signal"}).`);
    void stop(code && code > 0 ? code : 1);
  });
}
process.on("SIGINT", () => { void stop(0); });
process.on("SIGTERM", () => { void stop(0); });

// On supporting Node releases reuse compiled JavaScript on later starts.
// This only applies to the local API after build validation. Older runtimes
// ignore the option. Preserve the operator's cache location or opt-out.
if (built && !env.NODE_COMPILE_CACHE && !env.NODE_DISABLE_COMPILE_CACHE) {
  apiEnv.NODE_COMPILE_CACHE = path.join(root, ".cache", "api");
}
apiChild = spawn(process.execPath, ["--enable-source-maps", path.join(apiDir, "dist", "index.mjs")], {
  cwd: path.join(installation, "artifacts", "api-server"),
  stdio: ["ignore", "inherit", "inherit", "ipc"],
  shell: false, windowsHide: true, env: { ...env, ...apiEnv },
});
watch("API serveri", apiChild);
const timings = built && env.SEABREEZE_LOCAL_TIMING === "1";
panelChild = built
  ? spawn(process.execPath, [path.join(root, "local", "panel-built.mjs"),
      path.join(root, "artifacts", "seabreeze-panel", "dist", "local-built"), String(panelPort), String(apiPort),
      ...(bot ? [String(bot.port), bot.origin] : [])], {
      cwd: root, stdio: ["ignore", "inherit", "inherit"], shell: false, windowsHide: true,
      // The static child has no need for the project's database or bot credentials.
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        /^(SystemRoot|WINDIR|PATH|TEMP|TMP|LANG|TZ)$/i.test(key))), SEABREEZE_LOCAL_TIMING: timings ? "1" : "0" },
    })
  : spawn(process.execPath, [vite, "--config", "vite.config.ts", "--host", "0.0.0.0"], {
      cwd: panelDir, stdio: ["ignore", "inherit", "inherit"], shell: false,
      env: { ...env, ...panelEnv, VITE_SEABREEZE_LOCAL_BUILT: "0" },
    });
watch("Panel", panelChild);

if (timings) {
  setTimeout(async () => {
    if (stopping) return;
    try {
      const { measureDatabase, databaseRegion } = await import("./timing.mjs");
      const region = databaseRegion(env.DATABASE_URL);
      if (region) console.log(`[Sürət] Baza regionu — ${region}`);
      const ms = await measureDatabase(env.DATABASE_URL);
      if (!stopping) console.log(`[Sürət] Baza — ${ms} ms (3 sadə sorğunun medianı)`);
    } catch {
      if (!stopping) console.log("[Sürət] Baza vaxtını ölçmək alınmadı.");
    }
  }, 1800).unref();
}

// Do not use Ctrl+C as the recommended Windows path: the enclosing pnpm
// command/batch shell and other console children may also receive that signal.
// A line of input reaches this launcher only, without a console-wide signal.
if (process.stdin.isTTY) {
  input = createInterface({ input: process.stdin, terminal: false });
  let testing = false;
  input.on("line", async (line) => {
    const command = line.trim().toLowerCase();
    if (command === "stop") return void stop(0);
    if (command !== "bot-test" || !bot || testing || stopping) return;
    testing = true;
    try {
      console.log("[bot-test] " + await testBotConnection(env, bot.port));
    } catch {
      console.warn("[bot-test] CHECK_FAILED");
    } finally {
      testing = false;
    }
  });
  if (bot) console.log("Lokal imzanı və Meta API bağlantısını yoxlamaq üçün bot-test yazın. WhatsApp mesajı göndərilmir.");
  console.log("Təhlükəsiz dayandırmaq üçün bu terminalda stop yazıb Enter basın.");
}
console.log(`\nPanel ünvanı (server hazır olduqda): http://localhost:${panelPort}\n`);
