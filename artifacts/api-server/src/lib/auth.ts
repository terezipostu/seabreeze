import {allowedBrowser, ensureAccess, deniedBrowser, touchDevice} from "./device-control";
import { randomBytes } from "node:crypto";
import type { Request, Response, NextFunction, RequestHandler } from "express";
import { and, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { activityLogTable, db, sessionsTable, settingsTable, userDevicesTable, usersTable, type Role, type User } from "@workspace/db";
import { asLang } from "./i18n/translate";
import { localConnection } from "./first-connection";
import type { SummaryQuery } from "./summary-query";
import { hasPermission, ROLE_PERMISSIONS, type Permission } from "./permissions";
import {
  bindOrRequestDevice, describeAttempt, gateApplies, readDeviceId, type Attempt,
} from "./devices";

export const SESSION_COOKIE = "sb_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const isProduction = process.env.NODE_ENV === "production";

export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isProduction,
    signed: true,
    path: "/",
    maxAge: SESSION_TTL_MS,
  };
}

// Coalesce opportunistic cleanup across successful logins in this process.
// Expiry is checked by attachUser regardless of physical cleanup.
let nextPrune = 0;
function pruneSessions() {
  const now = Date.now();
  if (now < nextPrune) return;
  nextPrune = now + 60 * 60_000;
  void db.delete(sessionsTable).where(lt(sessionsTable.expiresAt, new Date(now))).execute()
    .catch(() => { nextPrune = 0; });
}

/** Opens a session that belongs to one browser (`deviceId` — the value of its device cookie). */
export async function createSession(res: Response, userId: number, deviceId: string): Promise<string> {
  const id = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(sessionsTable).values({ id, userId, deviceId, expiresAt });
  res.cookie(SESSION_COOKIE, id, cookieOptions());
  pruneSessions();
  return id;
}

type LoginResult =
  | { outcome: "signedIn"; verified: boolean; sessionId: string; journalHidden: boolean | undefined }
  | { outcome: "pending" }
  | { outcome: "blocked" }
  | { outcome: "gone" };

/** Called only after successful password verification. No authorization is cached. */
export async function finishLogin(req: Request, res: Response, user: User, deviceId: string): Promise<LoginResult> {
  if (await deniedBrowser(req,user.id,deviceId)) return {outcome:"blocked"};
  if (!gateApplies(user)) return commitLogin(res, user, deviceId);
  const attempt = await describeAttempt(req);
  if (readDeviceId(req) === deviceId) {
    const result = await commitLogin(res, user, deviceId, attempt);
    if (result.outcome !== "gone") return result;
  }
  // New browser, or a cookie without a row for this account. Keep the
  // serialized first-binding path, including its activity journal.
  const gate = await bindOrRequestDevice(user, deviceId, attempt);
  if (gate.outcome !== "approved") return { outcome: gate.outcome };
  return commitLogin(res, user, deviceId);
}

/**
 * Used only inside the sign-in statement, after its account lock. Return the
 * current decision from the row being updated. A repeat never changes it.
 */
function knownDeviceUpdate(deviceId: string, attempt: Attempt, now: Date) {
  return db.update(userDevicesTable)
    .set({
      ...attempt,
      lastSeenAt: sql`case when status = 'approved' then ${now}::timestamptz else last_seen_at end`,
      lastAttemptAt: sql`case when status <> 'approved' then ${now}::timestamptz else last_attempt_at end`,
      attemptCount: sql`attempt_count + case when status = 'approved' then 0 else 1 end`,
    })
    .where(and(
      eq(userDevicesTable.deviceId, deviceId),
      sql`user_id = (select id from locked_account)`,
    ))
    .returning({ status: userDevicesTable.status }).getSQL();
}

/**
 * For a previously known browser, lock the account, update the matching
 * device and use its returned status in the same statement. Neither a
 * pending nor a blocked attempt can reach the session or journal inserts.
 * A newly bound device still needs a live recheck after its transaction.
 */
async function commitLogin(res: Response, user: User, deviceId: string, attempt?: Attempt): Promise<LoginResult> {
  const verified = gateApplies(user);
  const id = randomBytes(32).toString("hex");
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_MS);
  const current = sql`id = ${user.id} and is_active and username = ${user.username}
    and password_hash = ${user.passwordHash} and role = ${user.role}
    and device_approval = ${user.deviceApproval}`;
  const known = attempt ? sql`
    locked_account as (select id from ${usersTable} where ${current} for update),
    seen as (${knownDeviceUpdate(deviceId, attempt, now)}),` : sql``;
  const device = !verified ? sql`` : attempt
    ? sql`and exists (select 1 from seen where status = 'approved')`
    : sql`and exists (
      select 1 from ${userDevicesTable} where user_id = ${user.id} and device_id = ${deviceId}
      and status = 'approved'
    )`;
  const denied = attempt ? sql`union all
    select status, null::boolean from seen where status in ('pending', 'blocked')` : sql``;
  const result = await db.execute<{ outcome: string; hidden: boolean | null }>(sql`
    with ${known} account as (
      update ${usersTable} set last_login_at = ${now}, updated_at = ${now}
      where ${current} ${device}
      returning id, full_name, role
    ), opened as (
      insert into ${sessionsTable} (id, user_id, device_id, expires_at)
      select ${id}, id, ${deviceId}, ${expires}::timestamptz from account returning user_id
    ), journal as (
      insert into ${activityLogTable} (actor_id, actor_name, actor_role, action, entity_type, entity_id, summary)
      select id, full_name, role::text, 'auth.login', 'user', id, full_name || ' sistemə daxil oldu'
      from account where role <> 'super_admin'
    )
    select 'signedIn'::text as outcome, (select journal_hidden from ${settingsTable} where id = 1) as hidden from opened
    ${denied}
  `).catch(() => {
    // The underlying driver error can contain bound credentials.
    throw new Error("Unable to commit sign-in");
  });
  const row = result.rows[0];
  if (row?.outcome === "pending" || row?.outcome === "blocked") return { outcome: row.outcome };
  if (row?.outcome !== "signedIn") return { outcome: "gone" };
  res.cookie(SESSION_COOKIE, id, cookieOptions());
  pruneSessions();
  return { outcome: "signedIn", verified, journalHidden: row.hidden ?? undefined, sessionId: id };
}

export async function destroySession(req: Request, res: Response): Promise<void> {
  if (req.sessionId) {
    await db.delete(sessionsTable).where(eq(sessionsTable.id, req.sessionId));
  }
  res.clearCookie(SESSION_COOKIE, { path: "/" });
}

type Reader = Pick<User, "role" | "botNumberId">;
export type SessionRead = {
  permissions: Permission[];
  matches?: (user: Reader) => boolean;
  /** A delivery must belong to the account of this exact session. */
  ownerId?: number;
  query: SummaryQuery<unknown>;
};
type Plan = (req: Request, sid: string) => SessionRead | SessionRead[] | undefined;

function permittedRead(plan: SessionRead, user: Reader) {
  return plan.permissions.some(p => hasPermission(user, p)) && (plan.matches?.(user) ?? true);
}

const roles = Object.keys(ROLE_PERMISSIONS) as Role[];

// Derive SQL checks from the current role table, including the account's
// bot linkage. Used for individual counters as well as whole dashboards.
export function sessionAccountMatches(matches: (user: Reader) => boolean) {
  const permitted = (botNumberId: number | null) => inArray(usersTable.role,
    roles.filter(role => matches({ role, botNumberId })));
  return or(
    and(isNull(usersTable.botNumberId), permitted(null)),
    and(isNotNull(usersTable.botNumberId), permitted(1)),
  )!;
}

// Use the same permission table and device policy as the route. No stored
// identity, browser-provided account or previous permission decision is used.
function guardedProjection(req: Request, plan: SessionRead) {
  const device = readDeviceId(req);
  const allowed = and(
    eq(usersTable.isActive, true),
    sessionAccountMatches(user => permittedRead(plan, user)),
    plan.ownerId == null ? undefined : eq(usersTable.id, plan.ownerId),
    or(
      eq(usersTable.deviceApproval, false),
      inArray(usersTable.role, roles.filter(role => !gateApplies({ role, deviceApproval: true }))),
      device ? and(eq(sessionsTable.deviceId, device), isNotNull(userDevicesTable.id)) : undefined,
    ),
  );
  return sql`case when ${allowed} then ${plan.query.expression} end`;
}

/**
 * Loads the user for the session cookie (if any).
 *
 * For a profile bound to approved devices the check is made again on every
 * request: the session must have been opened in the browser that sends it
 * (its device cookie matches) and that browser must still be approved for the
 * profile. A session that fails the check is simply not a session — the
 * request is treated as anonymous.
 */
export function attachUser(planFor: Plan, prepareWrite?: Plan): RequestHandler {
  return async (req, res, next) => {
    // Public probes return no account-specific information. A browser may
    // still send a session cookie on every connectivity check.
    if ((req.method === "GET" || req.method === "HEAD") &&
        (req.path === "/api/healthz" || req.path === "/api/notices/current")) {
      next();
      return;
    }
    // These public endpoints use the submitted credentials or the signed
    // device cookie. Only look up an old session if its language is needed.
    if (((req.method === "POST" && req.path === "/api/auth/login") ||
         (req.method === "GET" && req.path === "/api/auth/device-status")) &&
        asLang(req.get("X-Language")?.trim().toLowerCase())) {
      next();
      return;
    }
    const signed = req.signedCookies as Record<string, string | false> | undefined;
    const sid = signed?.[SESSION_COOKIE];
    if (typeof sid === "string" && sid.length > 0) {
      await ensureAccess();
      // Each projection has its own permission and role checks. The planner
      // supplies the entire list, never a set of client-provided queries.
      const restoring = req.method === "GET" && req.path === "/api/auth/me";
      // Only the initial local restore can join an in-flight pool warmup.
      // Build and authorize the live query after the client is available.
      if (restoring && req.get("X-SB-Overview") === "2") {
        const opening = localConnection.take();
        if (opening) await opening;
      }
      const planned = req.method === "GET" ? planFor(req, sid)
        : req.method === "POST" ? prepareWrite?.(req, sid) : undefined;
      const plans = Array.isArray(planned) ? planned : planned ? [planned] : [];
      const project = () => plans.length === 1 ? guardedProjection(req, plans[0]!)
        : sql`json_build_array(${sql.join(plans.map(p => guardedProjection(req, p)), sql`, `)})`;
      const lookup = (withDashboard: boolean) => db
        .select({
          user: usersTable, session: sessionsTable, approvedDeviceId: userDevicesTable.id,
          ...(withDashboard && plans.length ? { snapshot: project() } : {}),
          ...(restoring ? { journalHidden: sql<boolean | null>`(select ${settingsTable.journalHidden} from ${settingsTable} where ${settingsTable.id} = 1)` } : {}),
        })
        .from(sessionsTable)
        .innerJoin(usersTable, eq(usersTable.id, sessionsTable.userId))
        .leftJoin(
          userDevicesTable,
          and(
            eq(userDevicesTable.userId, sessionsTable.userId),
            eq(userDevicesTable.deviceId, sessionsTable.deviceId),
            eq(userDevicesTable.status, "approved"),
          ),
        )
        .where(
          and(eq(sessionsTable.id, sid), gt(sessionsTable.expiresAt, new Date()), allowedBrowser),
        )
        .limit(1)
        .catch((err: unknown) => {
          // Drizzle's message can include session and device parameters.
          // Keep a diagnostic code without forwarding that message to logs.
          const code = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
          const state = typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : "unknown";
          throw new Error(`Session lookup failed (${plans.length ? "dashboard" : "session"}, ${state})`);
        });
      // A dashboard failure cannot prevent session verification. The retry
      // reads only the live session and the normal screen will load its data.
      const [row] = await (restoring && plans.length
        ? lookup(true).catch(() => {
            req.log?.warn("Retrying session restore without dashboard");
            return lookup(false);
          })
        : lookup(true));
      if (row && row.user.isActive) {
        const bound = gateApplies(row.user);
        const deviceOk =
          !bound ||
          (row.session.deviceId !== null && row.approvedDeviceId !== null && readDeviceId(req) === row.session.deviceId);
        if (deviceOk) {
          req.user = row.user;
          // Only the matched handler decodes the authorized result.
          if (row.snapshot != null) {
            const values = plans.length === 1 ? [row.snapshot] : row.snapshot as unknown[];
            const reads = plans.flatMap((plan, i) => values[i] != null && (plan.ownerId == null || plan.ownerId === row.user.id) && permittedRead(plan, row.user)
              ? [() => plan.query.decode(values[i])] : []);
            if (reads.length) {
              if (req.method === "POST") res.locals.registration = reads[0];
              else res.locals.summary = reads[0];
              if (restoring) res.locals.dashboardReads = reads;
            }
          }
          req.sessionId = row.session.id;
          touchDevice(req, row.user.id, row.session.deviceId ?? "legacy:" + row.session.id);
          req.deviceVerified = bound;
          if (typeof row.journalHidden === "boolean") req.sessionJournalHidden = row.journalHidden;
        }
      }
    }
    next();
  };
}

export const requireAuth: RequestHandler = (req, res, next) => {
  if (!req.user) {
    res.status(401).json({ error: "Giriş tələb olunur" });
    return;
  }
  next();
};

export function requirePermission(...permissions: Permission[]): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: "Giriş tələb olunur" });
      return;
    }
    const ok = permissions.some((p) => hasPermission(req.user!, p));
    if (!ok) {
      res.status(403).json({ error: "Bu əməliyyat üçün icazəniz yoxdur" });
      return;
    }
    next();
  };
}

export function can(user: User, permission: Permission): boolean {
  return hasPermission(user, permission);
}

export function isSuperAdmin(user: User | undefined): boolean {
  return user?.role === "super_admin";
}

/** Cache-busting token of the profile photo; null when the account has none. */
export function photoVersion(u: Pick<User, "photoUpdatedAt">): string | null {
  return u.photoUpdatedAt ? String(u.photoUpdatedAt.getTime()) : null;
}

/**
 * `deviceVerified` — the profile is bound to approved devices and has at least
 * one (the blue mark next to the name); the caller works it out.
 */
export function serializeUser(u: User, deviceVerified: boolean, botNumberName: string | null = null) {
  return {
    id: u.id,
    botNumberId: u.botNumberId,
    botNumberName,
    username: u.username,
    fullName: u.fullName,
    firstName: u.firstName,
    lastName: u.lastName,
    position: u.position,
    phone: u.phone,
    photoVersion: photoVersion(u),
    role: u.role,
    language: u.language === "ru" ? ("ru" as const) : ("az" as const),
    isActive: u.isActive,
    deviceApproval: gateApplies(u),
    deviceVerified: gateApplies(u) && deviceVerified,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt,
  };
}

// ---- login throttle
// A wrong-password lock belongs to a username *as tried from one address*, so a stranger who only knows a colleague's
// username cannot lock the colleague out from his own computer. A second, wider limit stops one address from trying
// many usernames. Both are kept in memory and lost on restart.
type Failure = { count: number; since: number; until: number };
const failures = new Map<string, Failure>();
export const MAX_FAILURES = 8; // wrong passwords for one username from one address
export const MAX_FAILURES_PER_ADDRESS = 40; // wrong passwords from one address, any usernames
export const FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const LOCK_MS = 5 * 60 * 1000;

const keysOf = (username: string, ip: string | null): { pair: string; address: string } => ({
  pair: `u:${username}|${ip ?? "?"}`,
  address: `ip:${ip ?? "?"}`,
});

function prune(now: number): void {
  if (failures.size < 500) return;
  for (const [k, f] of failures) if (f.until <= now && now - f.since > FAILURE_WINDOW_MS) failures.delete(k);
}

function locked(key: string, now: number): boolean {
  const f = failures.get(key);
  if (!f) return false;
  if (f.until > now) return true;
  if (f.until && f.until <= now) failures.delete(key);
  return false;
}

export function loginLocked(username: string, ip: string | null = null, now = Date.now()): boolean {
  const k = keysOf(username, ip);
  return locked(k.pair, now) || locked(k.address, now);
}

function note(key: string, max: number, now: number): void {
  let f = failures.get(key);
  if (!f || (f.until <= now && now - f.since > FAILURE_WINDOW_MS)) f = { count: 0, since: now, until: 0 };
  f.count += 1;
  if (f.count >= max) {
    f.until = now + LOCK_MS;
    f.count = 0;
    f.since = now;
  }
  failures.set(key, f);
}

export function noteLoginFailure(username: string, ip: string | null = null, now = Date.now()): void {
  prune(now);
  const k = keysOf(username, ip);
  note(k.pair, MAX_FAILURES, now);
  note(k.address, MAX_FAILURES_PER_ADDRESS, now);
}

/** A right password clears only the pair counter: the address-wide count keeps counting what the address did to others. */
export function clearLoginFailures(username: string, ip: string | null = null): void {
  failures.delete(keysOf(username, ip).pair);
}
