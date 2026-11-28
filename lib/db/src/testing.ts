/**
 * Test-database provisioning for automated tests.
 *
 * The application never imports this module. `./index.ts` opens the pool from
 * `DATABASE_URL` the moment it is loaded, so a test runner must call
 * `prepareTestDatabase()` first, point `DATABASE_URL` at the returned URL and
 * only then load `@workspace/db`.
 *
 * The test database lives on the same server as the development database and
 * is named `<database>_test` (override with `TEST_DATABASE_URL`). Every call
 * recreates the `public` schema from the Drizzle definitions in `./schema`, so
 * tests always start from an empty, up-to-date schema.
 *
 * `node --test` runs test files in parallel processes, so every file that
 * touches the database must use its own one: pass a `label` and the database
 * becomes `<database>_<label>_test` (an explicit `TEST_DATABASE_URL` gets the
 * label inserted before its `_test` suffix).
 *
 * Because that is destructive, the target is checked before any SQL runs: its
 * name must end in `_test` and it must not be the application's own database
 * (same server and database name as `DATABASE_URL`, whatever the credentials
 * or options) — the development database behind the preview is never touched.
 */
import pg from "pg";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import * as schema from "./schema";

export const TEST_DATABASE_SUFFIX = "_test";

function databaseName(url: URL): string {
  return decodeURIComponent(url.pathname.replace(/^\//, ""));
}

function quoteIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** Same host and port — credentials and query options are ignored on purpose. */
export function sameServer(a: URL, b: URL): boolean {
  const port = (u: URL) => u.port || "5432";
  return a.hostname.toLowerCase() === b.hostname.toLowerCase() && port(a) === port(b);
}

/** Same server and same database name. */
export function sameDatabase(a: URL, b: URL): boolean {
  return sameServer(a, b) && databaseName(a) === databaseName(b);
}

export type TestDatabaseOptions = {
  /** Per-test-file name part: `<database>_<label>_test`. Letters, digits and `_` only. */
  label?: string;
};

function withLabel(name: string, label: string | undefined): string {
  if (!label) return name;
  if (!/^[a-z0-9_]+$/i.test(label)) throw new Error(`Test bazası etiketi yalnız hərf, rəqəm və «_» ola bilər (alındı: ${label})`);
  return name.endsWith(TEST_DATABASE_SUFFIX)
    ? `${name.slice(0, -TEST_DATABASE_SUFFIX.length)}_${label}${TEST_DATABASE_SUFFIX}`
    : `${name}_${label}`;
}

/**
 * URL of the test database: `TEST_DATABASE_URL` if set, otherwise `DATABASE_URL`
 * with `_test` appended to the database name (with `_<label>` in front of the
 * suffix when a label is given). `appDatabase` is the database the application
 * itself uses (from `DATABASE_URL`), if known — it is used to create the test
 * database on the same server and must never be the target.
 */
export function resolveTestDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
  options: TestDatabaseOptions = {},
): { url: URL; appDatabase: URL | null } {
  const base = env["DATABASE_URL"]?.trim();
  const appDatabase = base ? new URL(base) : null;
  const explicit = env["TEST_DATABASE_URL"]?.trim();
  if (explicit) {
    const url = new URL(explicit);
    url.pathname = `/${withLabel(databaseName(url), options.label)}`;
    return { url, appDatabase };
  }
  if (!appDatabase) throw new Error("Test bazası üçün DATABASE_URL və ya TEST_DATABASE_URL təyin edilməlidir");
  const url = new URL(appDatabase);
  url.pathname = `/${withLabel(`${databaseName(appDatabase)}${TEST_DATABASE_SUFFIX}`, options.label)}`;
  return { url, appDatabase };
}

/** Throws unless `url` is a safe target for `drop schema public cascade`. */
export function assertSafeTestDatabase(url: URL, appDatabase: URL | null): void {
  const name = databaseName(url);
  if (!name.endsWith(TEST_DATABASE_SUFFIX)) {
    throw new Error(`Test bazasının adı «${TEST_DATABASE_SUFFIX}» ilə bitməlidir (alındı: ${name}) — əsas baza təsadüfən silinməsin deyə`);
  }
  if (appDatabase && sameDatabase(url, appDatabase)) {
    throw new Error(`Test bazası tətbiqin öz bazası ilə eyni ola bilməz (${url.hostname}/${name}) — TEST_DATABASE_URL başqa bazaya yönəlməlidir`);
  }
}

async function ensureDatabaseExists(url: URL, adminUrl: URL): Promise<void> {
  const name = databaseName(url);
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    const existing = await admin.query("select 1 from pg_database where datname = $1", [name]);
    if (!existing.rowCount) await admin.query(`create database ${quoteIdentifier(name)}`);
  } finally {
    await admin.end();
  }
}

/** SQL that creates the whole schema from scratch (what `drizzle-kit push` would run on an empty database). */
export async function schemaStatements(): Promise<string[]> {
  const empty = generateDrizzleJson({});
  const current = generateDrizzleJson(schema, empty.id);
  return generateMigration(empty, current);
}

/**
 * Creates the test database if needed, drops and recreates its `public`
 * schema from the current Drizzle definitions and returns its connection URL.
 */
export async function prepareTestDatabase(options: TestDatabaseOptions = {}, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const { url, appDatabase } = resolveTestDatabaseUrl(env, options);
  assertSafeTestDatabase(url, appDatabase);
  // Create the database automatically only when it lives on the application's own server.
  if (appDatabase && sameServer(url, appDatabase)) await ensureDatabaseExists(url, appDatabase);

  const statements = await schemaStatements();
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query("drop schema if exists public cascade");
    await client.query("create schema public");
    for (const statement of statements) await client.query(statement);
  } finally {
    await client.end();
  }
  return url.toString();
}
