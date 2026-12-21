import { pool } from "@workspace/db";
import { HttpError } from "./http-error";
import {
  bridgePresent, entryInput, eventInput, key, MODEL, ORIGIN, publicHint, rank, requireValid,
  type Answer, type Hint,
} from "./writing-policy";

type DbClient = Pick<typeof pool, "query">;
async function transaction<T>(work: (tx: DbClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally { client.release(); }
}

// The staging user owns the staging database. These tables are separate from
// application data. No alterations or writes to public.* or sb_registration.*.
export const WRITING_SCHEMA = `
  CREATE SCHEMA IF NOT EXISTS sb_writing;
  CREATE TABLE IF NOT EXISTS sb_writing.settings (
    id int PRIMARY KEY CHECK (id = 1), enabled boolean NOT NULL DEFAULT true,
    external boolean NOT NULL DEFAULT false, daily_limit int NOT NULL DEFAULT 8000
      CHECK(daily_limit BETWEEN 1 AND 10000)
  );
  INSERT INTO sb_writing.settings (id) VALUES (1) ON CONFLICT DO NOTHING;
  CREATE TABLE IF NOT EXISTS sb_writing.entries (
    id serial PRIMARY KEY, kind text NOT NULL, normalized text NOT NULL,
    original text NOT NULL, replacement text NOT NULL, source text NOT NULL,
    confidence integer NOT NULL CHECK(confidence BETWEEN 0 AND 100),
    approved boolean NOT NULL, uses integer NOT NULL DEFAULT 0, last_used timestamptz,
    UNIQUE (kind,normalized)
  );
  CREATE TABLE IF NOT EXISTS sb_writing.history (
    id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
    action text NOT NULL, kind text NOT NULL, source text NOT NULL,
    original text NOT NULL DEFAULT '', replacement text NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS history_time ON sb_writing.history(at);
  CREATE TABLE IF NOT EXISTS sb_writing.quota (
    day date PRIMARY KEY, spent numeric(14,3) NOT NULL DEFAULT 0,
    retry_at timestamptz, reason text
  );
  -- Earlier totals may contain unconfirmed reservations. Don't backfill them
  -- as token estimates or assume an old request returned a usable suggestion.
  ALTER TABLE sb_writing.quota ADD COLUMN IF NOT EXISTS estimated numeric(14,3) NOT NULL DEFAULT 0;
  ALTER TABLE sb_writing.history ADD COLUMN IF NOT EXISTS outcome text;
  CREATE TABLE IF NOT EXISTS sb_writing.cache (
    hints text PRIMARY KEY, suggestions text[] NOT NULL, at timestamptz NOT NULL DEFAULT now()
  );
`;

let initialized: Promise<void> | null = null;
export function ensureWriting() {
  if (process.env.PUBLIC_APP_URL !== ORIGIN || Reflect.get(globalThis, Symbol.for("sbstage-entry-1")) !== true) {
    throw new HttpError(404, "Tapılmadı");
  }
  return initialized ??= transaction(async client => {
    const identity = await client.query(`SELECT current_database()='seabreeze_stage'
      AND current_user='sbstage' AND current_user=session_user AND inet_server_addr() IS NULL
      AND current_setting('port')='55458' AND current_setting('listen_addresses')='' AS ok`);
    if (identity.rows[0]?.ok !== true) throw new HttpError(404, "Tapılmadı");
    await client.query("SET LOCAL lock_timeout='2s'");
    await client.query("SELECT pg_advisory_xact_lock(18710, 9132)");
    await client.query(WRITING_SCHEMA);
    await client.query("DELETE FROM sb_writing.cache WHERE at < now() - interval '7 days'");
  }).catch(error => { initialized = null; throw error; });
}

const UTC_DAY = "(now() AT TIME ZONE 'UTC')::date";
const BAKU_DAY = "(now() AT TIME ZONE 'Asia/Baku')::date";
// Reserve a conservative ceiling per in-flight request, then reconcile with the
// provider's token counts. If usage is missing or the API crashes keep the reserve.
const RESERVE = 24;
const bridge = { present: bridgePresent, rank };

async function current(provider = bridge) {
  const { rows } = await pool.query(`SELECT enabled,external,daily_limit AS "dailyLimit",
      COALESCE(spent,0)::float AS used, COALESCE(estimated,0)::float AS estimated,
      COALESCE(spent-estimated,0)::float AS unconfirmed,
      (` + UTC_DAY + ` + 1)::timestamp AT TIME ZONE 'UTC' AS "resetAt",
      CASE WHEN retry_at > now() THEN reason END AS pause, retry_at AS "retryAt"
    FROM sb_writing.settings LEFT JOIN sb_writing.quota ON day=` + UTC_DAY + ` WHERE id=1`);
  const { enabled, external, dailyLimit, used, estimated, unconfirmed, resetAt, pause, retryAt } = rows[0]!;
  const configured = await provider.present();
  const remaining = Math.max(0, Math.round((dailyLimit - used) * 1000) / 1000);
  const status = !enabled ? "off" : !external || !configured ? "local"
    : remaining < RESERVE ? "limited" : pause ?? "available";
  // A provider pause belongs to this UTC bucket. Never advertise a retry
  // after the next quota reset, or before there is room for a reservation.
  const pausedUntil = pause && remaining >= RESERVE ? (retryAt < resetAt ? retryAt : resetAt) : null;
  return { enabled, external, configured, status, resetAt, pausedUntil, reservationSize: RESERVE,
    dailyLimit, used, estimated, unconfirmed, remaining, model: MODEL, cost: 0 };
}

export async function dictionary() {
  const { enabled, status } = await current();
  const entries = enabled
    ? (await pool.query("SELECT id,kind,original,replacement FROM sb_writing.entries WHERE approved ORDER BY id")).rows : [];
  return { enabled, external: status === "available", entries };
}

export async function adminSnapshot() {
  const [settings, list, recent, stats] = await Promise.all([
    current(),
    pool.query(`SELECT id,kind,original,replacement,source,uses,confidence,approved,last_used AS "lastUsed"
      FROM sb_writing.entries ORDER BY approved ASC, id DESC`),
    pool.query(`SELECT kind,original,replacement,source,action,at
      FROM sb_writing.history WHERE action<>'request' ORDER BY id DESC LIMIT 100`),
    pool.query(`SELECT action,source,outcome,count(*)::int AS month,
        count(*) FILTER (WHERE at >= (` + BAKU_DAY + `::timestamp AT TIME ZONE 'Asia/Baku'))::int AS today
      FROM sb_writing.history
      WHERE at >= (date_trunc('month', now() AT TIME ZONE 'Asia/Baku') AT TIME ZONE 'Asia/Baku')
      GROUP BY action,source,outcome`),
  ]);
  const counts = (period: "today" | "month") => {
    const outcomes = { suggested: 0, noMatch: 0, unavailable: 0, invalid: 0, limited: 0, unknown: 0 };
    const all = { total: 0, local: 0, learned: 0, external: 0, undo: 0, requests: 0, outcomes };
    for (const row of stats.rows) {
      const n = row[period];
      if (row.action === "request") {
        all.requests += n;
        const key = Object.hasOwn(outcomes, row.outcome) ? row.outcome as keyof typeof outcomes : "unknown";
        outcomes[key] += n;
      }
      else if (row.action === "undo") all.undo += n;
      else { all.total += n; all[row.source as "local" | "learned" | "external"] += n; }
    }
    return all;
  };
  const approved = list.rows.filter(r => r.approved).length;
  return { ...settings, entries: list.rows, history: recent.rows, today: counts("today"),
    month: counts("month"), approved, pending: list.rows.length - approved };
}

export async function setSettings(data: Record<string, unknown>) {
  const { enabled, external, dailyLimit } = data;
  requireValid(Object.keys(data).length && Object.keys(data).every(k => ["enabled","external","dailyLimit"].includes(k)));
  requireValid(enabled === undefined || typeof enabled === "boolean");
  requireValid(external === undefined || typeof external === "boolean");
  requireValid(dailyLimit === undefined || (Number.isInteger(dailyLimit) && Number(dailyLimit) >= 1 && Number(dailyLimit) <= 10000));
  await pool.query(`UPDATE sb_writing.settings SET enabled=COALESCE($1,enabled),
    external=COALESCE($2,external),daily_limit=COALESCE($3,daily_limit) WHERE id=1`, [enabled, external, dailyLimit]);
}

export async function saveEntry(input: Record<string, unknown>, id?: number) {
  const keys = Object.keys(input);
  requireValid(keys.length && keys.every(k => ["original","replacement","kind","approved"].includes(k)));
  await transaction(async tx => {
    const existing = id === undefined ? {} : (await tx.query("SELECT * FROM sb_writing.entries WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!existing) throw new HttpError(404, "Tapılmadı");
    const { original, normalized, replacement, kind, approved } = entryInput({ ...existing, ...input });
    const params = [kind, normalized, original, replacement, approved];
    if (id === undefined) {
      await tx.query(`INSERT INTO sb_writing.entries
        (kind,normalized,original,replacement,approved,source,confidence)
        VALUES ($1,$2,$3,$4,$5,'admin',CASE WHEN $5 THEN 100 ELSE 0 END)`, params);
    } else {
      await tx.query(`UPDATE sb_writing.entries SET kind=$1,normalized=$2,original=$3,replacement=$4,approved=$5,
        confidence=CASE WHEN $5 THEN 100 ELSE 0 END,
        source=CASE WHEN (kind,original,replacement) IS DISTINCT FROM ($1,$3,$4) THEN 'admin' ELSE source END
        WHERE id=$6`, [...params,id]);
    }
  });
}

export async function deleteEntry(id: number) {
  if (!(await pool.query("DELETE FROM sb_writing.entries WHERE id=$1", [id])).rowCount) {
    throw new HttpError(404, "Tapılmadı");
  }
}

export async function logEvents(events: unknown) {
  requireValid(Array.isArray(events) && events.length && events.length <= 20);
  const decoded = events.map(eventInput);
  // Only a user acceptance can create a pending rule. No client event ever
  // updates a replacement or approves a rule; only the admin endpoints do that.
  await pool.query(`
    WITH incoming AS (
      SELECT a.* FROM jsonb_to_recordset($1::jsonb) AS a(
        action text, kind text, normalized text, original text, replacement text, source text, "entryId" integer
      ) WHERE (SELECT enabled FROM sb_writing.settings WHERE id=1)
    ), candidates AS (
      SELECT DISTINCT ON (kind,normalized) * FROM incoming
      WHERE action='accept' AND original<>'' AND source IN ('external','local')
      ORDER BY kind,normalized,original,replacement
    ), known AS (
      SELECT kind,normalized,replacement,count(*) AS n FROM incoming
      WHERE action<>'undo' AND original<>'' GROUP BY kind,normalized,replacement
    ), matches AS (
      SELECT e.id, count(*) AS n FROM incoming i JOIN sb_writing.entries e
      ON e.kind=i.kind AND (
        (i."entryId" IS NOT NULL AND i."entryId"=e.id AND e.approved)
        OR (i."entryId" IS NULL AND i.normalized=e.normalized AND i.replacement=e.replacement)
      ) WHERE i.action<>'undo' GROUP BY e.id
    ), hit AS (
      UPDATE sb_writing.entries e SET last_used=now(), uses=e.uses+k.n FROM matches k WHERE e.id=k.id
    ), pending AS (
      INSERT INTO sb_writing.entries (kind,normalized,original,replacement,source,confidence,approved,last_used,uses)
      SELECT c.kind,c.normalized,c.original,c.replacement,c.source,0,false,now(),k.n
      FROM candidates c JOIN known k USING(kind,normalized,replacement)
      ON CONFLICT(kind,normalized) DO NOTHING
    )
    INSERT INTO sb_writing.history (action,kind,original,replacement,source)
      SELECT action,kind,original,replacement,source FROM incoming
  `,[JSON.stringify(decoded)]);
}

const none = { source: "local", suggestions: [] as string[] };
const pending = new Map<string, Promise<typeof none>>();

export async function suggest(kind: string, original: string, provider = bridge) {
  const state = await current(provider);
  if (!state.enabled) return none;
  const { rows } = await pool.query(
    "SELECT replacement FROM sb_writing.entries WHERE approved AND kind=$1 AND normalized=$2",
    [kind,key(original)]);
  if (rows[0]) return { source: "learned", suggestions: [rows[0].replacement] };
  if (state.status !== "available") return none;
  const hint = publicHint(kind, original);
  if (!hint) return none;
  const id = JSON.stringify([MODEL, hint]);
  const same = pending.get(id);
  if (same) return same;
  if (pending.size >= 3) return none;
  const attempt = queryOnce(id, hint, provider.rank).finally(() => pending.delete(id));
  pending.set(id, attempt);
  return attempt;
}

async function queryOnce(id: string, hint: Hint, ask: (hint: Hint) => Promise<Answer>) {
  // Stage is a single process; promises coalesce simultaneous requests and
  // PostgreSQL keeps successful answers across page changes and API restarts.
  const prior = await pool.query(`SELECT suggestions FROM sb_writing.cache
    WHERE hints=$1 AND at > now() - interval '7 days'`, [id]);
  if (prior.rows[0]) return { source: "external", suggestions: prior.rows[0].suggestions as string[] };
  const reservation = await transaction(async tx => {
    await tx.query("INSERT INTO sb_writing.quota(day) VALUES ("+ UTC_DAY + ") ON CONFLICT DO NOTHING");
    const reserved = await tx.query(`UPDATE sb_writing.quota q SET spent=spent+$1
      FROM sb_writing.settings s WHERE s.id=1 AND s.enabled AND s.external
      AND q.day=` + UTC_DAY + ` AND (q.retry_at IS NULL OR q.retry_at<=now())
      AND q.spent+$1<=s.daily_limit RETURNING q.day::text AS reserved`, [RESERVE]);
    if (!reserved.rows[0]) return null;
    const event = await tx.query("INSERT INTO sb_writing.history(action,kind,source) VALUES('request',$1,'external') RETURNING id", [hint.kind]);
    return { day: reserved.rows[0].reserved, eventId: event.rows[0].id };
  });
  if (!reservation) return none;

  // No open transaction or pool client while waiting for an optional provider.
  const answer = await ask(hint).catch(() => ({ state: "unavailable", seconds: 60, suggestions: [], cost: null } as Answer));
  await transaction(async tx => {
    const bad = answer.state !== "ok";
    await tx.query(`UPDATE sb_writing.quota SET spent=spent+$2, estimated=estimated+$6,
      retry_at=CASE WHEN $3 THEN GREATEST(retry_at, now() + $4 * interval '1 second') ELSE retry_at END,
      reason=CASE WHEN $3 AND (retry_at IS NULL OR retry_at <= now() + $4 * interval '1 second')
        THEN $5 ELSE reason END WHERE day=$1`,
      [reservation.day, (answer.cost ?? RESERVE) - RESERVE, bad, answer.seconds,
        answer.state === "limited" ? "limited" : "unavailable", answer.cost ?? 0]);
    // Keep only the outcome on this request, never a prompt or provider response.
    const outcome = bad ? answer.state : answer.suggestions.length ? "suggested" : "noMatch";
    await tx.query("UPDATE sb_writing.history SET outcome=$2 WHERE id=$1", [reservation.eventId, outcome]);
    if (!bad) await tx.query(`INSERT INTO sb_writing.cache(hints,suggestions) VALUES ($1,$2)
      ON CONFLICT(hints) DO UPDATE SET suggestions=excluded.suggestions,at=now()`, [id,answer.suggestions]);
  });
  return answer.state === "ok" ? { source: "external", suggestions: answer.suggestions } : none;
}
