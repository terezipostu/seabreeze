/**
 * Approximate city and country of an IP address, looked up in a local file.
 *
 * The file is the free «IP to City Lite» database of DB-IP (CC BY 4.0 — the
 * screen that shows a place links to https://db-ip.com). It is fetched by
 * `scripts/fetch-geo.mjs` at build time; an address never leaves the server.
 * Without the file — or for an address the database does not know — the
 * answer is `null` and the screen says «müəyyən edilmədi».
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MmdbFile, type MmdbValue } from "./mmdb";
import { classifyIp } from "./client-ip";
import { logger } from "./logger";

export type GeoPlace = {
  /** ISO 3166-1 alpha-2, upper case. */
  countryCode: string | null;
  /** City name as the database spells it (English). */
  city: string | null;
};

const FILE_NAME = "dbip-city-lite.mmdb";
/** A lookup is a few dozen small reads; a stuck disk must not hold a sign-in. */
const LOOKUP_TIMEOUT_MS = 1500;
/** After a failed open, look for the file again only this much later. */
const RETRY_OPEN_MS = 10 * 60 * 1000;

function candidates(): string[] {
  const list: string[] = [];
  const override = process.env["GEO_DB_FILE"];
  if (override) list.push(path.resolve(override));
  const here = path.dirname(fileURLToPath(import.meta.url));
  // Bundled: dist/index.mjs → ../.geo ; from source (tests): src/lib/geo.ts → ../../.geo
  list.push(path.resolve(here, "..", ".geo", FILE_NAME), path.resolve(here, "..", "..", ".geo", FILE_NAME));
  list.push(path.resolve(process.cwd(), ".geo", FILE_NAME), path.resolve(process.cwd(), "artifacts", "api-server", ".geo", FILE_NAME));
  return [...new Set(list)];
}

let opening: Promise<MmdbFile | null> | null = null;
let failedAt = 0;

async function database(): Promise<MmdbFile | null> {
  if (opening) return opening;
  if (failedAt && Date.now() - failedAt < RETRY_OPEN_MS) return null;
  opening = (async () => {
    const file = candidates().find((f) => existsSync(f));
    if (!file) {
      logger.warn("geo: no city database on this server — city and country of an address stay empty");
      return null;
    }
    try {
      return await MmdbFile.open(file);
    } catch (err) {
      logger.warn({ err }, "geo: the city database could not be opened");
      return null;
    }
  })();
  const db = await opening;
  if (!db) {
    failedAt = Date.now();
    opening = null;
  }
  return db;
}

/** True when a database file is in place (used by tests that state facts about real addresses). */
export async function geoAvailable(): Promise<boolean> {
  return (await database()) !== null;
}

function field(record: MmdbValue | null, ...keys: string[]): MmdbValue | null {
  let at: MmdbValue | null = record;
  for (const key of keys) {
    if (at === null || typeof at !== "object" || Array.isArray(at) || Buffer.isBuffer(at)) return null;
    at = (at as { [k: string]: MmdbValue })[key] ?? null;
  }
  return at;
}

function text(value: MmdbValue | null): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim();
  return cleaned === "" ? null : cleaned;
}

/**
 * City and country of a public address; `null` when the address is not a
 * public one, the database is missing or it has nothing for the address.
 * Never rejects.
 */
export async function lookupPlace(ip: string | null | undefined): Promise<GeoPlace | null> {
  if (!ip || classifyIp(ip) !== "public") return null;
  try {
    const db = await database();
    if (!db) return null;
    let timer: NodeJS.Timeout | undefined;
    const record = await Promise.race([
      db.lookup(ip),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), LOOKUP_TIMEOUT_MS);
      }),
    ]).finally(() => clearTimeout(timer));
    if (!record) return null;
    const code = text(field(record, "country", "iso_code"));
    const city = text(field(record, "city", "names", "en"));
    if (!code && !city) return null;
    return { countryCode: code ? code.toUpperCase() : null, city };
  } catch (err) {
    logger.warn({ err }, "geo: lookup failed");
    return null;
  }
}

let regionNames: Intl.DisplayNames | null | undefined;

/** Country name in Azerbaijani for an ISO code; the code itself when the runtime has no name for it. */
export function countryName(code: string | null | undefined): string | null {
  if (!code) return null;
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(["az"], { type: "region", fallback: "none" });
    } catch {
      regionNames = null;
    }
  }
  try {
    return regionNames?.of(code.toUpperCase()) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

/**
 * The database spells city names in English and writes the Azerbaijani «ə» with
 * a look-alike letter («Bilgǝh»). For display the right letter is put back and
 * the capital gets its Azerbaijani name; nothing else is touched.
 */
export function cityLabel(city: string | null | undefined, countryCode: string | null | undefined): string | null {
  if (!city) return null;
  let label = city.replace(/\u01DD/g, "\u0259").replace(/\u018E/g, "\u018F");
  if ((countryCode ?? "").toUpperCase() === "AZ") label = label.replace(/^Baku\b/, "Bakı");
  return label;
}
