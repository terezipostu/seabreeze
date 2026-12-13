/**
 * «Cihaz təsdiqi» (v2.6 §9): a profile with the switch on signs in only from
 * browsers approved for it.
 *
 * - A device is one browser: the server hands every browser a long-lived,
 *   signed cookie scripts cannot read. Another browser on the same computer,
 *   or the same browser after its storage was cleared, is a new device.
 * - The first sign-in after the switch was turned on binds its browser. From
 *   then on an unknown browser — with the right password — only leaves a
 *   request and gets no session until Admin decides; a rejected one is refused
 *   until the block is lifted. Repeated attempts never add a request.
 * - The check is repeated on every request (see `attachUser`): the session
 *   must have been opened in this very browser and the browser must still be
 *   approved for the profile.
 * - A Super Admin account is never bound: the technical owner must not be
 *   locked out.
 *
 * The cookie value is a credential and never leaves the server; people see the
 * short code derived from it.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { and, asc, count, desc, eq, inArray, ne, sql } from "drizzle-orm";
import {
  db,
  sessionsTable,
  userDevicesTable,
  usersTable,
  type DeviceStatus,
  type User,
  type UserDeviceRow,
} from "@workspace/db";
import { logActivity } from "./activity";
import { clientAddress, classifyIp } from "./client-ip";
import { cityLabel, countryName, lookupPlace } from "./geo";
import { HttpError } from "./http-error";
import { describeClient } from "./user-agent";

export const DEVICE_COOKIE = "sb_device";
/** Browsers keep a cookie for 400 days at most; it is renewed at every sign-in and session check. */
const DEVICE_TTL_MS = 400 * 24 * 60 * 60 * 1000;
const DEVICE_ID_RE = /^[0-9a-f]{64}$/;

const isProduction = process.env.NODE_ENV === "production";

function deviceCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isProduction,
    signed: true,
    path: "/",
    maxAge: DEVICE_TTL_MS,
  };
}

/** The identity of the browser that sent the request; null when it has none yet (or the cookie was tampered with). */
export function readDeviceId(req: Request): string | null {
  const signed = req.signedCookies as Record<string, string | false> | undefined;
  const value = signed?.[DEVICE_COOKIE];
  return typeof value === "string" && DEVICE_ID_RE.test(value) ? value : null;
}

/** Renews the cookie of a browser that has one. */
export function renewDeviceCookie(req: Request, res: Response): void {
  const id = readDeviceId(req);
  if (id) res.cookie(DEVICE_COOKIE, id, deviceCookieOptions());
}

/** The browser's identity, handing it one when it has none. */
export function ensureDeviceId(req: Request, res: Response): string {
  const id = readDeviceId(req) ?? randomBytes(32).toString("hex");
  res.cookie(DEVICE_COOKIE, id, deviceCookieOptions());
  return id;
}

/** What people see instead of the identity: XXXX-XXXX-XXXX. */
export function deviceCode(deviceId: string): string {
  const hex = createHash("sha256").update(deviceId).digest("hex").slice(0, 12).toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

/** Whether sign-in of this account is bound to approved browsers. */
export function gateApplies(user: Pick<User, "deviceApproval" | "role">): boolean {
  return user.deviceApproval && user.role !== "super_admin";
}

// ---------------------------------------------------------------- what an attempt looked like

type Attempt = Pick<
  UserDeviceRow,
  "ip" | "geoCountry" | "geoCity" | "userAgent" | "deviceKind" | "deviceModel" | "osName" | "osVersion" | "browserName" | "browserVersion"
>;

async function describeAttempt(req: Request): Promise<Attempt> {
  const address = clientAddress(req.headers, req.socket.remoteAddress);
  // Only the layout of the proxy chain is logged, never an address.
  req.log?.info({ chain: address.shape }, "device attempt: address chain");
  const place = await lookupPlace(address.ip);
  const client = describeClient(req.headers);
  return {
    ip: address.ip,
    geoCountry: place?.countryCode ?? null,
    geoCity: place?.city ?? null,
    userAgent: client.userAgent,
    deviceKind: client.deviceKind,
    deviceModel: client.deviceModel,
    osName: client.osName,
    osVersion: client.osVersion,
    browserName: client.browserName,
    browserVersion: client.browserVersion,
  };
}

// ---------------------------------------------------------------- the sign-in gate

export type GateResult =
  /** The account is not bound to devices: sign in as usual. */
  | { outcome: "open" }
  /** The account was switched off or removed while the password was being checked. */
  | { outcome: "gone" }
  /** This browser may open a session. `bound` — it was bound just now, by the first sign-in. */
  | { outcome: "approved"; bound: boolean; device: UserDeviceRow }
  /** A request waits for a decision. `created` — this attempt created it. */
  | { outcome: "pending"; created: boolean; device: UserDeviceRow }
  | { outcome: "blocked"; device: UserDeviceRow };

/**
 * Decides what a sign-in with the right password gets from this browser.
 * Runs under a lock on the account row, so two browsers signing in at the
 * same moment cannot both be taken for «the first one».
 */
export async function passDeviceGate(req: Request, user: User, deviceId: string): Promise<GateResult> {
  if (!gateApplies(user)) return { outcome: "open" };
  const attempt = await describeAttempt(req);
  const now = new Date();
  // Returning approved browsers can update the existing row in a single
  // statement. Lock the active account first, just as the binding path does.
  // An unrecognised, pending or blocked browser always follows the full gate.
  if (readDeviceId(req) === deviceId) {
    const [approved] = await db.update(userDevicesTable)
      .set({ ...attempt, lastSeenAt: now })
      .where(and(
        eq(userDevicesTable.deviceId, deviceId),
        eq(userDevicesTable.status, "approved"),
        eq(userDevicesTable.userId, user.id),
        sql`exists (select 1 from ${usersTable}
          where id = ${user.id} and is_active and device_approval and role = ${user.role} for update)`,
      )).returning();
    if (approved) return { outcome: "approved", bound: false, device: approved };
  }
  const result = await db.transaction(async (tx): Promise<GateResult> => {
    const [fresh] = await tx.select().from(usersTable).where(eq(usersTable.id, user.id)).for("update");
    if (!fresh || !fresh.isActive) return { outcome: "gone" };
    if (!gateApplies(fresh)) return { outcome: "open" };

    const [known] = await tx
      .select()
      .from(userDevicesTable)
      .where(and(eq(userDevicesTable.userId, user.id), eq(userDevicesTable.deviceId, deviceId)));
    if (known?.status === "approved") {
      const [device] = await tx
        .update(userDevicesTable)
        .set({ ...attempt, lastSeenAt: now })
        .where(eq(userDevicesTable.id, known.id))
        .returning();
      return { outcome: "approved", bound: false, device: device! };
    }
    if (known) {
      // One more attempt of the same request: nothing new is created.
      const [device] = await tx
        .update(userDevicesTable)
        .set({ ...attempt, lastAttemptAt: now, attemptCount: sql`${userDevicesTable.attemptCount} + 1` })
        .where(eq(userDevicesTable.id, known.id))
        .returning();
      return known.status === "blocked"
        ? { outcome: "blocked", device: device! }
        : { outcome: "pending", created: false, device: device! };
    }

    const [approved] = await tx
      .select({ n: count() })
      .from(userDevicesTable)
      .where(and(eq(userDevicesTable.userId, user.id), eq(userDevicesTable.status, "approved")));
    const first = (approved?.n ?? 0) === 0;
    const [device] = await tx
      .insert(userDevicesTable)
      .values({
        userId: user.id,
        deviceId,
        ...attempt,
        requestedAt: now,
        lastAttemptAt: now,
        ...(first
          ? { status: "approved" as const, approvedVia: "first_login" as const, decidedAt: now, lastSeenAt: now }
          : { status: "pending" as const }),
      })
      .returning();
    return first ? { outcome: "approved", bound: true, device: device! } : { outcome: "pending", created: true, device: device! };
  });

  // The person passed the password check, so the entry is written in their name.
  if (result.outcome === "approved" && result.bound) {
    await logActivity(user, {
      action: "device.bind",
      entityType: "device",
      entityId: result.device.id,
      summary: `${user.fullName} profilinə ilk girişlə cihaz bağlandı: ${deviceCode(deviceId)}`,
      details: { userId: user.id, deviceCode: deviceCode(deviceId) },
    });
  } else if (result.outcome === "pending" && result.created) {
    await logActivity(user, {
      action: "device.request",
      entityType: "device",
      entityId: result.device.id,
      summary: `${user.fullName} profilinə tanınmayan cihazdan giriş sorğusu: ${deviceCode(deviceId)}`,
      details: { userId: user.id, deviceCode: deviceCode(deviceId) },
    });
  }
  return result;
}

// ---------------------------------------------------------------- the waiting screen (no session)

export type BrowserDeviceStatus = {
  status: "none" | DeviceStatus;
  deviceCode: string | null;
  locationShared: boolean;
};

const NO_REQUEST: BrowserDeviceStatus = { status: "none", deviceCode: null, locationShared: false };

async function deviceOfBrowser(username: string, deviceId: string | null): Promise<UserDeviceRow | null> {
  if (!deviceId) return null;
  const [row] = await db
    .select({ device: userDevicesTable, user: usersTable })
    .from(userDevicesTable)
    .innerJoin(usersTable, eq(usersTable.id, userDevicesTable.userId))
    .where(and(eq(usersTable.username, username.trim().toLowerCase()), eq(userDevicesTable.deviceId, deviceId)));
  if (!row || !row.user.isActive || !gateApplies(row.user)) return null;
  return row.device;
}

/**
 * Where the request of this browser stands. A row exists only after somebody
 * passed the password check for the profile in this very browser, so the
 * answer tells an outsider nothing — not even whether the profile exists.
 */
export async function browserDeviceStatus(req: Request, username: string): Promise<BrowserDeviceStatus> {
  const deviceId = readDeviceId(req);
  const device = await deviceOfBrowser(username, deviceId);
  if (!device || !deviceId) return NO_REQUEST;
  return { status: device.status, deviceCode: deviceCode(deviceId), locationShared: device.locationSharedAt !== null };
}

/** Attaches the coordinates the person agreed to share to the waiting request; false when there is none. */
export async function shareLocation(
  req: Request,
  username: string,
  position: { latitude: number; longitude: number; accuracy: number | null },
): Promise<boolean> {
  const device = await deviceOfBrowser(username, readDeviceId(req));
  if (!device || device.status !== "pending") return false;
  const updated = await db
    .update(userDevicesTable)
    .set({
      latitude: position.latitude,
      longitude: position.longitude,
      accuracyM: position.accuracy,
      locationSharedAt: new Date(),
    })
    .where(and(eq(userDevicesTable.id, device.id), eq(userDevicesTable.status, "pending")))
    .returning({ id: userDevicesTable.id });
  return updated.length > 0;
}

// ---------------------------------------------------------------- the blue mark

/** Ids of the profiles that have at least one approved browser. */
export async function profilesWithApprovedDevice(userIds?: number[]): Promise<Set<number>> {
  if (userIds && userIds.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ userId: userDevicesTable.userId })
    .from(userDevicesTable)
    .where(
      and(eq(userDevicesTable.status, "approved"), userIds ? inArray(userDevicesTable.userId, userIds) : undefined),
    );
  return new Set(rows.map((r) => r.userId));
}

/** The blue mark: the switch is on and at least one browser is approved. */
export async function isDeviceVerified(user: Pick<User, "id" | "deviceApproval" | "role">): Promise<boolean> {
  if (!gateApplies(user)) return false;
  return (await profilesWithApprovedDevice([user.id])).has(user.id);
}

// ---------------------------------------------------------------- the review screen

type DeviceWithUser = { device: UserDeviceRow; user: User };

function serializeDevice({ device, user }: DeviceWithUser) {
  return {
    id: device.id,
    status: device.status,
    user: {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      photoVersion: user.photoUpdatedAt ? String(user.photoUpdatedAt.getTime()) : null,
      isActive: user.isActive,
    },
    deviceCode: deviceCode(device.deviceId),
    ip: device.ip,
    countryCode: device.geoCountry,
    country: countryName(device.geoCountry),
    city: cityLabel(device.geoCity, device.geoCountry),
    deviceKind: device.deviceKind,
    deviceModel: device.deviceModel,
    osName: device.osName,
    osVersion: device.osVersion,
    browserName: device.browserName,
    browserVersion: device.browserVersion,
    latitude: device.latitude,
    longitude: device.longitude,
    accuracyM: device.accuracyM,
    locationSharedAt: device.locationSharedAt,
    requestedAt: device.requestedAt,
    lastAttemptAt: device.lastAttemptAt,
    attemptCount: device.attemptCount,
    lastSeenAt: device.lastSeenAt,
    approvedVia: device.approvedVia,
    decidedAt: device.decidedAt,
    decidedByName: device.decidedByName,
  };
}
export type DeviceEntry = ReturnType<typeof serializeDevice>;

/** At most this many rows get their place looked up again while a list is read. */
const PLACE_RETRY_LIMIT = 25;

/**
 * Rows written while the city database was not on the server yet get their
 * place filled in the next time somebody opens the list.
 */
async function fillMissingPlaces(rows: DeviceWithUser[]): Promise<void> {
  const missing = rows
    .filter(({ device }) => device.ip && device.geoCountry === null && device.geoCity === null && classifyIp(device.ip) === "public")
    .slice(0, PLACE_RETRY_LIMIT);
  for (const { device } of missing) {
    const place = await lookupPlace(device.ip);
    if (!place) continue;
    device.geoCountry = place.countryCode;
    device.geoCity = place.city;
    await db
      .update(userDevicesTable)
      .set({ geoCountry: place.countryCode, geoCity: place.city })
      .where(eq(userDevicesTable.id, device.id));
  }
}

export async function listDevices(status: DeviceStatus): Promise<DeviceEntry[]> {
  const rows = await db
    .select({ device: userDevicesTable, user: usersTable })
    .from(userDevicesTable)
    .innerJoin(usersTable, eq(usersTable.id, userDevicesTable.userId))
    // A Super Admin account is never bound; should a row ever be left behind, it is not shown.
    .where(and(eq(userDevicesTable.status, status), ne(usersTable.role, "super_admin")))
    .orderBy(
      ...(status === "pending"
        ? [asc(userDevicesTable.requestedAt), asc(userDevicesTable.id)]
        : [asc(usersTable.fullName), asc(usersTable.id), desc(userDevicesTable.decidedAt), desc(userDevicesTable.id)]),
    );
  await fillMissingPlaces(rows);
  return rows.map(serializeDevice);
}

export function pendingDevicesQuery() {
  return db
    .select({ n: count() })
    .from(userDevicesTable)
    .innerJoin(usersTable, eq(usersTable.id, userDevicesTable.userId))
    .where(and(eq(userDevicesTable.status, "pending"), ne(usersTable.role, "super_admin")));
}

export async function countPendingDevices(): Promise<number> {
  const [row] = await pendingDevicesQuery();
  return row?.n ?? 0;
}

const DEVICE_NOT_FOUND = "Cihaz tapılmadı";

/** A decision of a Super Admin leaves no trace — neither in the journal nor on the entry. */
function decidedBy(actor: User): { decidedById: number | null; decidedByName: string | null } {
  return actor.role === "super_admin" ? { decidedById: null, decidedByName: null } : { decidedById: actor.id, decidedByName: actor.fullName };
}

async function decide(id: number, actor: User, decision: "approve" | "reject"): Promise<DeviceEntry> {
  const now = new Date();
  const decided = await db.transaction(async (tx): Promise<DeviceWithUser> => {
    const [device] = await tx.select().from(userDevicesTable).where(eq(userDevicesTable.id, id)).for("update");
    if (!device) throw new HttpError(404, DEVICE_NOT_FOUND);
    const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, device.userId));
    if (!user || user.role === "super_admin") throw new HttpError(404, DEVICE_NOT_FOUND);
    if (device.status !== "pending") throw new HttpError(409, "Bu sorğu artıq gözləmədə deyil");
    const [updated] = await tx
      .update(userDevicesTable)
      .set({
        status: decision === "approve" ? "approved" : "blocked",
        approvedVia: decision === "approve" ? "admin" : null,
        decidedAt: now,
        ...decidedBy(actor),
      })
      .where(eq(userDevicesTable.id, id))
      .returning();
    return { device: updated!, user };
  });
  const code = deviceCode(decided.device.deviceId);
  await logActivity(actor, {
    action: decision === "approve" ? "device.approve" : "device.reject",
    entityType: "device",
    entityId: id,
    summary:
      decision === "approve"
        ? `Cihaz təsdiqləndi: ${decided.user.fullName} — ${code}`
        : `Cihaz rədd edildi və bloklandı: ${decided.user.fullName} — ${code}`,
    details: { userId: decided.user.id, deviceCode: code },
  });
  return serializeDevice(decided);
}

/** «Təsdiq edirəm»: the browser joins the approved devices of the profile. Other sessions are not touched. */
export function approveDevice(id: number, actor: User): Promise<DeviceEntry> {
  return decide(id, actor, "approve");
}

/** «Rədd edirəm»: the browser is refused for this profile until the block is lifted. */
export function rejectDevice(id: number, actor: User): Promise<DeviceEntry> {
  return decide(id, actor, "reject");
}

/** «Bloku qaldır»: the entry is removed, so the next attempt from that browser comes as a new request. */
export async function unblockDevice(id: number, actor: User): Promise<void> {
  const removed = await db.transaction(async (tx): Promise<DeviceWithUser> => {
    const [device] = await tx.select().from(userDevicesTable).where(eq(userDevicesTable.id, id)).for("update");
    if (!device) throw new HttpError(404, DEVICE_NOT_FOUND);
    const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, device.userId));
    if (!user || user.role === "super_admin") throw new HttpError(404, DEVICE_NOT_FOUND);
    if (device.status !== "blocked") throw new HttpError(409, "Bu cihaz bloklanmayıb");
    await tx.delete(userDevicesTable).where(eq(userDevicesTable.id, id));
    return { device, user };
  });
  const code = deviceCode(removed.device.deviceId);
  await logActivity(actor, {
    action: "device.unblock",
    entityType: "device",
    entityId: id,
    summary: `Cihazın bloku qaldırıldı: ${removed.user.fullName} — ${code}`,
    details: { userId: removed.user.id, deviceCode: code },
  });
}

// ---------------------------------------------------------------- the switch on the account

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * What changing the account does to its sessions and device list, inside the
 * transaction that saves the account:
 * - the switch turned on → every open session ends and the list is cleared,
 *   so the next sign-in binds its browser;
 * - the switch turned off (or the account became a Super Admin) → the list is
 *   cleared, sessions go on;
 * - the account switched off → every session ends.
 */
export async function applyAccountDeviceChange(
  tx: Tx,
  userId: number,
  change: { switchedOn: boolean; switchedOff: boolean; deactivated: boolean },
): Promise<void> {
  if (change.switchedOn || change.deactivated) await tx.delete(sessionsTable).where(eq(sessionsTable.userId, userId));
  if (change.switchedOn || change.switchedOff) await tx.delete(userDevicesTable).where(eq(userDevicesTable.userId, userId));
}
