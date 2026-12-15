/**
 * Device approval (v2.6 §9) — who gets a session from which browser, checked
 * through the real HTTP routes against a dedicated test database
 * (`<db>_devices_test`).
 *
 * Fixture accounts (inserted directly):
 *
 *   key    | username   | role        | fullName
 *   -------+------------+-------------+----------------
 *   admin  | t_admin    | admin       | Sistem Admini
 *   op     | t_operator | op_1c       | Operator Bir     ← the profile that gets bound to devices
 *   boss   | t_manager  | manager     | Rəhbər Şəxs      ← signed in, but may not decide
 *   root   | t_root     | super_admin | Texniki Sahib
 *
 * Browsers. A `Browser` keeps its own cookies the way a browser profile does,
 * so each one is a separate device:
 *
 *   adminPc, bossPc, rootPc   one per fixture account, signed in before the tests
 *   A                         where the operator works before the switch is turned on
 *   B                         a phone: frozen `User-Agent`, the real model and system
 *                             only in the `Sec-CH-UA-*` headers; its requests arrive as
 *                             `X-Forwarded-For: 203.0.113.7, 94.20.0.1` — the first
 *                             address is what a client could type in itself, the second
 *                             is what the outer proxy saw (the socket peer is 127.0.0.1)
 *   C, D, E, F                further browsers
 *
 * The tests are one story and run in order; each continues where the previous
 * one stopped. Expected numbers are counted by hand in the comments.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { Role, User } from "@workspace/db";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "devices" });
process.env["LOG_LEVEL"] ??= "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");

const { db, pool, usersTable, sessionsTable, userDevicesTable, activityLogTable } = await import("@workspace/db");
const { eq, asc } = await import("drizzle-orm");
const { default: app } = await import("../app");
const { geoAvailable } = await import("../lib/geo");
const { ROLE_PERMISSIONS } = await import("../lib/permissions");

/** Facts about real addresses are stated only where the city database is on the machine. */
const GEO = await geoAvailable();

type Key = "admin" | "op" | "boss" | "root";
const FIXTURE: { key: Key; username: string; role: Role; fullName: string }[] = [
  { key: "admin", username: "t_admin", role: "admin", fullName: "Sistem Admini" },
  { key: "op", username: "t_operator", role: "op_1c", fullName: "Operator Bir" },
  { key: "boss", username: "t_manager", role: "manager", fullName: "Rəhbər Şəxs" },
  { key: "root", username: "t_root", role: "super_admin", fullName: "Texniki Sahib" },
];

/** One throw-away password for every fixture account, generated per run. */
const PASSWORD = randomBytes(12).toString("hex");

const users = {} as Record<Key, User>;
let server: Server;
let base = "";

type Reply = { status: number; json: any; setCookies: string[] };

class Browser {
  private cookies = new Map<string, string>();

  constructor(
    readonly name: string,
    private readonly headers: Record<string, string> = {},
  ) {}

  cookie(name: string): string | undefined {
    return this.cookies.get(name);
  }

  setCookie(name: string, value: string): void {
    this.cookies.set(name, value);
  }

  async call(method: string, path: string, body?: unknown): Promise<Reply> {
    const headers: Record<string, string> = { ...this.headers };
    if (this.cookies.size > 0) headers["cookie"] = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(`${base}/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookies = res.headers.getSetCookie();
    for (const line of setCookies) {
      const pair = line.split(";")[0]!;
      const at = pair.indexOf("=");
      const [name, value] = [pair.slice(0, at), pair.slice(at + 1)];
      if (value === "" || /expires=Thu, 01 Jan 1970/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await res.text();
    const json = (res.headers.get("content-type") ?? "").includes("application/json") ? JSON.parse(text) : null;
    return { status: res.status, json, setCookies };
  }

  login(key: Key, password: string = PASSWORD): Promise<Reply> {
    return this.call("POST", "/auth/login", { username: users[key].username, password });
  }

  me(): Promise<Reply> {
    return this.call("GET", "/auth/me");
  }
}

const adminPc = new Browser("adminPc");
const bossPc = new Browser("bossPc");
const rootPc = new Browser("rootPc");
const A = new Browser("A", {
  "X-SB-Start": "scale",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
});
const B = new Browser("B", {
  "user-agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
  "sec-ch-ua": '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
  "sec-ch-ua-mobile": "?1",
  "sec-ch-ua-platform": '"Android"',
  "sec-ch-ua-platform-version": '"14.0.0"',
  "sec-ch-ua-model": '"SM-A536B"',
  "sec-ch-ua-full-version-list": '"Chromium";v="124.0.6367.113", "Google Chrome";v="124.0.6367.113", "Not-A.Brand";v="99.0.0.0"',
  "x-forwarded-for": "203.0.113.7, 94.20.0.1",
});
const C = new Browser("C");
const D = new Browser("D");
const E = new Browser("E");
const F = new Browser("F");

const CODE = /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/;

async function devices(status?: "pending" | "approved" | "blocked", as: Browser = adminPc): Promise<any[]> {
  const res = await as.call("GET", status ? `/devices?status=${status}` : "/devices");
  assert.equal(res.status, 200, `devices ${status ?? "(default)"}`);
  return res.json;
}

async function pendingCount(): Promise<number> {
  const res = await adminPc.call("GET", "/devices/count");
  assert.equal(res.status, 200);
  return res.json.pending;
}

async function setSwitch(on: boolean, as: Browser = adminPc): Promise<Reply> {
  return as.call("PATCH", `/users/${users.op.id}`, { deviceApproval: on });
}

/** Journal entries of one action, oldest first. */
async function journal(action: string) {
  return db.select().from(activityLogTable).where(eq(activityLogTable.action, action)).orderBy(asc(activityLogTable.id));
}

const sessionsOf = (key: Key) => db.select().from(sessionsTable).where(eq(sessionsTable.userId, users[key].id));
const deviceRowsOf = (key: Key) => db.select().from(userDevicesTable).where(eq(userDevicesTable.userId, users[key].id));

/** Short codes of the operator's browsers, learnt as the story goes. */
const code = {} as Record<"A" | "B" | "C" | "D", string>;
/** Row ids of the requests, learnt as the story goes. */
const requestId = {} as Record<"B" | "C" | "D", number>;

before(async () => {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const rows = await db
    .insert(usersTable)
    .values(FIXTURE.map((u) => ({ username: u.username, fullName: u.fullName, role: u.role, passwordHash })))
    .returning();
  FIXTURE.forEach((u, i) => {
    users[u.key] = rows[i]!;
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const [browser, key] of [[adminPc, "admin"], [bossPc, "boss"], [rootPc, "root"]] as const) {
    const signedIn = await browser.login(key);
    assert.equal(signedIn.status, 200, `sign-in of ${key}`);
    assert.equal("sessionId" in signedIn.json, false);
  }
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

test("a successful login hands the operator's summary to the first matching request after POST invalidation", async () => {
  const { entrySummaries } = await import("./entry-summary");
  const { readSummary } = await import("../lib/shared-read");
  const original = process.env.SEABREEZE_ENTRY_READS;
  process.env.SEABREEZE_ENTRY_READS = "1";
  try {
    const signedIn = await A.login("op");
    assert.equal(signedIn.status, 200);
    assert.equal("sessionId" in signedIn.json, false);
    const [session] = await sessionsOf("op");
    const [task] = entrySummaries(users.op, "scale", new Date());
    const probe = { key: task!.key, run: async () => null };
    assert.ok(await readSummary(session!.id, probe));
    assert.equal(await readSummary(session!.id, probe), null);
    assert.equal((await A.call("GET", "/dashboard/summary")).status, 403);
  } finally {
    if (original === undefined) delete process.env.SEABREEZE_ENTRY_READS;
    else process.env.SEABREEZE_ENTRY_READS = original;
  }
});

test("entry preparation follows real role permissions, operator identity and the Baku day", async () => {
  const { entrySummaries } = await import("./entry-summary");
  const now = new Date("2026-12-12T22:00:00Z");
  const keys = (user: User, hint = "picker") => entrySummaries(user, hint, now).map(t => t.key);
  assert.deepEqual(keys(users.root).map(k => k[0]), ["hauling", "dashboard"]);
  assert.deepEqual(keys(users.root, "warehouse").map(k => k[0]), ["cargo"]);
  assert.deepEqual(keys(users.boss, "scale"), [["construction", "manager", "2026-12-13", "2026-12-13"]]);
  assert.deepEqual(keys(users.op)[0]?.slice(0, 3), ["shift", users.op.id, "op_1c"]);
  assert.deepEqual(keys(users.op, "hauling"), []);
  assert.deepEqual(keys(users.op, "warehouse"), []);
  assert.deepEqual(keys({ ...users.op, role: "project_manager" }), []);
  assert.deepEqual(keys(users.root, "/api/records"), []);
});

describe("device approval", () => {
  test("login commits one journal entry per ordinary account and none for Super Admin", async () => {
    const entries = await journal("auth.login");
    assert.deepEqual(entries.map(row => row.actorId), [users.admin.id, users.boss.id, users.op.id]);
    for (const row of entries) {
      assert.equal(row.entityId, row.actorId);
      assert.equal(row.entityType, "user");
      assert.equal(row.summary, `${row.actorName} sistemə daxil oldu`);
    }
    const [account] = await db.select().from(usersTable).where(eq(usersTable.id, users.admin.id));
    assert.ok(account?.lastLoginAt);
  });

  test("only Admin and Super Admin hold the two new rights", () => {
    for (const role of Object.keys(ROLE_PERMISSIONS) as Role[]) {
      const expected = role === "admin" || role === "super_admin";
      assert.equal(ROLE_PERMISSIONS[role].includes("devices.review"), expected, `devices.review / ${role}`);
      assert.equal(ROLE_PERMISSIONS[role].includes("notices.manage"), expected, `notices.manage / ${role}`);
    }
  });

  test("a profile that is not bound signs in from any browser, and the browser gets its identity", async () => {
    const me = await A.me();
    assert.equal(me.status, 200);
    assert.equal(me.json.user.username, "t_operator");
    assert.equal(me.json.user.deviceApproval, false);
    assert.equal(me.json.user.deviceVerified, false);
    assert.ok(A.cookie("sb_device"), "the browser was handed a device cookie at sign-in");
    const sessions = await sessionsOf("op");
    assert.equal(sessions.length, 1);
    assert.match(sessions[0]!.deviceId ?? "", /^[0-9a-f]{64}$/, "the session remembers the browser it was opened in");
    assert.equal((await deviceRowsOf("op")).length, 0, "no device list while the switch is off");
  });

  test("the device cookie is not readable by scripts and a wrong password does not hand one out", async () => {
    const fresh = new Browser("fresh");
    const wrong = await fresh.login("boss", "not-the-password");
    assert.equal(wrong.status, 401);
    assert.equal(wrong.setCookies.length, 0);
    const right = await fresh.login("boss");
    assert.equal(right.status, 200);
    const deviceCookie = right.setCookies.find((c) => c.startsWith("sb_device="));
    assert.ok(deviceCookie);
    assert.match(deviceCookie, /HttpOnly/i);
    assert.match(deviceCookie, /SameSite=Lax/i);
    // 400 days, in seconds
    assert.match(deviceCookie, /Max-Age=34560000\b/);
    await fresh.call("POST", "/auth/logout");
  });

  test("turning the switch on ends the open sessions of the profile", async () => {
    const res = await setSwitch(true);
    assert.equal(res.status, 200);
    assert.equal(res.json.deviceApproval, true);
    assert.equal(res.json.deviceVerified, false, "no approved browser yet — no blue mark");
    assert.equal((await A.me()).status, 401, "the session opened before the switch is over");
    assert.equal((await sessionsOf("op")).length, 0);
    assert.equal((await adminPc.me()).status, 200, "nobody else is signed out");
    const [entry] = (await journal("user.update")).slice(-1);
    assert.equal(entry!.summary, "İstifadəçi dəyişdirildi: Operator Bir — cihaz təsdiqi açıldı");
  });

  test("the first sign-in after that binds its browser, with no approval needed", async () => {
    const res = await A.login("op");
    assert.equal(res.status, 200);
    assert.equal(res.json.user.deviceApproval, true);
    assert.equal(res.json.user.deviceVerified, true);
    assert.equal((await A.me()).json.user.deviceVerified, true);

    const approved = await devices("approved");
    assert.equal(approved.length, 1);
    const [device] = approved;
    assert.equal(device.status, "approved");
    assert.equal(device.approvedVia, "first_login");
    assert.equal(device.decidedByName, null);
    assert.equal(device.attemptCount, 1);
    assert.notEqual(device.lastSeenAt, null);
    assert.deepEqual(device.user, {
      id: users.op.id,
      username: "t_operator",
      fullName: "Operator Bir",
      role: "op_1c",
      photoVersion: null,
      isActive: true,
    });
    assert.match(device.deviceCode, CODE);
    code.A = device.deviceCode;
    // A: Windows 10 and 11 cannot be told apart without the extra headers; the address is the test's own loopback.
    assert.equal(device.deviceKind, "desktop");
    assert.equal(device.deviceModel, null);
    assert.equal(device.osName, "Windows");
    assert.equal(device.osVersion, "10/11");
    assert.equal(device.browserName, "Chrome");
    assert.equal(device.browserVersion, "124");
    assert.equal(device.ip, "127.0.0.1");
    assert.equal(device.countryCode, null);
    assert.equal(device.city, null);
    assert.equal(JSON.stringify(device).includes(A.cookie("sb_device")!.slice(4, 40)), false, "the identity itself is never sent out");

    // The blue mark is on the profile only.
    const list = (await adminPc.call("GET", "/users")).json as any[];
    assert.deepEqual(
      list.map((u) => [u.username, u.deviceApproval, u.deviceVerified]).sort(),
      [
        ["t_admin", false, false],
        ["t_manager", false, false],
        ["t_operator", true, true],
      ],
    );
    assert.equal((await bossPc.call("GET", `/users/${users.op.id}/profile`)).json.deviceVerified, true);
    assert.equal((await bossPc.call("GET", `/users/${users.admin.id}/profile`)).json.deviceVerified, false);

    // The same browser signing out and in again is the same device.
    assert.equal((await A.call("POST", "/auth/logout")).status, 204);
    assert.equal((await A.login("op")).status, 200);
    assert.equal((await deviceRowsOf("op")).length, 1);
    assert.equal((await sessionsOf("op")).length, 1);

    const binds = await journal("device.bind");
    assert.equal(binds.length, 1);
    assert.equal(binds[0]!.summary, `Operator Bir profilinə ilk girişlə cihaz bağlandı: ${code.A}`);
    assert.equal(binds[0]!.actorId, users.op.id);
  });

  test("an unknown browser gets no session and leaves one request, however often it tries", async () => {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const res = await B.login("op");
      assert.equal(res.status, 403, `attempt ${attempt}`);
      assert.equal(res.json.code, "device_pending");
      assert.equal(res.json.error, "Bu cihaz təsdiq gözləyir");
      assert.match(res.json.deviceCode, CODE);
      code.B ??= res.json.deviceCode;
      assert.equal(res.json.deviceCode, code.B, "the same browser shows the same code");
      assert.equal(B.cookie("sb_session"), undefined);
    }
    assert.notEqual(code.B, code.A);
    assert.equal((await B.me()).status, 401);
    // A wrong password is answered like any wrong password and is not an attempt of the request.
    const wrong = await B.login("op", "not-the-password");
    assert.equal(wrong.status, 401);
    assert.equal(wrong.json.code, undefined);

    assert.equal(await pendingCount(), 1);
    const pending = await devices(); // «pending» is the default
    assert.equal(pending.length, 1);
    const [request] = pending;
    requestId.B = request.id;
    assert.equal(request.status, "pending");
    assert.equal(request.deviceCode, code.B);
    assert.equal(request.attemptCount, 3);
    assert.equal(request.user.username, "t_operator");
    assert.equal(request.approvedVia, null);
    assert.equal(request.decidedAt, null);
    assert.equal(request.lastSeenAt, null);
    assert.equal(request.latitude, null);
    assert.equal(request.longitude, null);
    // What the phone said about itself: the frozen line says «Android 10; K», the extra headers the truth.
    assert.equal(request.deviceKind, "mobile");
    assert.equal(request.deviceModel, "SM-A536B");
    assert.equal(request.osName, "Android");
    assert.equal(request.osVersion, "14");
    assert.equal(request.browserName, "Chrome");
    assert.equal(request.browserVersion, "124.0.6367.113");
    // The address the outer proxy saw, not the one a client could have typed in front of it.
    assert.equal(request.ip, "94.20.0.1");

    const requests = await journal("device.request");
    assert.equal(requests.length, 1, "three attempts, one journal entry");
    assert.equal(requests[0]!.summary, `Operator Bir profilinə tanınmayan cihazdan giriş sorğusu: ${code.B}`);
    assert.equal(requests[0]!.actorId, users.op.id);

    // The browser that is approved already goes on working meanwhile.
    assert.equal((await A.me()).status, 200);
  });

  test("the place of the address comes from the local database", { skip: !GEO }, async () => {
    const [request] = await devices("pending");
    assert.equal(request.countryCode, "AZ");
    assert.equal(request.country, "Azərbaycan");
    assert.equal(typeof request.city, "string");
    assert.notEqual(request.city, "");
  });

  test("the waiting screen learns only about its own browser", async () => {
    assert.deepEqual((await B.call("GET", "/auth/device-status?username=t_operator")).json, {
      status: "pending",
      deviceCode: code.B,
      locationShared: false,
    });
    // The login name is not case-sensitive, as at sign-in.
    assert.equal((await B.call("GET", "/auth/device-status?username=T_Operator")).json.status, "pending");
    // Another browser, a profile that is not bound, a name that does not exist: all look the same.
    const none = { status: "none", deviceCode: null, locationShared: false };
    assert.deepEqual((await E.call("GET", "/auth/device-status?username=t_operator")).json, none);
    assert.deepEqual((await B.call("GET", "/auth/device-status?username=t_admin")).json, none);
    assert.deepEqual((await B.call("GET", "/auth/device-status?username=no_such_user")).json, none);
    assert.equal((await B.call("GET", "/auth/device-status")).status, 400);
  });

  test("coordinates are stored only when the waiting person sends them", async () => {
    const position = { username: "t_operator", latitude: 40.4093, longitude: 49.8671, accuracy: 35 };
    assert.equal((await B.call("POST", "/auth/device-location", { ...position, latitude: 91 })).status, 400);
    assert.equal((await B.call("POST", "/auth/device-location", { ...position, longitude: -181 })).status, 400);
    assert.equal((await E.call("POST", "/auth/device-location", position)).status, 404, "a browser without a request");
    assert.equal((await A.call("POST", "/auth/device-location", position)).status, 404, "an approved browser has nothing waiting");
    assert.equal((await devices("pending"))[0].locationSharedAt, null);

    assert.equal((await B.call("POST", "/auth/device-location", position)).status, 204);
    const [request] = await devices("pending");
    assert.equal(request.latitude, 40.4093);
    assert.equal(request.longitude, 49.8671);
    assert.equal(request.accuracyM, 35);
    assert.notEqual(request.locationSharedAt, null);
    assert.equal((await B.call("GET", "/auth/device-status?username=t_operator")).json.locationShared, true);
    assert.equal((await devices("approved"))[0].latitude, null, "nothing was written to the other browser");
  });

  test("an approved browser signs in; three browsers of one profile work at the same time", async () => {
    const approved = await adminPc.call("POST", `/devices/${requestId.B}/approve`);
    assert.equal(approved.status, 200);
    assert.equal(approved.json.status, "approved");
    assert.equal(approved.json.approvedVia, "admin");
    assert.equal(approved.json.decidedByName, "Sistem Admini");
    assert.notEqual(approved.json.decidedAt, null);
    assert.equal((await adminPc.call("POST", `/devices/${requestId.B}/approve`)).status, 409, "a decision is made once");
    assert.equal((await adminPc.call("POST", `/devices/${requestId.B}/reject`)).status, 409);
    assert.equal((await A.me()).status, 200, "approving a new browser does not touch the session of another");

    assert.equal((await B.call("GET", "/auth/device-status?username=t_operator")).json.status, "approved");
    assert.equal((await B.login("op")).status, 200);

    // The third browser; this time a Super Admin decides — and leaves no trace.
    const waiting = await C.login("op");
    assert.equal(waiting.status, 403);
    code.C = waiting.json.deviceCode;
    requestId.C = (await devices("pending"))[0].id;
    const byRoot = await rootPc.call("POST", `/devices/${requestId.C}/approve`);
    assert.equal(byRoot.status, 200);
    assert.equal(byRoot.json.decidedByName, null);
    assert.equal((await C.login("op")).status, 200);

    for (const browser of [A, B, C]) {
      const me = await browser.me();
      assert.equal(me.status, 200, browser.name);
      assert.equal(me.json.user.id, users.op.id);
    }
    const sessions = await sessionsOf("op");
    assert.equal(sessions.length, 3, "one session per browser");
    assert.equal(new Set(sessions.map((s) => s.deviceId)).size, 3);
    assert.deepEqual(
      (await devices("approved")).map((d) => [d.deviceCode, d.approvedVia]).sort(),
      [
        [code.A, "first_login"],
        [code.B, "admin"],
        [code.C, "admin"],
      ].sort(),
    );

    const approvals = await journal("device.approve");
    assert.equal(approvals.length, 1, "Admin's decision is in the journal, the Super Admin's is not");
    assert.equal(approvals[0]!.summary, `Cihaz təsdiqləndi: Operator Bir — ${code.B}`);
    assert.equal(approvals[0]!.actorId, users.admin.id);
    assert.equal((await journal("device.request")).length, 2); // B, C
  });

  test("a fourth browser waits while the three go on working", async () => {
    const res = await D.login("op");
    assert.equal(res.status, 403);
    assert.equal(res.json.code, "device_pending");
    code.D = res.json.deviceCode;
    assert.equal(new Set([code.A, code.B, code.C, code.D]).size, 4);
    assert.equal(await pendingCount(), 1);
    requestId.D = (await devices("pending"))[0].id;
    for (const browser of [A, B, C]) assert.equal((await browser.me()).status, 200, browser.name);
    assert.equal((await D.me()).status, 401);
    assert.equal((await sessionsOf("op")).length, 3);
  });

  test("signing out of one browser leaves the others signed in", async () => {
    assert.equal((await B.call("POST", "/auth/logout")).status, 204);
    assert.equal((await B.me()).status, 401);
    assert.equal((await A.me()).status, 200);
    assert.equal((await C.me()).status, 200);
    assert.equal((await sessionsOf("op")).length, 2);
    // The browser stays approved: it signs in again without a new request.
    assert.equal((await B.login("op")).status, 200);
    assert.equal(await pendingCount(), 1); // still only D
    assert.equal((await devices("approved")).length, 3);
    assert.equal((await journal("device.request")).length, 3); // B, C, D
  });

  test("a session works only in the browser it was opened in", async () => {
    // Somebody carries the session cookie of A to another computer.
    const stolen = A.cookie("sb_session")!;
    const bare = new Browser("bare");
    bare.setCookie("sb_session", stolen);
    assert.equal((await bare.me()).status, 401, "no device cookie at all");
    // F is a real browser with its own identity (it got one by signing in to another account).
    assert.equal((await F.login("boss")).status, 200);
    F.setCookie("sb_session", stolen);
    assert.equal((await F.me()).status, 401, "another browser's identity");
    assert.equal((await F.call("GET", "/records")).status, 401);
    assert.equal((await A.me()).status, 200, "the session itself is intact in its own browser");
  });

  test("every request is checked against the profile's approved browsers, not only the sign-in", async () => {
    // The manager signed in while the profile was not bound. Should the profile become bound without
    // the sessions being ended (here: behind the server's back), that session stops being one.
    assert.equal((await bossPc.me()).status, 200);
    await db.update(usersTable).set({ deviceApproval: true }).where(eq(usersTable.id, users.boss.id));
    assert.equal((await bossPc.me()).status, 401, "the browser is not among the approved ones");
    assert.equal((await bossPc.call("GET", "/records")).status, 401);
    await db.update(usersTable).set({ deviceApproval: false }).where(eq(usersTable.id, users.boss.id));
    assert.equal((await bossPc.me()).status, 200);
  });

  test("only Admin and Super Admin see and decide the requests", async () => {
    for (const browser of [bossPc, A]) {
      assert.equal((await browser.call("GET", "/devices")).status, 403, browser.name);
      assert.equal((await browser.call("GET", "/devices/count")).status, 403, browser.name);
      for (const action of ["approve", "reject", "unblock"]) {
        assert.equal((await browser.call("POST", `/devices/${requestId.D}/${action}`)).status, 403, `${browser.name} ${action}`);
      }
    }
    for (const path of ["/devices", "/devices/count"]) assert.equal((await E.call("GET", path)).status, 401);
    assert.equal((await E.call("POST", `/devices/${requestId.D}/approve`)).status, 401);
    assert.equal((await rootPc.call("GET", "/devices/count")).json.pending, 1);
    assert.equal((await devices("pending"))[0].status, "pending", "nothing was decided");
    assert.equal((await adminPc.call("POST", "/devices/999999/approve")).status, 404);
    assert.equal((await adminPc.call("POST", "/devices/abc/approve")).status, 400);
    assert.equal((await adminPc.call("GET", "/devices?status=other")).status, 400);
  });

  test("a rejected browser is refused until the block is lifted, then asks anew", async () => {
    const rejected = await adminPc.call("POST", `/devices/${requestId.D}/reject`);
    assert.equal(rejected.status, 200);
    assert.equal(rejected.json.status, "blocked");
    assert.equal(rejected.json.approvedVia, null);
    assert.equal(rejected.json.decidedByName, "Sistem Admini");

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const res = await D.login("op");
      assert.equal(res.status, 403);
      assert.equal(res.json.code, "device_blocked");
      assert.equal(res.json.error, "Bu cihazdan giriş bloklanıb");
      assert.equal(res.json.deviceCode, code.D);
    }
    assert.equal((await D.call("GET", "/auth/device-status?username=t_operator")).json.status, "blocked");
    assert.equal(await pendingCount(), 0, "refused attempts are not requests");
    const blocked = await devices("blocked");
    assert.equal(blocked.length, 1);
    assert.equal(blocked[0].deviceCode, code.D);
    assert.equal(blocked[0].attemptCount, 3); // the request itself + two refused attempts
    assert.equal((await adminPc.call("POST", `/devices/${requestId.D}/approve`)).status, 409, "a blocked browser is not approved by mistake");
    assert.equal((await adminPc.call("POST", `/devices/${requestId.B}/unblock`)).status, 409, "an approved browser is not «unblocked»");
    for (const browser of [A, B, C]) assert.equal((await browser.me()).status, 200, browser.name);

    assert.equal((await adminPc.call("POST", `/devices/${requestId.D}/unblock`)).status, 204);
    assert.equal((await devices("blocked")).length, 0);
    assert.equal((await D.call("GET", "/auth/device-status?username=t_operator")).json.status, "none");
    assert.equal((await adminPc.call("POST", `/devices/${requestId.D}/unblock`)).status, 404);

    const again = await D.login("op");
    assert.equal(again.status, 403);
    assert.equal(again.json.code, "device_pending");
    const [request] = await devices("pending");
    assert.equal(request.deviceCode, code.D);
    assert.equal(request.attemptCount, 1, "a new request, counted from one");
    assert.notEqual(request.id, requestId.D);
    requestId.D = request.id;

    assert.equal((await journal("device.reject")).map((e) => e.summary).join("|"), `Cihaz rədd edildi və bloklandı: Operator Bir — ${code.D}`);
    assert.equal((await journal("device.unblock")).map((e) => e.summary).join("|"), `Cihazın bloku qaldırıldı: Operator Bir — ${code.D}`);
    assert.equal((await journal("device.request")).length, 4); // B, C, D, D again
  });

  test("turning the switch off clears the list and leaves the sessions", async () => {
    const res = await setSwitch(false);
    assert.equal(res.status, 200);
    assert.equal(res.json.deviceApproval, false);
    assert.equal(res.json.deviceVerified, false);
    assert.equal((await deviceRowsOf("op")).length, 0);
    assert.equal(await pendingCount(), 0);
    for (const browser of [A, B, C]) assert.equal((await browser.me()).status, 200, browser.name);
    assert.equal((await A.me()).json.user.deviceVerified, false);
    assert.equal((await D.call("GET", "/auth/device-status?username=t_operator")).json.status, "none");
    assert.equal((await D.login("op")).status, 200, "any browser signs in again");
    assert.equal((await sessionsOf("op")).length, 4);
    const [entry] = (await journal("user.update")).slice(-1);
    assert.equal(entry!.summary, "İstifadəçi dəyişdirildi: Operator Bir — cihaz təsdiqi bağlandı");
    // Saving the same value again changes nothing.
    assert.equal((await setSwitch(false)).status, 200);
    assert.equal((await sessionsOf("op")).length, 4);
  });

  test("turning it on again starts from an empty list: the next sign-in binds, the one after waits", async () => {
    assert.equal((await setSwitch(true)).status, 200);
    assert.equal((await sessionsOf("op")).length, 0);
    for (const browser of [A, B, C, D]) assert.equal((await browser.me()).status, 401, browser.name);
    assert.equal((await C.login("op")).status, 200, "C happens to be first this time");
    const waiting = await A.login("op");
    assert.equal(waiting.status, 403, "A was bound before, but that list is gone");
    assert.equal(waiting.json.deviceCode, code.A, "the code of a browser does not change");
    assert.deepEqual(
      (await deviceRowsOf("op")).map((d) => d.status).sort(),
      ["approved", "pending"],
    );
    assert.equal((await journal("device.bind")).length, 2); // A at first, C now
    assert.equal((await journal("device.request")).length, 5); // B, C, D, D again, A now
  });

  test("switching an account off ends its sessions, and switching it back on does not revive them", async () => {
    assert.equal((await C.me()).status, 200);
    const off = await adminPc.call("PATCH", `/users/${users.op.id}`, { isActive: false });
    assert.equal(off.status, 200);
    assert.equal((await sessionsOf("op")).length, 0);
    assert.equal((await C.me()).status, 401);
    assert.equal((await C.login("op")).status, 401, "a switched-off account does not sign in");
    assert.equal((await adminPc.call("PATCH", `/users/${users.op.id}`, { isActive: true })).status, 200);
    assert.equal((await C.me()).status, 401, "the old session is gone for good");
    assert.equal((await C.login("op")).status, 200, "the browser itself is still approved");
    // Nobody can switch themselves off, so nobody loses their own sessions this way.
    assert.equal((await adminPc.call("PATCH", `/users/${users.admin.id}`, { isActive: false })).status, 400);
  });

  test("a Super Admin account is never bound to devices", async () => {
    const refused = await rootPc.call("PATCH", `/users/${users.root.id}`, { deviceApproval: true });
    assert.equal(refused.status, 400);
    assert.equal(refused.json.field, "deviceApproval");
    const created = await rootPc.call("POST", "/users", {
      username: "t_second_root",
      password: PASSWORD,
      firstName: "İkinci",
      lastName: "Sahib",
      role: "super_admin",
      deviceApproval: true,
    });
    assert.equal(created.status, 400);
    assert.equal(created.json.field, "deviceApproval");

    // Even if the column were set behind the server's back, the account signs in from anywhere.
    await db.update(usersTable).set({ deviceApproval: true }).where(eq(usersTable.id, users.root.id));
    const me = await rootPc.me();
    assert.equal(me.status, 200);
    assert.equal(me.json.user.deviceApproval, false);
    const elsewhere = new Browser("elsewhere");
    assert.equal((await elsewhere.login("root")).status, 200);
    assert.equal((await deviceRowsOf("root")).length, 0);
    await db.update(usersTable).set({ deviceApproval: false }).where(eq(usersTable.id, users.root.id));

    // Taking the Super Admin role takes the switch off and clears the list.
    const promoted = await rootPc.call("PATCH", `/users/${users.op.id}`, { role: "super_admin" });
    assert.equal(promoted.status, 200);
    assert.equal(promoted.json.deviceApproval, false);
    assert.equal((await deviceRowsOf("op")).length, 0);
    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, users.op.id));
    assert.equal(row!.deviceApproval, false);
    assert.equal((await rootPc.call("PATCH", `/users/${users.op.id}`, { role: "super_admin", deviceApproval: true })).status, 400);
    assert.equal((await rootPc.call("PATCH", `/users/${users.op.id}`, { role: "op_1c" })).status, 200);
  });

  test("a new account can be bound from the start: its first sign-in binds the browser", async () => {
    const created = await adminPc.call("POST", "/users", {
      username: "t_new",
      password: PASSWORD,
      firstName: "Yeni",
      lastName: "İşçi",
      role: "op_excel",
      deviceApproval: true,
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.deviceApproval, true);
    assert.equal(created.json.deviceVerified, false);
    const first = new Browser("first");
    const second = new Browser("second");
    const signIn = (b: Browser) => b.call("POST", "/auth/login", { username: "t_new", password: PASSWORD });
    const bound = await signIn(first);
    assert.equal(bound.status, 200);
    assert.equal(bound.json.user.deviceVerified, true);
    assert.equal((await signIn(second)).status, 403);
    const [entry] = (await journal("user.create")).slice(-1);
    assert.equal(entry!.summary, "İstifadəçi yaradıldı: Yeni İşçi (Qeydiyyat Operatoru) — cihaz təsdiqi açıqdır");
  });

  test("two browsers signing in at the same moment are not both taken for the first one", async () => {
    const created = await adminPc.call("POST", "/users", {
      username: "t_race",
      password: PASSWORD,
      firstName: "Eyni",
      lastName: "An",
      role: "op_excel",
      deviceApproval: true,
    });
    assert.equal(created.status, 201);
    const browsers = [new Browser("r1"), new Browser("r2"), new Browser("r3"), new Browser("r4")];
    const replies = await Promise.all(browsers.map((b) => b.call("POST", "/auth/login", { username: "t_race", password: PASSWORD })));
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 403, 403, 403]);
    const rows = await db.select().from(userDevicesTable).where(eq(userDevicesTable.userId, created.json.id));
    assert.deepEqual(rows.map((r) => r.status).sort(), ["approved", "pending", "pending", "pending"]);
  });
});

test("known browsers reuse the password lookup and commit, with a live decision on every attempt", async () => {
  const username = "t_returning";
  const [profile] = await db.insert(usersTable).values({
    username, fullName: "Təkrar giriş", role: "op_excel",
    passwordHash: await bcrypt.hash(PASSWORD, 4), deviceApproval: true,
  }).returning();
  assert.ok(profile);
  const main = new Browser("returning", { "x-language": "az" });
  const waiting = new Browser("pending", { "x-language": "ru" });
  const login = (browser: Browser) => browser.call("POST", "/auth/login", { username, password: PASSWORD });
  const sessions = () => db.select().from(sessionsTable).where(eq(sessionsTable.userId, profile.id));
  const stored = () => db.select().from(userDevicesTable)
    .where(eq(userDevicesTable.userId, profile.id)).orderBy(asc(userDevicesTable.id));
  const logins = async () => (await journal("auth.login")).filter(row => row.actorId === profile.id);
  assert.equal((await login(main)).status, 200);
  assert.equal((await login(waiting)).json.code, "device_pending");
  // A browser can retain the signed cookie after its server session is removed.
  await db.delete(sessionsTable).where(eq(sessionsTable.userId, profile.id));
  assert.equal((await main.me()).status, 401);
  let trips = 0;
  const acquire = () => { trips++; };
  pool.on("acquire", acquire);
  try {
    const response = await login(main);
    assert.equal(response.status, 200);
    assert.equal(response.json.user.deviceVerified, true);
    assert.equal(trips, 2);
    trips = 0;
    const denied = await login(waiting);
    assert.equal(denied.status, 403);
    assert.equal(denied.json.code, "device_pending");
    assert.equal(trips, 2);
    trips = 0;
    const status = await main.call("GET", "/auth/device-status?username=" + username);
    assert.equal(status.json.status, "approved");
    assert.equal(trips, 1);
  } finally {
    pool.off("acquire", acquire);
  }

  const [approved, pending] = await stored();
  assert.ok(approved && pending);
  assert.equal(approved.attemptCount, 1);
  assert.ok(approved.lastSeenAt);
  assert.equal(pending.attemptCount, 2);
  assert.equal(pending.lastSeenAt, null);
  const replies = await Promise.all(Array.from({ length: 3 }, () => login(waiting)));
  assert.ok(replies.every(r => r.status === 403 && r.json.code === "device_pending"));
  assert.equal((await stored())[1]?.attemptCount, 5);
  assert.equal(waiting.cookie("sb_session"), undefined);
  assert.equal((await sessions()).length, 1);
  assert.equal((await logins()).length, 2);

  // Device removal or rejection between visits must take effect even when
  // both signed cookies are still present in the browser.
  await db.update(userDevicesTable).set({ status: "blocked" }).where(eq(userDevicesTable.id, approved.id));
  const rejected = await login(main);
  assert.equal(rejected.status, 403);
  assert.equal(rejected.json.code, "device_blocked");
  assert.ok(!rejected.setCookies.some(line => line.startsWith("sb_session=")));
  assert.equal((await main.me()).status, 401);
  assert.equal((await stored())[0]?.lastSeenAt?.valueOf(), approved.lastSeenAt.valueOf());
  assert.equal((await sessions()).length, 1);
  assert.equal((await logins()).length, 2);
});

test("a failed session insert rolls back the approved-device refresh and journal", async () => {
  const username = "t_atomic_login";
  const [profile] = await db.insert(usersTable).values({
    username, fullName: "Giriş sınağı", role: "op_excel",
    passwordHash: await bcrypt.hash(PASSWORD, 4), deviceApproval: true,
  }).returning();
  assert.ok(profile);
  const browser = new Browser("atomic", { "x-language": "az" });
  const login = () => browser.call("POST", "/auth/login", { username, password: PASSWORD });
  assert.equal((await login()).status, 200);
  assert.equal((await browser.call("POST", "/auth/logout")).status, 204);
  const snapshot = async () => ({
    account: await db.select().from(usersTable).where(eq(usersTable.id, profile.id)),
    device: await db.select().from(userDevicesTable).where(eq(userDevicesTable.userId, profile.id)),
    sessions: await db.select().from(sessionsTable).where(eq(sessionsTable.userId, profile.id)),
    journal: (await journal("auth.login")).filter(row => row.actorId === profile.id),
  });
  const before = await snapshot();
  assert.equal(before.sessions.length, 0);
  // This suite owns its disposable database. Force an insert failure on
  // the second login and remove the test constraint even on assertion errors.
  await pool.query("alter table sessions add constraint test_reject_insert check (false) not valid");
  try {
    const failed = await login();
    assert.equal(failed.status, 500);
    assert.equal(browser.cookie("sb_session"), undefined);
    assert.deepEqual(await snapshot(), before);
  } finally {
    await pool.query("alter table sessions drop constraint test_reject_insert");
  }
  assert.equal((await login()).status, 200);
});
