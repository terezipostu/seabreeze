// Offline/online backup utility. No database writes, no restore into a database, no retention deletion.
import { promises as fs, createReadStream } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiRoot = path.join(root, "artifacts", "api-server");

function parseEnv(text) {
  const out = Object.create(null);
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith("#")) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

function inside(parent, child) {
  const r = path.relative(parent, child);
  return r === "" || (!path.isAbsolute(r) && r !== ".." && !r.startsWith(".." + path.sep));
}

function connectionEnv(uri) {
  let url;
  try { url = new URL(uri); } catch { throw new Error("DATABASE_URL is missing or invalid."); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !url.username || url.pathname.length < 2) {
    throw new Error("DATABASE_URL must specify a PostgreSQL host, user and database.");
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^PG/i.test(k)));
  env.PGHOST = url.hostname.replace(/^\[|\]$/g, "");
  env.PGPORT = url.port || "5432";
  try {
    env.PGUSER = decodeURIComponent(url.username);
    env.PGPASSWORD = decodeURIComponent(url.password);
    env.PGDATABASE = decodeURIComponent(url.pathname.slice(1));
  } catch { throw new Error("DATABASE_URL encoding is invalid."); }
  if (!env.PGPASSWORD) throw new Error("DATABASE_URL must include the backup user's password.");
  const allowed = { sslmode: "PGSSLMODE", sslrootcert: "PGSSLROOTCERT", sslcert: "PGSSLCERT", sslkey: "PGSSLKEY", connect_timeout: "PGCONNECT_TIMEOUT" };
  for (const [key, value] of url.searchParams) {
    if (!Object.hasOwn(allowed, key)) throw new Error("DATABASE_URL contains unsupported connection options; contact the administrator.");
    // node-postgres supports no-verify; libpq calls the encryption-only mode require.
    env[allowed[key]] = key === "sslmode" && value === "no-verify" ? "require" : value;
  }
  env.PGSSLMODE ||= "verify-full";
  if (!["require", "verify-ca", "verify-full"].includes(env.PGSSLMODE)) throw new Error("Backup requires encrypted PostgreSQL transport (require or verify-*).");
  env.PGCONNECT_TIMEOUT ||= "15";
  return env;
}

function pgTool(name, args, env, pgBin) {
  const command = pgBin ? path.join(pgBin, name + (process.platform === "win32" ? ".exe" : "")) : name;
  const r = spawnSync(command, args, { env, shell: false, stdio: "ignore", windowsHide: true });
  if (r.error?.code === "ENOENT") throw new Error(name + " not found. Install matching PostgreSQL client tools or set SEABREEZE_PG_BIN.");
  if (r.error || r.status !== 0) throw new Error(name + " failed; verify client version, permissions, TLS and connection settings locally.");
}

async function regularFiles(dir, prefix = "") {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? prefix + "/" + e.name : e.name;
    if (e.isDirectory()) out.push(...await regularFiles(path.join(dir, e.name), rel));
    else if (e.isFile()) out.push(rel);
    else throw new Error("A non-regular file or symbolic link was found; backup stopped.");
  }
  return out.sort();
}

async function digest(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function inventory(dir) {
  const paths = (await regularFiles(dir)).filter(p => p !== "manifest.json");
  const result = [];
  for (const p of paths) {
    const file = path.join(dir, p);
    result.push({ path: p, bytes: (await fs.stat(file)).size, sha256: await digest(file) });
  }
  return result;
}

async function existingExternalDir(value) {
  if (!value || !path.isAbsolute(value)) throw new Error("Specify an existing absolute backup directory outside the repository.");
  const dir = await fs.realpath(value);
  if (!(await fs.stat(dir)).isDirectory() || inside(await fs.realpath(root), dir)) throw new Error("Backup directory must be outside the repository.");
  return dir;
}

async function localSources(config) {
  if (config.PRIVATE_OBJECT_DIR) throw new Error("External object storage is active; configure a separate coordinated backup before using this local-only tool.");
  const candidates = [{ dir: path.join(apiRoot, "local-data"), required: false }];
  if (config.LOCAL_STORAGE_DIR) candidates.push({ dir: path.resolve(apiRoot, config.LOCAL_STORAGE_DIR), required: true });
  const sources = [];
  for (const item of candidates) {
    let real;
    try { real = await fs.realpath(item.dir); }
    catch (err) { if (!item.required && err.code === "ENOENT") continue; throw new Error("Configured local storage is unavailable."); }
    if (!(await fs.stat(real)).isDirectory()) throw new Error("Local storage is not a directory.");
    if (inside(real, await fs.realpath(root))) throw new Error("Local storage must not contain the project root.");
    if (!sources.includes(real)) sources.push(real);
  }
  return sources;
}

async function backup(destination) {
  const config = { ...process.env, ...parseEnv(await fs.readFile(path.join(root, ".env"), "utf8")) };
  const env = connectionEnv(config.DATABASE_URL);
  const dir = await existingExternalDir(destination);
  const sources = await localSources(config);
  if (sources.some(s => inside(s, dir) || inside(dir, s))) throw new Error("Backup and live storage directories must be disjoint.");
  const pgBin = process.env.SEABREEZE_PG_BIN;
  pgTool("pg_dump", ["--version"], env, pgBin);
  pgTool("pg_restore", ["--version"], env, pgBin);
  const name = "seabreeze-" + new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8);
  const stage = await fs.mkdtemp(path.join(dir, ".partial-"));
  try {
    const dump = path.join(stage, "database.dump");
    pgTool("pg_dump", ["--format=custom", "--no-password", "--file", dump], env, pgBin);
    if (!(await fs.stat(dump)).size) throw new Error("Database dump is empty.");
    pgTool("pg_restore", ["--list", dump], env, pgBin);
    for (const [i, source] of sources.entries()) {
      const target = path.join(stage, "media-" + (i + 1));
      await fs.mkdir(target);
      for (const rel of await regularFiles(source)) {
        const dest = path.join(target, rel);
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.copyFile(path.join(source, rel), dest);
      }
    }
    const manifest = { version: 1, createdAt: new Date().toISOString(), localStorageCount: sources.length, coordination: "database snapshot and sequential file copy; stop all writers for cross-store consistency", files: await inventory(stage) };
    await fs.writeFile(path.join(stage, "manifest.json"), JSON.stringify(manifest, null, 2), { flag: "wx", mode: 0o600 });
    const final = path.join(dir, name);
    await fs.rename(stage, final);
    console.log("Backup created: " + final);
    console.log("Database archive listing checked; full restore not tested. Local storage directories copied: " + sources.length);
    console.log("Keep the backup directory encrypted. .env and external object storage are not included.");
  } catch (err) {
    // Only the uniquely created staging directory is removed; never touch a previous backup or live data.
    await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

async function verify(folder) {
  const dir = await existingExternalDir(folder);
  const manifest = JSON.parse(await fs.readFile(path.join(dir, "manifest.json"), "utf8"));
  if (manifest.version !== 1 || !Array.isArray(manifest.files) || !manifest.files.some(f => f.path === "database.dump")) throw new Error("Invalid backup manifest.");
  const actual = await inventory(dir);
  assert.deepEqual(actual, manifest.files, "Backup contents or checksums do not match.");
  pgTool("pg_restore", ["--list", path.join(dir, "database.dump")], process.env, process.env.SEABREEZE_PG_BIN);
  console.log("Backup checksums and database archive listing passed. No restore was performed.");
}

async function main() {
  const [mode, value] = process.argv.slice(2);
  if (mode === "--self-test") {
    const parsed = parseEnv("A=one\r\nB='two'\n# ignored\n");
    assert.equal(parsed.A, "one"); assert.equal(parsed.B, "two");
    assert(inside(root, path.join(root, "local-data"))); assert(!inside(root, path.resolve(root, "..", "backup")));
    const env = connectionEnv("postgresql://backup:p%40ss@db.example.test:5432/postgres?sslmode=no-verify");
    assert.equal(env.PGPASSWORD, "p@ss"); assert.equal(env.PGSSLMODE, "require");
    assert.throws(() => connectionEnv("postgresql://backup:p@db.example.test/postgres?sslmode=disable"));
    assert.throws(() => connectionEnv("postgresql://backup:p@db.example.test/postgres?unknown=1"));
    console.log("Backup configuration self-tests passed (no database connection).");
  } else if (mode === "--destination") await backup(value);
  else if (mode === "--verify") await verify(value);
  else throw new Error("Usage: node local/backup.mjs --self-test | --destination ABSOLUTE_DIR | --verify ABSOLUTE_BACKUP_DIR");
}

main().catch(err => {
  // Do not print stack traces, database URLs, child process stderr or private manifest data.
  const safe = err instanceof assert.AssertionError ? "Backup check failed." : err.code ? "Backup filesystem or configuration operation failed (" + err.code + ")." : err.message;
  console.error(safe);
  process.exitCode = 1;
});
