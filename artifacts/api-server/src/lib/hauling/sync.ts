import { shutdownWork } from "../shutdown-work";
/**
 * Reading of the unloading data from the source into the `hauling_*` tables.
 *
 * What this file guarantees (v2.6, §11):
 *
 *  - only seven plain GET requests are ever sent (`SOURCE_PATHS`); nothing is
 *    written to the source;
 *  - the key comes only from `DASINMA_API_KEY`, the address only from
 *    `DASINMA_API_BASE_URL`; both are read at the moment of a run and are
 *    never stored, logged, returned or exported;
 *  - an address that is not `https:` — or a server whose certificate does not
 *    pass the normal check — gets no request at all, so the key is not sent.
 *    The check cannot be switched off: a process started with it switched off
 *    refuses to read. A redirect is never followed;
 *  - each of the seven resources succeeds or fails on its own; a run is «ok»
 *    only when all seven were read completely;
 *  - a failed, partial or suspiciously empty answer never replaces what is
 *    already held; a row the source no longer lists is marked, not deleted;
 *  - two runs never overlap and runs are rate-limited, also across server
 *    instances (the claim is one atomic upsert);
 *  - every run leaves a row in `hauling_sync_runs` and a line in the server
 *    log. The time of the last successful read exists only there.
 */
import { and, eq, getTableColumns, isNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import {
  db,
  haulingIntegrationTable,
  haulingSyncRunsTable,
  haulingPointsTable,
  haulingUnitsTable,
  haulingTransportTypesTable,
  haulingPeredoksTable,
  haulingProjectsTable,
  haulingShiftsTable,
  haulingReceiptsTable,
  settingsTable,
  HAULING_RESOURCES,
  type HaulingIntegrationRow,
  type HaulingResource,
  type HaulingResourceResult,
  type HaulingResourceState,
  type HaulingSyncRunRow,
  type HaulingSyncTrigger,
} from "@workspace/db";
import { createHash, webcrypto } from "node:crypto";
import { changed } from "../live-updates";
import { combine, rawRows } from "../summary-query";
import { logger } from "../logger";
import { logActivity } from "../activity";
import type { Tx } from "../readings";
import { addDays, bakuDateString } from "../time";
import {
  ContractError,
  SHIFT_PAGE_SIZE,
  SOURCE_PATHS,
  asList,
  asShiftPage,
  mapPeredok,
  mapPoint,
  mapProject,
  mapReceipt,
  mapShift,
  mapTransportType,
  mapUnit,
  shiftsQuery,
  sourceHeaders,
} from "./mapping";
import { refreshLiveChanges } from "./operations/resolve";
import { receiptBatchSize, receiptChangeFilter } from "./receipt-change-filter";
import { mapRows } from "./map-rows";
import { prepareSnapshot } from "./receipt-snapshot";
import { prefilterReceiptRows } from "./receipt-prefilter";

export const SOURCE_KEY_ENV = "DASINMA_API_KEY";
export const SOURCE_ADDRESS_ENV = "DASINMA_API_BASE_URL";

/** Background reading while the server is awake. */
export const INTERVAL_MS = 5 * 60_000;
/** Opening the department starts a reading only when the last attempt is at least this old. */
export const OPEN_GAP_MS = 60_000;
/** One request: headers and body together. */
const REQUEST_TIMEOUT_MS = 60_000;
/** A whole run. Shorter than `STALE_RUN_MS`, so a live run is never taken over. */
const RUN_DEADLINE_MS = 10 * 60_000;
/** A run that has not finished after this long is taken for dead (its server stopped) and its place is given away. */
const STALE_RUN_MS = 15 * 60_000;
/** Upper bound on shift pages per run; a source still sending pages at this point fails the resource. */
export const MAX_PAGES = 400;
const UPSERT_CHUNK = 200;
/** Shifts are re-read this many days back so that late changes are picked up. */
const OVERLAP_DAYS = 2;
/** This many failed runs in a row produce one «hauling.sync.degraded» journal entry. */
export const DEGRADED_AFTER_FAILURES = 3;
/** Rows kept in the run history. */
const KEEP_RUNS = 1000;

export class HaulingError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// ---------------------------------------------------------------- errors

/**
 * Why a resource (or a whole run) failed. Only a code and, for some codes, a
 * number or a field name — never a value read from the source, the key or the
 * address.
 */
export type SourceErrorCode =
  | "bad_address"
  | "not_https"
  | "tls_check_disabled"
  | "certificate"
  | "unreachable"
  | "timeout"
  | "deadline"
  | "redirect"
  | "unauthorized"
  | "http_error"
  | "not_json"
  | "bad_shape"
  | "rows_rejected"
  | "empty_answer"
  | "incomplete_pages"
  | "too_many_pages"
  | "reset_during_read"
  | "internal";

export class SourceError extends Error {
  constructor(public code: SourceErrorCode, public detail: string | null = null) {
    super(detail ? `${code} ${detail}` : code);
  }
}

const HIDDEN = "[gizli]";

/** Removes the key and every form of the address from a text. A last line of defence: the texts are built without them. */
function scrubber(secrets: string[]): (text: string) => string {
  const list = [...new Set(secrets.filter((s) => s.length >= 4))].sort((a, b) => b.length - a.length);
  return (text) => list.reduce((t, s) => t.split(s).join(HIDDEN), text);
}

/** Certificate and TLS failures, by the code Node attaches somewhere in the cause chain. */
const CERTIFICATE_CODE = /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|ALTNAME/;

function transportCode(err: unknown): SourceErrorCode {
  let e: unknown = err;
  for (let depth = 0; depth < 6 && e && typeof e === "object"; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && CERTIFICATE_CODE.test(code)) return "certificate";
    e = (e as { cause?: unknown }).cause;
  }
  return "unreachable";
}

// ---------------------------------------------------------------- configuration

type SourceConfig = { apiKey: string; origin: string; prefix: string; scrub: (text: string) => string };

/** Both parameters are present. Whether they can be used is decided by each run. */
export function isConfigured(): boolean {
  return !!process.env[SOURCE_KEY_ENV]?.trim() && !!process.env[SOURCE_ADDRESS_ENV]?.trim();
}

/** Reads the two parameters; throws before anything could be sent when the address may not be used. */
function readConfig(): SourceConfig {
  const apiKey = process.env[SOURCE_KEY_ENV]?.trim() ?? "";
  const address = process.env[SOURCE_ADDRESS_ENV]?.trim() ?? "";
  let base: URL;
  try {
    base = new URL(address);
  } catch {
    throw new SourceError("bad_address");
  }
  if (base.protocol !== "https:") throw new SourceError("not_https");
  if (base.username || base.password) throw new SourceError("bad_address");
  // The certificate check of this process has been switched off from outside: nothing is sent.
  if (process.env["NODE_TLS_REJECT_UNAUTHORIZED"] === "0") throw new SourceError("tls_check_disabled");
  return {
    apiKey,
    origin: base.origin,
    prefix: base.pathname.replace(/\/+$/, ""),
    scrub: scrubber([apiKey, address, base.href, base.origin, base.host, base.hostname]),
  };
}

// ---------------------------------------------------------------- transport

export type SourceResponse = { status: number; etag?: string | null; json: () => Promise<unknown>; bytes?: () => Promise<ArrayBuffer>; discard?: () => void };
export type Transport = (url: URL, headers: Record<string, string>, signal: AbortSignal) => Promise<SourceResponse>;
export type SyncLog = (level: "info" | "warn" | "error", fields: Record<string, unknown>, message: string) => void;
/** Replaced only by the tests: where requests go and where log lines go. */
export type SyncDeps = { transport?: Transport; log?: SyncLog };

/**
 * The real transport: Node's `fetch` with its default certificate check and no
 * custom agent, so there is nothing here that could relax the check. A
 * redirect is returned as it is (and refused by the caller), never followed —
 * following one would hand the key to another address.
 */
const httpsTransport: Transport = async (url, headers, signal) => {
  if (url.protocol !== "https:") throw new SourceError("not_https");
  const res = await fetch(url, { method: "GET", headers, signal, redirect: "manual" });
  return { status: res.status, etag: res.headers.get("etag"), json: () => res.json(), bytes: () => res.arrayBuffer(), discard: () => void res.body?.cancel().catch(() => {}) };
};

const pinoLog: SyncLog = (level, fields, message) => logger[level](fields, message);

// Optional per-run wall-clock timings; fixed labels and numeric data only.
type SyncTiming = { runId: number; log: SyncLog };
async function timed<T>(timing: SyncTiming | undefined, stage: string, work: () => Promise<T>): Promise<T> {
  if (!timing) return work();
  const start = performance.now();
  let ok = false;
  try {
    const value = await work();
    ok = true;
    return value;
  } finally {
    try {
      timing.log("info", { event: "hauling.sync.timing", runId: timing.runId, stage, ok,
        durationMs: Math.round(performance.now() - start) }, "hauling sync stage timing");
    } catch { /* Diagnostics must not change sync results. */ }
  }
}

type RunContext = {
  timing?: SyncTiming;
  cfg: SourceConfig;
  transport: Transport;
  /** One time stamp for everything this run stores or marks. */
  now: Date;
  deadline: AbortSignal;
  results: Record<HaulingResource, HaulingResourceResult>;
  before: HaulingIntegrationRow;
  receiptTag?: string;
  receiptChanges?: number;
};

const notModified = Symbol("receipt collection not modified");

async function getJson(ctx: RunContext, resource: HaulingResource, query: Record<string, string> = {}, tag?: string, raw = false): Promise<unknown> {
  if (ctx.deadline.aborted) throw new SourceError("deadline");
  const url = new URL(ctx.cfg.prefix + SOURCE_PATHS[resource], ctx.cfg.origin);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const own = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    own.abort();
  }, REQUEST_TIMEOUT_MS);
  const failure = (fallback: () => SourceError): SourceError =>
    ctx.deadline.aborted ? new SourceError("deadline") : timedOut ? new SourceError("timeout") : fallback();
  try {
    ctx.results[resource].requests++;
    let res: SourceResponse;
    try {
      const headers = { ...sourceHeaders(ctx.cfg.apiKey), ...(tag ? { "If-None-Match": tag } : {}) };
      res = await ctx.transport(url, headers, AbortSignal.any([own.signal, ctx.deadline]));
    } catch (err) {
      throw err instanceof SourceError ? err : failure(() => new SourceError(transportCode(err)));
    }
    if (resource === "receipts") {
      if (tag && res.status === 304) {
        res.discard?.();
        return notModified;
      }
      // A partial response must never enter the complete-list missing-row pass.
      if (res.status === 206) { res.discard?.(); throw new SourceError("incomplete_pages", "206"); }
      if (res.status === 200 && res.etag && /^(W\/)?"[!#-~]{1,512}"$/.test(res.etag)) ctx.receiptTag = res.etag;
    }
    if (res.status < 200 || res.status >= 300) {
      res.discard?.();
      if (res.status >= 300 && res.status < 400) throw new SourceError("redirect", String(res.status));
      if (res.status === 401 || res.status === 403) throw new SourceError("unauthorized", String(res.status));
      throw new SourceError("http_error", String(res.status));
    }
    try {
      return raw && res.bytes ? await res.bytes() : await res.json();
    } catch {
      throw failure(() => new SourceError("not_json"));
    }
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- storing

type Executor = typeof db | Tx;
type Mapped = { extId: string };
/** Every mirrored table has `ext_id`, `synced_at` and `missing_since`; the points table stands in for all of them. */
type MirrorTable = typeof haulingPointsTable;

function rejectedError(rejected: number, reasons: string[]): SourceError {
  return new SourceError("rows_rejected", `${rejected}: ${reasons.join(", ")}`);
}

/**
 * Insert-or-update by `ext_id`. Every column is taken from the incoming row,
 * so a row that had been marked as missing loses the mark when it is listed again.
 */
async function upsert<T extends Mapped>(table: unknown, rows: T[], now: Date, ex: Executor = db): Promise<number> {
  if (!rows.length) return 0;
  const t = table as MirrorTable;
  const set: Record<string, SQL> = {};
  for (const [key, col] of Object.entries(getTableColumns(t))) {
    if (key === "id" || key === "extId") continue;
    set[key] = sql`excluded.${sql.identifier(col.name)}`;
  }
  // Optional receipt-only change detection; the default keeps last-read timestamps.
  const setWhere = table === haulingReceiptsTable
    ? receiptChangeFilter(process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS)
    : undefined;
  // Keep catalogs and default mode unchanged. Larger receipt batches are opt-in.
  const chunkSize = setWhere ? receiptBatchSize(process.env.SEABREEZE_HAULING_RECEIPT_BATCH_SIZE) : UPSERT_CHUNK;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize).map((r) => ({ ...r, syncedAt: now }));
    await ex
      .insert(t)
      .values(chunk as never)
      .onConflictDoUpdate({ target: t.extId, set: set as never, ...(setWhere ? { setWhere } : {}) });
  }
  return rows.length;
}

/**
 * Optional receipt-only transport experiment. Use the actual SQL column names
 * (unloadedAt, for example, is issued_at) and PostgreSQL's existing composite
 * type, so the database performs the same typed conversion before conflict
 * comparison. A single bound JSON string replaces thousands of bind values.
 * Do not include id: its existing sequence/default must still be used.
 */
async function upsertReceiptsJsonb(
  rows: ReturnType<typeof mapReceipt>[], now: Date, ex: Executor, setWhere: SQL,
): Promise<number> {
  if (!rows.length) return 0;
  const table = haulingReceiptsTable;
  const columns = Object.entries(getTableColumns(table)).filter(([key]) => key !== "id");
  const names = sql.join(columns.map(([, col]) => sql.identifier(col.name)), sql`, `);
  const selected = sql.join(columns.map(([, col]) => sql`incoming.${sql.identifier(col.name)}`), sql`, `);
  const updates = sql.join(
    columns.filter(([key]) => key !== "extId").map(([, col]) =>
      sql`${sql.identifier(col.name)} = excluded.${sql.identifier(col.name)}`),
    sql`, `,
  );
  // Keep the same row-count bound as the VALUES experiment for an A/B test.
  const chunkSize = receiptBatchSize(process.env.SEABREEZE_HAULING_RECEIPT_BATCH_SIZE);
  for (let i = 0; i < rows.length; i += chunkSize) {
    const payload = JSON.stringify(rows.slice(i, i + chunkSize).map((row) => {
      // Required keys include every existing non-id column. A future schema
      // addition must be handled explicitly, not silently written as null.
      const values: Omit<typeof table.$inferSelect, "id"> = {
        ...row, syncedAt: now, missingSince: null,
      };
      return Object.fromEntries(columns.map(([key, col]) => {
        const value = values[key as keyof typeof values];
        if (value === undefined) throw new Error("receipt_jsonb_missing_column");
        // Preserve Date/number input semantics and Node's UTF-8 encoding,
        // including replacement of an unpaired UTF-16 surrogate in text.
        const encoded = value instanceof Date ? value.toISOString()
          : typeof value === "number" ? String(value)
          : typeof value === "string" ? Buffer.from(value, "utf8").toString("utf8")
          : value;
        return [col.name, encoded];
      }));
    }));
    // Explicit columns, no schema changes, no interpolation of source values
    // into SQL text. WHERE true disambiguates INSERT SELECT ... ON CONFLICT.
    await ex.execute(sql`
      insert into ${table} (${names})
      select ${selected}
      from jsonb_populate_recordset(null::${table}, ${payload}::jsonb) as incoming
      where true
      on conflict (${sql.identifier(table.extId.name)}) do update set ${updates}
      where ${setWhere}
    `);
  }
  return rows.length;
}

/** Rows held and not marked as missing. */
async function heldCount(table: unknown, ex: Executor = db, extra?: SQL): Promise<number> {
  const t = table as MirrorTable;
  const [r] = await ex
    .select({ n: sql<number>`count(*)::int` })
    .from(t)
    .where(and(isNull(t.missingSince), extra));
  return r?.n ?? 0;
}

/** Marks the held rows a complete answer did not list. Nothing is deleted. */
async function markMissing(table: unknown, listed: string[], now: Date, ex: Executor = db, extra?: SQL): Promise<number> {
  const t = table as MirrorTable;
  // A set anti-join avoids scanning a 20k-element array for every held receipt.
  const notListed = listed.length === 0 ? undefined : listed.length < 128
    ? sql`${t.extId} <> all(${sql.param(listed)}::text[])`
    : sql`not exists (select 1 from unnest(${sql.param(listed)}::text[]) as incoming(ext) where incoming.ext = ${t.extId})`;
  const marked = await ex
    .update(t)
    .set({ missingSince: now })
    .where(and(isNull(t.missingSince), notListed, extra))
    .returning({ id: t.id });
  return marked.length;
}

// ---------------------------------------------------------------- the seven readers

/** A catalog: one request without parameters, a JSON array. */
async function readCatalog<T extends Mapped>(ctx: RunContext, resource: HaulingResource, table: unknown, map: (row: unknown) => T): Promise<void> {
  const result = ctx.results[resource];
  const list = asList(await getJson(ctx, resource));
  const { rows, rejected, reasons } = mapRows(list, map);
  result.rejected = rejected;
  // An empty list from a source that had rows is not taken for «everything was removed».
  if (list.length === 0 && (await heldCount(table)) > 0) throw new SourceError("empty_answer");
  result.rows = await upsert(table, rows, ctx.now);
  // With unusable rows the answer is not complete: what could be read is kept, nothing is marked.
  if (rejected > 0) throw rejectedError(rejected, reasons);
  result.missing = await markMissing(table, rows.map((r) => r.extId), ctx.now);
}

// Only a committed, complete read can supply a validator. Never cache source
// rows, keys or addresses. A local reset, edit or deletion must force repair.
type ReceiptProof = {
  scope: string; tag?: string; version: string; rows: number; expires: number;
  digest?: string; ids?: string; signatures?: Set<string>;
};
let previous: ReceiptProof | undefined;

async function mirrorVersion(tx: Tx) {
  await tx.execute(sql`lock table hauling_receipts in share row exclusive mode`);
  return lockedVersion(tx);
}

async function lockedVersion(tx: Tx) {
  const snapshot = await tx.execute<{ stamp: string }>(sql`
    select encode(sha256(convert_to(coalesce(string_agg(id::text || '/' || xmin::text, ',' order by id), ''), 'UTF8')), 'hex') as stamp
    from hauling_receipts`);
  return snapshot.rows[0]!.stamp;
}

/** No invented delta parameters. If the source has no validator we keep the complete GET. */
async function readReceipts(ctx: RunContext): Promise<void> {
  const result = ctx.results.receipts;
  const scope = createHash("sha256").update(JSON.stringify([ctx.cfg.origin, ctx.cfg.prefix, ctx.cfg.apiKey])).digest("hex");
  const conditional = process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS === "1";
  const jsonbFilter = process.env.SEABREEZE_HAULING_RECEIPT_JSONB === "1"
    ? receiptChangeFilter(process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS)
    : undefined;
  const prefilter = process.env.SEABREEZE_HAULING_RECEIPT_PREFILTER === "1";
  const snapshot = !!jsonbFilter && prefilter && process.env.SEABREEZE_HAULING_SNAPSHOT === "1";
  const prior = conditional && previous?.scope === scope && previous.expires > Date.now() &&
    ctx.before.resources?.receipts?.lastSuccessAt ? previous : undefined;
  previous = undefined;
  let digest: string | undefined;
  let drift = false;
  const body = await timed(ctx.timing, "receipts.fetch", async () => {
    let input = await getJson(ctx, "receipts", {}, prior?.tag, snapshot);
    if (snapshot && input instanceof ArrayBuffer) {
      digest = Buffer.from(await webcrypto.subtle.digest("SHA-256", input)).toString("hex");
    }
    if (prior && (input === notModified || (digest && digest === prior.digest))) {
      if (await db.transaction(mirrorVersion) === prior.version) {
        result.rows = prior.rows;
        ctx.receiptChanges = 0;
        previous = prior;
        return notModified;
      }
      drift = true;
      if (input === notModified) input = await getJson(ctx, "receipts", {}, undefined, snapshot);
    }
    return input;
  });
  if (body === notModified) return;
  let version: string | undefined;
  const { rows, rejected, reasons, empty, ids, signatures, sparse, count } = await timed(ctx.timing, "receipts.map", async () => {
    if (snapshot && body instanceof ArrayBuffer) {
      try { return await prepareSnapshot(body, drift ? undefined : { ids: prior?.ids, signatures: prior?.signatures, rows: prior?.rows }); }
      catch (err) {
        if (err instanceof SyntaxError) throw new SourceError("not_json");
        throw err;
      }
    }
    const list = asList(body);
    const mapped = mapRows(list, mapReceipt);
    return { ...mapped, empty: list.length === 0, ids: undefined, signatures: undefined, sparse: false, count: mapped.rows.length };
  });
  let complete = rows;
  let reused = false;
  result.rejected = rejected;
  // Storing and marking go together: a failure in between leaves the table as it was.
  await timed(ctx.timing, "receipts.transaction", () => db.transaction(async (tx) => {
    if (empty && (await heldCount(haulingReceiptsTable, tx)) > 0) throw new SourceError("empty_answer");
    result.rows = await timed(ctx.timing, "receipts.upsert", async () => {
      if (!jsonbFilter) return upsert(haulingReceiptsTable, rows, ctx.now, tx);
      if (!prefilter) {
        return upsertReceiptsJsonb(rows, ctx.now, tx, jsonbFilter);
      }
      // Keep the inclusive upsert duration comparable with the previous runs.
      const candidates = await timed(ctx.timing, "receipts.prefilter", async () => {
        // Every fingerprint includes the source ID. Compare locally only
        // while the exact committed mirror is still locked against writers.
        if (!drift && prior?.signatures && signatures && await mirrorVersion(tx) === prior.version) {
          const known = prior.signatures;
          reused = true;
          if (sparse) return rows;
          return rows.filter((_, i) => !signatures[i] || !known.has(signatures[i]!));
        }
        // A concurrent edit/reset invalidates the sparse result. Rebuild
        // from the same response, never issue a second unvalidated request.
        if (sparse) complete = (await prepareSnapshot(body as ArrayBuffer)).rows;
        return prefilterReceiptRows(tx, complete,
          ctx.timing ? (stage, work) => timed(ctx.timing, stage, work) : undefined, signatures);
      });
      ctx.receiptChanges = candidates.length;
      if (ctx.timing) {
        try {
          ctx.timing.log("info", {
            event: "hauling.sync.receipt_prefilter", runId: ctx.timing.runId,
            sourceRows: count, upsertRows: candidates.length,
            skippedRows: count - candidates.length,
          }, "hauling receipt prefilter counts");
        } catch { /* Diagnostics must not change sync results. */ }
      }
      await timed(ctx.timing, "receipts.upsertCandidates", () => upsertReceiptsJsonb(candidates, ctx.now, tx, jsonbFilter));
      // rows means valid source rows read, not actual writes (as before).
      return count;
    });
    if (!rejected && !(reused && sparse)) {
      result.missing = await timed(ctx.timing, "receipts.markMissing", () =>
        markMissing(haulingReceiptsTable, complete.map((r) => r.extId), ctx.now, tx));
    }
    if (!rejected && conditional && (ctx.receiptTag || signatures)) {
      // A valid, nonempty prepared batch already acquired the writer lock
      // during prefiltering. Empty lists and tag-only reads still need it.
      if (reused && !ctx.receiptChanges && !result.missing) version = prior!.version;
      else version = reused || (signatures && count) ? await lockedVersion(tx) : await mirrorVersion(tx);
    }
  }));
  if (rejected > 0) throw rejectedError(rejected, reasons);
  if (version) {
    previous = {
      scope, version, tag: ctx.receiptTag, rows: result.rows, expires: reused ? prior!.expires : Date.now() + 15 * 60_000,
      digest: signatures ? digest : undefined, ids,
      signatures: signatures ? new Set(signatures.filter((s): s is string => !!s)) : undefined,
    };
  }
}

/** When the one-time reset was done (null — not yet). It empties receipts and shifts. */
async function resetTime(ex: Executor = db): Promise<Date | null> {
  const [settings] = await ex.select({ resetAt: settingsTable.initialResetAt }).from(settingsTable).where(eq(settingsTable.id, 1));
  return settings?.resetAt ?? null;
}

/**
 * The days of shifts asked for: from two days before the last complete read of
 * shifts, and always far enough back to include the oldest shift still held as
 * open; up to tomorrow. Without an earlier complete read there is no lower
 * bound — and a read that began before the one-time reset does not count as
 * one, because the reset emptied the table after it.
 */
async function shiftsWindow(ctx: RunContext): Promise<{ from: string | null; to: string; resetAt: Date | null }> {
  const to = addDays(bakuDateString(ctx.now), 1);
  const resetAt = await resetTime();
  const stored = ctx.before.resources?.shifts?.lastSuccessAt ?? null;
  const last = stored ? new Date(stored) : null;
  if (!last || isNaN(last.getTime()) || (resetAt && last <= resetAt)) return { from: null, to, resetAt };
  let from = bakuDateString(new Date(last.getTime() - OVERLAP_DAYS * 86_400_000));
  const [open] = await db
    .select({ oldest: sql<string | null>`min(${haulingShiftsTable.shiftDate})::text` })
    .from(haulingShiftsTable)
    .where(and(eq(haulingShiftsTable.status, "open"), isNull(haulingShiftsTable.missingSince)));
  if (open?.oldest && open.oldest < from) from = open.oldest;
  return { from, to, resetAt };
}

/**
 * Shifts: pages of `{ total, page, pageSize, rows }`. All pages or nothing — a
 * failure before the last page stores nothing, so the read is not taken for
 * complete. The end is recognised by an empty page, by a page shorter than the
 * page size, by having as many rows as `total` says, or by a page that repeats
 * (a source that ignores `page`); whatever ended it, fewer distinct shifts
 * than `total` is a failure.
 */
async function readShifts(ctx: RunContext): Promise<void> {
  const result = ctx.results.shifts;
  const window = await shiftsWindow(ctx);
  const raw: unknown[] = [];
  const firstRows = new Set<string>();
  let total = 0;
  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) throw new SourceError("too_many_pages", String(MAX_PAGES));
    const answer = asShiftPage(await getJson(ctx, "shifts", shiftsQuery(window, page)));
    if (answer.total === null || answer.total < 0) throw new SourceError("bad_shape", "total");
    total = answer.total;
    if (!answer.rows.length) break;
    const first = JSON.stringify(answer.rows[0]).slice(0, 600);
    if (firstRows.has(first)) break;
    firstRows.add(first);
    raw.push(...answer.rows);
    if (raw.length >= total) break;
    const pageSize = answer.pageSize !== null && answer.pageSize > 0 ? answer.pageSize : SHIFT_PAGE_SIZE;
    if (answer.rows.length < pageSize) break;
  }
  const { rows, rejected, reasons } = mapRows(raw, mapShift);
  result.rejected = rejected;
  if (rows.length + rejected < total) throw new SourceError("incomplete_pages", `${rows.length + rejected}/${total}`);

  const inWindow = window.from
    ? sql`${haulingShiftsTable.shiftDate} between ${window.from} and ${window.to}`
    : sql`(${haulingShiftsTable.shiftDate} is null or ${haulingShiftsTable.shiftDate} <= ${window.to})`;
  await db.transaction(async (tx) => {
    // The one-time reset holds this table for itself while it works, so the lock waits for it. If it
    // was done after the days were chosen, the answer covers too few of them for the emptied table:
    // nothing is stored and the read does not count, and the next one asks for every shift.
    await tx.execute(sql`lock table hauling_shifts in row exclusive mode`);
    if ((await resetTime(tx))?.getTime() !== window.resetAt?.getTime()) throw new SourceError("reset_during_read");
    if (raw.length === 0 && (await heldCount(haulingShiftsTable, tx, inWindow)) > 0) throw new SourceError("empty_answer");
    result.rows = await upsert(haulingShiftsTable, rows, ctx.now, tx);
    if (rejected === 0) result.missing = await markMissing(haulingShiftsTable, rows.map((r) => r.extId), ctx.now, tx, inWindow);
  });
  if (rejected > 0) throw rejectedError(rejected, reasons);
}

const READERS: Record<HaulingResource, (ctx: RunContext) => Promise<void>> = {
  points: (ctx) => readCatalog(ctx, "points", haulingPointsTable, mapPoint),
  units: (ctx) => readCatalog(ctx, "units", haulingUnitsTable, mapUnit),
  transportTypes: (ctx) => readCatalog(ctx, "transportTypes", haulingTransportTypesTable, mapTransportType),
  peredoks: (ctx) => readCatalog(ctx, "peredoks", haulingPeredoksTable, mapPeredok),
  projects: (ctx) => readCatalog(ctx, "projects", haulingProjectsTable, mapProject),
  shifts: readShifts,
  receipts: readReceipts,
};

// ---------------------------------------------------------------- state

export async function getIntegration(): Promise<HaulingIntegrationRow> {
  const [row] = await db.select().from(haulingIntegrationTable).where(eq(haulingIntegrationTable.id, 1));
  if (row) return row;
  const [created] = await db.insert(haulingIntegrationTable).values({ id: 1 }).onConflictDoNothing().returning();
  if (created) return created;
  const [again] = await db.select().from(haulingIntegrationTable).where(eq(haulingIntegrationTable.id, 1));
  return again!;
}

export type SourceState = "not_configured" | "pending" | "ok" | "error";

/**
 * All a screen may know about the reading: not set up, not read yet, fine, or
 * failing. No time, no address, no name of the source.
 */
export async function sourceState(): Promise<SourceState> {
  if (!isConfigured()) return "not_configured";
  const row = await getIntegration();
  return publicState(row.consecutiveFailures, !!row.lastSuccessAt);
}

function publicState(failures: number, succeeded: boolean): SourceState {
  return failures > 0 ? "error" : succeeded ? "ok" : "pending";
}

// Only the two inputs to the public state are needed on a normal restore.
// If this installation has no row yet, let sourceState initialize it.
export function sourceStateQuery() {
  const t = haulingIntegrationTable;
  const flags = rawRows<{ failures: number; succeeded: boolean }>(sql`
    select ${t.consecutiveFailures} as failures, ${t.lastSuccessAt} is not null as succeeded
    from ${t} where ${t.id} = 1`);
  return combine([flags], ([row]) => row && publicState(row.failures, row.succeeded));
}

// ---------------------------------------------------------------- the run

let running = false;

type Claim = { before: HaulingIntegrationRow; startedAt: Date };

/**
 * Takes the single run slot, or returns null: another run holds it (in this
 * process or, through the database row, in another server instance), or the
 * last attempt is more recent than `minGapMs`. One upsert, so two instances
 * cannot both win. A run whose server stopped is given up after `STALE_RUN_MS`.
 */
async function claim(minGapMs: number): Promise<Claim | null> {
  if (running) return null;
  running = true;
  try {
    const startedAt = new Date();
    const t = haulingIntegrationTable;
    const state = { lastStatus: "running", lastSyncAt: startedAt } as const;
    const [before] = await db.insert(t).values({ id: 1, ...state })
      .onConflictDoUpdate({
        target: t.id,
        set: state,
        setWhere: and(
          or(ne(t.lastStatus, "running"), isNull(t.lastSyncAt), lt(t.lastSyncAt, new Date(startedAt.getTime() - STALE_RUN_MS))),
          or(isNull(t.lastSyncAt), lte(t.lastSyncAt, new Date(startedAt.getTime() - minGapMs))),
        ),
      })
      .returning();
    if (!before) {
      running = false;
      return null;
    }
    return { before, startedAt };
  } catch (err) {
    running = false;
    throw err;
  }
}

function emptyResults(): Record<HaulingResource, HaulingResourceResult> {
  const one = (): HaulingResourceResult => ({ ok: false, requests: 0, rows: 0, rejected: 0, missing: 0, error: null });
  return { points: one(), units: one(), transportTypes: one(), peredoks: one(), projects: one(), shifts: one(), receipts: one() };
}

function describe(err: unknown): string {
  if (err instanceof SourceError) return err.message;
  if (err instanceof ContractError) return "bad_shape";
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return `internal ${text.replace(/\s+/g, " ").slice(0, 300)}`;
}

async function execute({ before, startedAt }: Claim, trigger: HaulingSyncTrigger, deps: SyncDeps): Promise<HaulingSyncRunRow> {
  const log = deps.log ?? pinoLog;
  const results = emptyResults();
  let scrub = (text: string): string => text;
  const deadline = new AbortController();
  const deadlineTimer = setTimeout(() => deadline.abort(), RUN_DEADLINE_MS);
  deadlineTimer.unref();
  try {
    const [run] = await db.insert(haulingSyncRunsTable).values({ trigger, status: "running", startedAt }).returning();
    // Whatever is still «running» belongs to a server that stopped: this run holds the only slot.
    await db
      .update(haulingSyncRunsTable)
      .set({ status: "error", error: "abandoned", finishedAt: startedAt })
      .where(and(eq(haulingSyncRunsTable.status, "running"), ne(haulingSyncRunsTable.id, run!.id)));

    const timing = process.env.SEABREEZE_HAULING_SYNC_TIMING === "1" ? { runId: run!.id, log } : undefined;
    let receiptChanges: number | undefined;
    let fatal: string | null = null;
    try {
      const cfg = readConfig();
      scrub = cfg.scrub;
      const ctx: RunContext = { cfg, transport: deps.transport ?? httpsTransport, now: new Date(), deadline: deadline.signal, results, before, timing };
      for (const resource of HAULING_RESOURCES) {
        try {
          await timed(timing, "resource." + resource, () => READERS[resource](ctx));
          results[resource].ok = true;
        } catch (err) {
          results[resource].error = scrub(describe(err));
        }
      }
      receiptChanges = ctx.receiptChanges;
    } catch (err) {
      // The address may not be used: nothing was sent, and no resource was read.
      fatal = scrub(describe(err));
      for (const resource of HAULING_RESOURCES) results[resource].error = fatal;
    }

    // The operations the screens count are brought level with what was just read: only the days this
    // read changed. A failure here leaves the receipts stored; the next read or start-up resolves them.
    try {
      const days = await timed(timing, "operations.refreshLiveChanges", () => refreshLiveChanges());
      if (days || receiptChanges || results.receipts.missing) changed("hauling");
    } catch (err) {
      log("error", { trigger, error: scrub(describe(err)) }, "hauling operations could not be resolved after the read");
    }

    const finishedAt = new Date();
    const failed = HAULING_RESOURCES.filter((r) => !results[r].ok);
    const ok = failed.length === 0;
    if (before.lastStatus !== (ok ? "ok" : "error")) changed("hauling");
    const error = ok ? null : (fatal ?? failed.map((r) => `${r}: ${results[r].error}`).join("; "));
    const counts: Record<string, number> = {};
    const state: Partial<Record<HaulingResource, HaulingResourceState>> = { ...(before.resources ?? {}) };
    for (const r of HAULING_RESOURCES) {
      counts[r] = results[r].rows;
      state[r] = {
        lastAttemptAt: startedAt.toISOString(),
        lastSuccessAt: results[r].ok ? startedAt.toISOString() : (state[r]?.lastSuccessAt ?? null),
        lastError: results[r].error,
      };
    }
    const consecutiveFailures = ok ? 0 : before.consecutiveFailures + 1;

    const [done] = await db
      .update(haulingSyncRunsTable)
      .set({ status: ok ? "ok" : "error", finishedAt, counts, resources: results, error })
      .where(eq(haulingSyncRunsTable.id, run!.id))
      .returning();
    // Only while this run still holds the slot (it was not given away as stale).
    await db
      .update(haulingIntegrationTable)
      .set({
        lastStatus: ok ? "ok" : "error",
        lastError: error,
        lastCounts: counts,
        resources: state,
        consecutiveFailures,
        ...(ok ? { lastSuccessAt: startedAt, degradedAt: null } : {}),
      })
      .where(and(eq(haulingIntegrationTable.id, 1), eq(haulingIntegrationTable.lastSyncAt, startedAt)));

    // The technical log: the only place, with the run history, where the time of the last successful read is written.
    log(
      ok ? "info" : "warn",
      {
        runId: run!.id,
        trigger,
        ok,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        requests: HAULING_RESOURCES.reduce((n, r) => n + results[r].requests, 0),
        lastSuccessAt: (ok ? startedAt : before.lastSuccessAt)?.toISOString() ?? null,
        consecutiveFailures,
        resources: results,
      },
      ok ? "hauling read finished" : "hauling read failed",
    );

    // A streak of failures gets one journal entry, so the outage is visible to
    // someone who never opens Daşınma. No time and no name of the source in it.
    if (!ok && consecutiveFailures >= DEGRADED_AFTER_FAILURES && !before.degradedAt) {
      const written = await logActivity(undefined, {
        action: "hauling.sync.degraded",
        entityType: "hauling_sync",
        entityId: run!.id,
        summary: `Daşınma: boşaltma məlumatı alınmır (ardıcıl ${consecutiveFailures} uğursuz cəhd)`,
        details: { consecutiveFailures },
      });
      if (written) await db.update(haulingIntegrationTable).set({ degradedAt: finishedAt }).where(eq(haulingIntegrationTable.id, 1));
    }

    await db.execute(sql`
      delete from hauling_sync_runs
       where id <= (select id from hauling_sync_runs order by id desc offset ${KEEP_RUNS} limit 1)`);
    return done!;
  } catch (err) {
    // The bookkeeping itself failed (the database, most likely). The slot is given back so the next attempt is not held up.
    log("error", { trigger, error: scrub(describe(err)) }, "hauling read could not be recorded");
    await db
      .update(haulingIntegrationTable)
      .set({ lastStatus: "error", consecutiveFailures: before.consecutiveFailures + 1 })
      .where(and(eq(haulingIntegrationTable.id, 1), eq(haulingIntegrationTable.lastSyncAt, startedAt)))
      .catch(() => {});
    throw new HaulingError(500, "Daşınma məlumatının alınması qeydə alınmadı");
  } finally {
    clearTimeout(deadlineTimer);
    running = false;
  }
}

/**
 * Reads now, unless a run is in progress or the two parameters are missing
 * (null is returned and nothing is recorded). Not rate-limited — the scheduler
 * and the «opened» request go through `requestSync`.
 */
export function runSync(trigger: HaulingSyncTrigger, deps: SyncDeps = {}): Promise<HaulingSyncRunRow | null> {
  if (shutdownWork.draining) return Promise.resolve(null);
  return shutdownWork.track((async () => {
    if (!isConfigured()) return null;
    const claimed = await claim(0);
    return claimed ? execute(claimed, trigger, deps) : null;
  })());
}

/**
 * Starts a reading in the background when enough time has passed since the
 * last attempt: `INTERVAL_MS` for the scheduler, `OPEN_GAP_MS` when somebody
 * opens the department. `finished` is there for the tests; callers do not wait.
 */
export function requestSync(
  trigger: "interval" | "open",
  deps: SyncDeps = {},
): Promise<{ started: boolean; finished: Promise<HaulingSyncRunRow | null> | null }> {
  if (shutdownWork.draining) return Promise.resolve({ started: false, finished: null });
  return shutdownWork.track((async () => {
    if (!isConfigured()) return { started: false, finished: null };
    const claimed = await claim(trigger === "open" ? OPEN_GAP_MS : INTERVAL_MS);
    if (!claimed) return { started: false, finished: null };
    // Claim and detached execution are both tracked, including a claim in flight at stop.
    return { started: true, finished: shutdownWork.track(execute(claimed, trigger, deps).catch(() => null)) };
  })());
}

// ---------------------------------------------------------------- scheduler

const TICK_MS = 60_000;
let initialTick: NodeJS.Timeout | undefined;
let intervalTick: NodeJS.Timeout | undefined;

export function stopHaulingScheduler(): void {
  if (initialTick) clearTimeout(initialTick);
  if (intervalTick) clearInterval(intervalTick);
  initialTick = intervalTick = undefined;
}

/**
 * Background reading while the server is awake. A sleeping server reads
 * nothing; the next person who opens Daşınma starts a reading (`requestSync("open")`).
 */
export function startHaulingScheduler(): void {
  if (shutdownWork.draining || initialTick || intervalTick) return;
  const tick = (): void => {
    requestSync("interval").catch((err: unknown) => {
      logger.error({ error: err instanceof Error ? err.name : "unknown" }, "hauling scheduler tick failed");
    });
  };
  initialTick = setTimeout(() => {
    initialTick = undefined;
    if (shutdownWork.draining) return;
    tick();
    intervalTick = setInterval(tick, TICK_MS).unref();
  }, 15_000).unref();
}
