import { randomBytes } from "node:crypto";
import type { Request, Response, NextFunction, RequestHandler } from "express";
import { and, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { activityLogTable, db, sessionsTable, settingsTable, userDevicesTable, usersTable, type Role, type User } from "@workspace/db";
import type { SummaryQuery } from "./summary-query";
import { hasPermission, ROLE_PERMISSIONS, type Permission } from "./permissions";
import { gateApplies, readDeviceId } from "./devices";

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

/**
 * One database round trip after the password and device checks. Recheck
 * access on the updated account, so a concurrent disable, credential change
 * or revocation cannot result in a signed cookie. The journal and session
 * commit together. No session or authorization is cached between requests.
 */
export async function finishLogin(res: Response, user: User, deviceId: string, verified: boolean) {
  if (verified !== gateApplies(user)) return;
  const id = randomBytes(32).toString("hex");
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_MS);
  const device = verified ? sql`and exists (
    select 1 from ${userDevicesTable} where user_id = ${user.id} and device_id = ${deviceId}
    and status = 'approved'
  )` : sql``;
  const result = await db.execute<{ hidden: boolean | null }>(sql`
    with account as (
      update ${usersTable} set last_login_at = ${now}, updated_at = ${now}
      where id = ${user.id} and is_active and username = ${user.username}
        and password_hash = ${user.passwordHash} and role = ${user.role}
        and device_approval = ${user.deviceApproval} ${device}
      returning id, full_name, role
    ), opened as (
      insert into ${sessionsTable} (id, user_id, device_id, expires_at)
      select ${id}, id, ${deviceId}, ${expires}::timestamptz from account returning user_id
    ), journal as (
      insert into ${activityLogTable} (actor_id, actor_name, actor_role, action, entity_type, entity_id, summary)
      select id, full_name, role::text, 'auth.login', 'user', id, full_name || ' sistemə daxil oldu'
      from account where role <> 'super_admin'
    )
    select (select journal_hidden from ${settingsTable} where id = 1) as hidden from opened
  `).catch(() => {
    // The underlying driver error can contain bound credentials.
    throw new Error("Unable to commit sign-in");
  });
  const row = result.rows[0];
  if (!row) return;
  res.cookie(SESSION_COOKIE, id, cookieOptions());
  pruneSessions();
  return { journalHidden: row.hidden ?? undefined, sessionId: id };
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
  query: SummaryQuery<unknown>;
};
type Plan = (req: Request, sid: string) => SessionRead | [SessionRead, SessionRead] | undefined;

function permittedRead(plan: SessionRead, user: Reader) {
  return plan.permissions.some(p => hasPermission(user, p)) && (plan.matches?.(user) ?? true);
}

// Project a bounded, read-only dashboard inside the current session lookup.
// Use the same permission table and device policy as the route. No stored
// identity, browser-provided account or previous permission decision is used.
function guardedProjection(req: Request, plan: SessionRead) {
  const roles = Object.keys(ROLE_PERMISSIONS) as Role[];
  const permitted = (botNumberId: number | null) => inArray(usersTable.role,
    roles.filter(role => permittedRead(plan, { role, botNumberId })));
  const device = readDeviceId(req);
  const allowed = and(
    eq(usersTable.isActive, true),
    or(
      and(isNull(usersTable.botNumberId), permitted(null)),
      and(isNotNull(usersTable.botNumberId), permitted(1)),
    ),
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
export function attachUser(planFor: Plan): RequestHandler {
  return async (req, res, next) => {
    // Public probes return no account-specific information. A browser may
    // still send a session cookie on every connectivity check.
    if ((req.method === "GET" || req.method === "HEAD") &&
        (req.path === "/api/healthz" || req.path === "/api/notices/current")) {
      next();
      return;
    }
    const signed = req.signedCookies as Record<string, string | false> | undefined;
    const sid = signed?.[SESSION_COOKIE];
    if (typeof sid === "string" && sid.length > 0) {
      // Direct landings may have two mutually exclusive views. Check each
      // against the live account in SQL and again before decoding the result.
      const restoring = req.method === "GET" && req.path === "/api/auth/me";
      const planned = req.method === "GET" ? planFor(req, sid) : undefined;
      const [plan, alternative] = Array.isArray(planned) ? planned : [planned];
      const lookup = (withDashboard: boolean) => db
        .select({
          user: usersTable, session: sessionsTable, approvedDeviceId: userDevicesTable.id,
          ...(withDashboard && plan ? { snapshot: guardedProjection(req, plan) } : {}),
          ...(withDashboard && alternative ? { otherSnapshot: guardedProjection(req, alternative) } : {}),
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
          and(eq(sessionsTable.id, sid), gt(sessionsTable.expiresAt, new Date())),
        )
        .limit(1)
        .catch((err: unknown) => {
          // Drizzle's message can include session and device parameters.
          // Keep a diagnostic code without forwarding that message to logs.
          const code = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
          const state = typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : "unknown";
          throw new Error(`Session lookup failed (${plan ? "dashboard" : "session"}, ${state})`);
        });
      // A dashboard failure cannot prevent session verification. The retry
      // reads only the live session and the normal screen will load its data.
      const [row] = await (restoring && plan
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
          if (plan && row.snapshot != null && permittedRead(plan, row.user)) {
            res.locals.summary = () => plan.query.decode(row.snapshot);
          } else if (alternative && row.otherSnapshot != null && permittedRead(alternative, row.user)) {
            res.locals.summary = () => alternative.query.decode(row.otherSnapshot);
          }
          req.sessionId = row.session.id;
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
