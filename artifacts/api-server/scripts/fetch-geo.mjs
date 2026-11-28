/**
 * Brings the offline IP → city / country database into `artifacts/api-server/.geo/`.
 *
 * The data is the free «IP to City Lite» database of DB-IP (https://db-ip.com),
 * licensed CC BY 4.0: the screen that shows a location carries a link back to
 * DB-IP. Addresses are only ever looked up in this local file — none is sent
 * anywhere.
 *
 * It runs as part of the production build (see `build.mjs`) and by hand in the
 * workspace: `pnpm --filter @workspace/api-server run geo:fetch`. A copy newer
 * than five weeks is left alone. It never fails a build: without the file the
 * panel simply shows «müəyyən edilmədi» for city and country.
 */
import { createWriteStream } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGunzip } from "node:zlib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const GEO_DIR = path.join(root, ".geo");
export const GEO_FILE = path.join(GEO_DIR, "dbip-city-lite.mmdb");
const META_FILE = path.join(GEO_DIR, "dbip-city-lite.json");

const MAX_AGE_MS = 35 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 180_000;
const MIN_BYTES = 20 * 1024 * 1024;
/** Every database of this format ends with a metadata block that starts with these bytes. */
const MARKER = Buffer.concat([Buffer.from([0xab, 0xcd, 0xef]), Buffer.from("MaxMind.com", "latin1")]);

const monthKey = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
const previousMonth = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));

async function inPlace() {
  try {
    const meta = JSON.parse(await readFile(META_FILE, "utf8"));
    const { size } = await stat(GEO_FILE);
    if (size < MIN_BYTES || typeof meta.fetchedAt !== "string") return null;
    return meta;
  } catch {
    return null;
  }
}

async function looksComplete(file) {
  const { size } = await stat(file);
  if (size < MIN_BYTES) return false;
  const tail = Buffer.alloc(Math.min(size, 128 * 1024));
  const handle = await open(file, "r");
  try {
    await handle.read(tail, 0, tail.length, size - tail.length);
  } finally {
    await handle.close();
  }
  return tail.lastIndexOf(MARKER) >= 0;
}

/**
 * Resolves to true when a usable database is in place afterwards (fresh or
 * older), false when there is none. Never rejects.
 */
export async function ensureGeoData({ force = false, log = (line) => console.log(line) } = {}) {
  const have = await inPlace();
  if (have && !force && Date.now() - Date.parse(have.fetchedAt) < MAX_AGE_MS) {
    log(`geo: the ${have.month} database is in place`);
    return true;
  }
  const now = new Date();
  const tmp = `${GEO_FILE}.tmp`;
  // The month's file appears on its first day; right at a month's start the previous one is still the latest.
  for (const month of [monthKey(now), monthKey(previousMonth(now))]) {
    const url = `https://download.db-ip.com/free/dbip-city-lite-${month}.mmdb.gz`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.status === 404) continue;
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      await mkdir(GEO_DIR, { recursive: true });
      await pipeline(Readable.fromWeb(res.body), createGunzip(), createWriteStream(tmp));
      if (!(await looksComplete(tmp))) throw new Error("the downloaded file is not a complete database");
      await rename(tmp, GEO_FILE);
      await writeFile(META_FILE, `${JSON.stringify({ month, fetchedAt: new Date().toISOString(), source: url }, null, 2)}\n`);
      log(`geo: fetched the ${month} database`);
      return true;
    } catch (err) {
      log(`geo: could not fetch ${month} — ${err?.message ?? err}`);
      await rm(tmp, { force: true }).catch(() => {});
    }
  }
  log(have ? `geo: keeping the ${have.month} database` : "geo: no database — city and country stay empty until it is fetched");
  return Boolean(have);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await ensureGeoData({ force: process.argv.includes("--force") });
}
