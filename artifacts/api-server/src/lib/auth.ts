import { randomBytes } from "node:crypto";
import type { Request, Response, NextFunction, RequestHandler } from "express";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db, sessionsTable, settingsTable, userDevicesTable, usersTable, type User } from "@workspace/db";
import { hasPermission, type Permission } from "./permissions";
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

/** Opens a session that belongs to one browser (`deviceId` — the value of its device cookie). */
export async function createSession(res: Response, userId: number, deviceId: string): Promise<string> {
  const id = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(sessionsTable).values({ id, userId, deviceId, expiresAt });
  res.cookie(SESSION_COOKIE, id, cookieOptions());
  // opportunistic cleanup of expired sessions
  void db.delete(sessionsTable).where(lt(sessionsTable.expiresAt, new Date()));
  return id;
}

export async function destroySession(req: Request, res: Response): Promise<void> {
  if (req.sessionId) {
    await db.delete(sessionsTable).where(eq(sessionsTable.id, req.sessionId));
  }
  res.clearCookie(SESSION_COOKIE, { path: "/" });
}

/**
 * Loads the user for the session cookie (if any). Never rejects.
 *
 * For a profile bound to approved devices the check is made again on every
 * request: the session must have been opened in the browser that sends it
 * (its device cookie matches) and that browser must still be approved for the
 * profile. A session that fails the check is simply not a session — the
 * request is treated as anonymous.
 */
export const attachUser: RequestHandler = async (req, _res, next) => {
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
    // Session restore only needs a single display flag. Include it in the
    // live session read without adding any settings work to normal requests.
    const restoring = req.method === "GET" && req.path === "/api/auth/me";
    const [row] = await db
      .select({
        user: usersTable, session: sessionsTable, approvedDeviceId: userDevicesTable.id,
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
      .limit(1);
    if (row && row.user.isActive) {
      const bound = gateApplies(row.user);
      const deviceOk =
        !bound ||
        (row.session.deviceId !== null && row.approvedDeviceId !== null && readDeviceId(req) === row.session.deviceId);
      if (deviceOk) {
        req.user = row.user;
        req.sessionId = row.session.id;
        req.deviceVerified = bound;
        if (typeof row.journalHidden === "boolean") req.sessionJournalHidden = row.journalHidden;
      }
    }
  }
  next();
};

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
