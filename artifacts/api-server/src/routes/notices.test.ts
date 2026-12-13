/**
 * Notices of improvement works (v2.6 §10) — the stage of a notice at every
 * boundary, who may manage them and what an outsider may read. Runs against a
 * dedicated test database (`<db>_notices_test`).
 *
 * Fixture accounts (inserted directly):
 *
 *   key    | username   | role        | fullName
 *   -------+------------+-------------+----------------
 *   admin  | t_admin    | admin       | Sistem Admini
 *   op     | t_operator | op_1c       | Operator Bir
 *   boss   | t_manager  | manager     | Rəhbər Şəxs
 *   root   | t_root     | super_admin | Texniki Sahib
 *
 * The clock. Baku is UTC+04:00 the whole year, so a Baku wall time is the UTC
 * time four hours earlier. The times of the «given clock» story:
 *
 *   name     | Baku wall time     | instant (UTC)
 *   ---------+--------------------+----------------------
 *   T0800    | 20.11.2026 08:00   | 2026-11-20T04:00:00Z
 *   PUBLISH  | 20.11.2026 09:00   | 2026-11-20T05:00:00Z
 *   T0930    | 20.11.2026 09:30   | 2026-11-20T05:30:00Z
 *   START    | 21.11.2026 00:30   | 2026-11-20T20:30:00Z   ← next day in Baku, same day in UTC
 *   T0115    | 21.11.2026 01:15   | 2026-11-20T21:15:00Z
 *   END      | 21.11.2026 02:30   | 2026-11-20T22:30:00Z
 *
 * A boundary instant belongs to the stage that starts at it; one millisecond
 * earlier is still the previous stage.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { Role, User } from "@workspace/db";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "notices" });
process.env["LOG_LEVEL"] ??= "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");

const { db, pool, usersTable, maintenanceNoticesTable, activityLogTable } = await import("@workspace/db");
const { asc, like } = await import("drizzle-orm");
const { default: app } = await import("../app");
const notices = await import("../lib/notices");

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
const cookie = {} as Record<Key, string>;
let server: Server;
let base = "";

type Reply = { status: number; headers: Headers; json: any };

async function call(method: string, path: string, options: { as?: Key; body?: unknown } = {}): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (options.as) headers["cookie"] = cookie[options.as];
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await res.text();
  const json = (res.headers.get("content-type") ?? "").includes("application/json") ? JSON.parse(text) : null;
  return { status: res.status, headers: res.headers, json };
}

const at = (iso: string) => new Date(iso);
const justBefore = (d: Date) => new Date(d.getTime() - 1);

const T0800 = at("2026-11-20T04:00:00Z");
const PUBLISH = at("2026-11-20T05:00:00Z");
const T0930 = at("2026-11-20T05:30:00Z");
const START = at("2026-11-20T20:30:00Z");
const T0115 = at("2026-11-20T21:15:00Z");
const END = at("2026-11-20T22:30:00Z");

async function journal() {
  const rows = await db.select().from(activityLogTable).where(like(activityLogTable.action, "notice.%")).orderBy(asc(activityLogTable.id));
  return rows.map((r) => [r.action, r.actorName, r.summary]);
}

/** Expects a refusal with this HTTP status; returns the error for further checks. */
async function refused(run: () => Promise<unknown>, status: number): Promise<any> {
  let caught: any = null;
  try {
    await run();
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, `expected a refusal with ${status}`);
  assert.equal(caught.status, status, caught.message);
  return caught;
}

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
  for (const u of FIXTURE) {
    const res = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: u.username, password: PASSWORD }),
    });
    assert.equal(res.status, 200, `sign-in of ${u.key}`);
    // Both cookies: the session and the identity of the browser it was opened in.
    cookie[u.key] = res.headers.getSetCookie().map((c) => c.split(";")[0]!).join("; ");
  }
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

describe("the stage of a notice", () => {
  const plan = { publishAt: PUBLISH, startsAt: START, endsAt: END, cancelledAt: null, endedAt: null };

  test("every boundary belongs to the stage that starts at it", () => {
    const expected: [Date, string][] = [
      [T0800, "scheduled"],
      [justBefore(PUBLISH), "scheduled"],
      [PUBLISH, "announced"],
      [T0930, "announced"],
      [justBefore(START), "announced"],
      [START, "active"],
      [T0115, "active"],
      [justBefore(END), "active"],
      [END, "finished"],
      [at("2027-01-01T00:00:00Z"), "finished"],
    ];
    for (const [now, phase] of expected) assert.equal(notices.noticePhase(plan, now), phase, now.toISOString());
  });

  test("works ended by hand are over from that moment, not from the planned end", () => {
    const ended = { ...plan, endedAt: T0115 };
    assert.equal(notices.noticePhase(ended, justBefore(T0115)), "active");
    assert.equal(notices.noticePhase(ended, T0115), "finished");
    assert.equal(notices.noticePhase(ended, justBefore(END)), "finished");
  });

  test("a withdrawn notice stays withdrawn whatever the clock shows", () => {
    const cancelled = { ...plan, cancelledAt: T0930 };
    for (const now of [T0800, T0930, START, T0115, END]) assert.equal(notices.noticePhase(cancelled, now), "cancelled", now.toISOString());
  });

  test("published at once: there is no «not shown yet» stage", () => {
    const atOnce = { ...plan, publishAt: T0930 };
    assert.equal(notices.noticePhase(atOnce, T0930), "announced");
    // Published when the works are already under way: straight to «active».
    assert.equal(notices.noticePhase({ ...plan, publishAt: T0115 }, T0115), "active");
    assert.equal(notices.noticePhase({ ...plan, publishAt: T0115 }, START), "scheduled");
  });
});

describe("notices through the panel's routes (the real clock)", () => {
  const HOUR = 60 * 60 * 1000;
  let firstId = 0;
  let secondId = 0;

  test("public probes skip session reads and management requests still authenticate", async (t) => {
    const reads = t.mock.method(pool, "query");
    assert.equal((await call("GET", "/healthz", { as: "admin" })).status, 200);
    assert.equal(reads.mock.callCount(), 0);
    assert.equal((await call("GET", "/notices/current", { as: "admin" })).status, 200);
    assert.equal(reads.mock.callCount(), 1);
    assert.equal((await call("GET", "/notices", { as: "op" })).status, 403);
    assert.equal(reads.mock.callCount(), 2);
    assert.equal((await call("GET", "/notices")).status, 401);
  });

  test("with nothing announced an outsider is told only the time", async () => {
    const res = await call("GET", "/notices/current");
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.json).sort(), ["notice", "serverTime"]);
    assert.equal(res.json.notice, null);
    assert.ok(Math.abs(Date.parse(res.json.serverTime) - Date.now()) < 60_000, "the server clock");
    assert.equal(res.headers.get("cache-control"), "no-store");
  });

  test("only Admin and Super Admin manage notices", async () => {
    const body = { startsAt: new Date(Date.now() + HOUR).toISOString(), endsAt: new Date(Date.now() + 2 * HOUR).toISOString() };
    for (const path of ["/notices"]) {
      assert.equal((await call("GET", path)).status, 401);
      assert.equal((await call("POST", path, { body })).status, 401);
    }
    assert.equal((await call("POST", "/notices/1/cancel")).status, 401);
    assert.equal((await call("POST", "/notices/1/finish")).status, 401);
    for (const as of ["op", "boss"] as const) {
      assert.equal((await call("GET", "/notices", { as })).status, 403, as);
      assert.equal((await call("POST", "/notices", { as, body })).status, 403, as);
      assert.equal((await call("POST", "/notices/1/cancel", { as })).status, 403, as);
      assert.equal((await call("POST", "/notices/1/finish", { as })).status, 403, as);
    }
    assert.deepEqual((await call("GET", "/notices", { as: "admin" })).json, []);
    assert.deepEqual((await call("GET", "/notices", { as: "root" })).json, []);
    assert.equal((await db.select().from(maintenanceNoticesTable)).length, 0, "nothing was created by the refused requests");
  });

  test("times are accepted only as written-out instants", async () => {
    const start = new Date(Date.now() + HOUR).toISOString();
    const end = new Date(Date.now() + 2 * HOUR).toISOString();
    const bad: unknown[] = [
      {},
      { startsAt: start },
      { endsAt: end },
      { startsAt: null, endsAt: end }, // would otherwise be read as 1 January 1970
      { startsAt: 0, endsAt: end },
      { startsAt: "", endsAt: end },
      { startsAt: "sabah", endsAt: end },
      { startsAt: start.slice(0, 16), endsAt: end }, // no zone: whose midnight?
      { startsAt: "21.11.2026 00:30", endsAt: end },
      { startsAt: start, endsAt: end, publishAt: "indi" },
      { startsAt: start, endsAt: end, publishAt: 5 },
    ];
    for (const body of bad) {
      const res = await call("POST", "/notices", { as: "admin", body });
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    assert.equal((await db.select().from(maintenanceNoticesTable)).length, 0);
  });

  test("a notice published at once is read by everybody, signed in or not — times only", async () => {
    // Written the way the panel sends Baku wall time: 01.03.2031 22:00 – 02.03.2031 01:30.
    const created = await call("POST", "/notices", {
      as: "admin",
      body: { startsAt: "2031-03-01T22:00:00+04:00", endsAt: "2031-03-02T01:30:00+04:00" },
    });
    assert.equal(created.status, 201);
    firstId = created.json.id;
    assert.equal(created.json.phase, "announced");
    assert.equal(created.json.startsAt, "2031-03-01T18:00:00.000Z");
    assert.equal(created.json.endsAt, "2031-03-01T21:30:00.000Z");
    assert.equal(created.json.publishAt, created.json.createdAt, "«at once» is the moment it was created");
    assert.equal(created.json.createdByName, "Sistem Admini");
    assert.equal(created.json.cancelledAt, null);
    assert.equal(created.json.endedAt, null);

    for (const as of [undefined, "op", "boss"] as const) {
      const res = await call("GET", "/notices/current", { as });
      assert.equal(res.status, 200);
      assert.deepEqual(res.json.notice, {
        id: firstId,
        phase: "announced",
        startsAt: "2031-03-01T18:00:00.000Z",
        endsAt: "2031-03-01T21:30:00.000Z",
      });
    }
  });

  test("one open notice at a time", async () => {
    const res = await call("POST", "/notices", {
      as: "root",
      body: { startsAt: "2031-04-01T22:00:00+04:00", endsAt: "2031-04-02T01:30:00+04:00" },
    });
    assert.equal(res.status, 409);
    assert.equal((await call("GET", "/notices", { as: "admin" })).json.length, 1);
  });

  test("before the works begin a notice can be withdrawn, not «finished»", async () => {
    assert.equal((await call("POST", `/notices/${firstId}/finish`, { as: "admin" })).status, 409);
    assert.equal((await call("POST", "/notices/999999/cancel", { as: "admin" })).status, 404);
    assert.equal((await call("POST", "/notices/abc/cancel", { as: "admin" })).status, 400);
    const cancelled = await call("POST", `/notices/${firstId}/cancel`, { as: "admin" });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.json.phase, "cancelled");
    assert.equal(cancelled.json.cancelledByName, "Sistem Admini");
    assert.notEqual(cancelled.json.cancelledAt, null);
    assert.equal((await call("GET", "/notices/current")).json.notice, null);
    assert.equal((await call("POST", `/notices/${firstId}/cancel`, { as: "admin" })).status, 409, "withdrawn once");
    assert.equal((await call("POST", `/notices/${firstId}/finish`, { as: "admin" })).status, 409);
  });

  test("works already under way are shown as such, and are ended by hand", async () => {
    // The start may lie in the past: the works began before anybody wrote the notice.
    const started = new Date(Date.now() - HOUR);
    const ends = new Date(Date.now() + HOUR);
    const created = await call("POST", "/notices", {
      as: "root",
      body: { startsAt: started.toISOString(), endsAt: ends.toISOString(), publishAt: null },
    });
    assert.equal(created.status, 201);
    secondId = created.json.id;
    assert.equal(created.json.phase, "active");
    assert.equal(created.json.createdByName, null, "a Super Admin leaves no name");
    assert.deepEqual((await call("GET", "/notices/current")).json.notice, {
      id: secondId,
      phase: "active",
      startsAt: started.toISOString(),
      endsAt: ends.toISOString(),
    });

    assert.equal((await call("POST", `/notices/${secondId}/cancel`, { as: "admin" })).status, 409, "too late to withdraw");
    const finished = await call("POST", `/notices/${secondId}/finish`, { as: "admin" });
    assert.equal(finished.status, 200);
    assert.equal(finished.json.phase, "finished");
    assert.equal(finished.json.endedByName, "Sistem Admini");
    assert.notEqual(finished.json.endedAt, null);
    assert.equal((await call("GET", "/notices/current")).json.notice, null, "the strip is gone for everybody");
    assert.equal((await call("POST", `/notices/${secondId}/finish`, { as: "admin" })).status, 409);

    // Earlier notices are kept, newest first.
    const list = (await call("GET", "/notices", { as: "admin" })).json as any[];
    assert.deepEqual(
      list.map((n) => [n.id, n.phase]),
      [
        [secondId, "finished"],
        [firstId, "cancelled"],
      ],
    );
  });

  test("the journal has Admin's steps in Baku time and nothing of the Super Admin", async () => {
    const entries = await journal();
    assert.equal(entries.length, 3);
    assert.deepEqual(entries[0], ["notice.create", "Sistem Admini", "Təkmilləşdirmə bildirişi yaradıldı: 01.03.2031 22:00 – 02.03.2031 01:30"]);
    assert.deepEqual(entries[1], ["notice.cancel", "Sistem Admini", "Təkmilləşdirmə bildirişi ləğv edildi: 01.03.2031 22:00 – 02.03.2031 01:30"]);
    assert.equal(entries[2]![0], "notice.finish");
    assert.match(entries[2]![2], /^Təkmilləşdirmə işləri bitirildi: \d{2}\.\d{2}\.\d{4} \d{2}:\d{2} – \d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/);
  });
});

describe("a notice through its whole life (a given clock)", () => {
  let id = 0;

  before(async () => {
    await db.delete(maintenanceNoticesTable);
    await db.delete(activityLogTable).where(like(activityLogTable.action, "notice.%"));
  });

  test("what cannot be a notice", async () => {
    const admin = users.admin;
    // ends before it starts / at the same moment
    assert.equal((await refused(() => notices.createNotice({ startsAt: END, endsAt: START }, admin, T0800), 400)).extra.field, "endsAt");
    assert.equal((await refused(() => notices.createNotice({ startsAt: START, endsAt: START }, admin, T0800), 400)).extra.field, "endsAt");
    // already over
    assert.equal((await refused(() => notices.createNotice({ startsAt: START, endsAt: END }, admin, END), 400)).extra.field, "endsAt");
    // shown only once the works are over
    assert.equal(
      (await refused(() => notices.createNotice({ startsAt: START, endsAt: END, publishAt: END }, admin, T0800), 400)).extra.field,
      "publishAt",
    );
    assert.equal((await db.select().from(maintenanceNoticesTable)).length, 0);
  });

  test("planned for later: nobody sees it before the publishing time", async () => {
    const created = await notices.createNotice({ startsAt: START, endsAt: END, publishAt: PUBLISH }, users.admin, T0800);
    id = created.id;
    assert.equal(created.phase, "scheduled");
    assert.equal(created.publishAt.getTime(), PUBLISH.getTime());
    assert.equal(created.createdAt.getTime(), T0800.getTime());

    assert.equal((await notices.currentNotice(T0800)).notice, null);
    assert.equal((await notices.currentNotice(justBefore(PUBLISH))).notice, null);
    const announced = { id, phase: "announced", startsAt: START, endsAt: END };
    const active = { id, phase: "active", startsAt: START, endsAt: END };
    assert.deepEqual((await notices.currentNotice(PUBLISH)).notice, announced);
    assert.deepEqual((await notices.currentNotice(justBefore(START))).notice, announced);
    assert.deepEqual((await notices.currentNotice(START)).notice, active);
    assert.deepEqual((await notices.currentNotice(justBefore(END))).notice, active);
    assert.equal((await notices.currentNotice(END)).notice, null, "at the planned end the strip disappears by itself");
    assert.equal((await notices.currentNotice(T0115)).serverTime.getTime(), T0115.getTime());

    // The same row seen by the list at different moments — nothing was written in between.
    const phaseAt = async (now: Date) => (await notices.listNotices(now))[0]!.phase;
    assert.equal(await phaseAt(T0800), "scheduled");
    assert.equal(await phaseAt(T0930), "announced");
    assert.equal(await phaseAt(T0115), "active");
    assert.equal(await phaseAt(END), "finished");
    const [row] = await db.select().from(maintenanceNoticesTable);
    assert.equal(row!.endedAt, null);
    assert.equal(row!.cancelledAt, null);
  });

  test("while it is open — planned, announced or under way — a second one is refused", async () => {
    for (const now of [T0800, T0930, T0115, justBefore(END)]) {
      await refused(() => notices.createNotice({ startsAt: at("2026-12-01T10:00:00Z"), endsAt: at("2026-12-01T12:00:00Z") }, users.admin, now), 409);
    }
  });

  test("each step is allowed only in its own stage", async () => {
    await refused(() => notices.finishNotice(id, users.admin, T0800), 409); // not shown yet
    await refused(() => notices.finishNotice(id, users.admin, justBefore(START)), 409); // announced
    await refused(() => notices.cancelNotice(id, users.admin, START), 409); // the works began this instant
    await refused(() => notices.cancelNotice(id, users.admin, END), 409); // over
    await refused(() => notices.finishNotice(id, users.admin, END), 409); // over by itself
    await refused(() => notices.cancelNotice(987654, users.admin, T0800), 404);
    await refused(() => notices.finishNotice(987654, users.admin, T0115), 404);
    const [row] = await db.select().from(maintenanceNoticesTable);
    assert.equal(row!.endedAt, null);
    assert.equal(row!.cancelledAt, null);
  });

  test("«İşləri bitir» ends the works at that moment", async () => {
    const finished = await notices.finishNotice(id, users.admin, T0115);
    assert.equal(finished.phase, "finished");
    assert.equal(finished.endedAt!.getTime(), T0115.getTime());
    assert.equal(finished.endedByName, "Sistem Admini");
    assert.equal((await notices.currentNotice(T0115)).notice, null);
    await refused(() => notices.finishNotice(id, users.admin, T0115), 409);
  });

  test("after the end a new notice needs nothing to be closed first; a past publishing time means «now»", async () => {
    // The first one is over (ended by hand at 01:15). The next is written at 01:15 with a publishing time already past.
    const next = await notices.createNotice(
      { startsAt: at("2026-11-22T20:00:00Z"), endsAt: at("2026-11-22T22:00:00Z"), publishAt: T0800 },
      users.root,
      T0115,
    );
    assert.equal(next.publishAt.getTime(), T0115.getTime());
    assert.equal(next.phase, "announced");
    assert.equal(next.createdByName, null);
    const [row] = await db.select().from(maintenanceNoticesTable).orderBy(asc(maintenanceNoticesTable.id)).offset(1);
    assert.equal(row!.createdById, null);

    // It runs to its planned end untouched; from that instant another one may be written.
    const planEnd = at("2026-11-22T22:00:00Z");
    await refused(() => notices.createNotice({ startsAt: at("2026-11-25T10:00:00Z"), endsAt: at("2026-11-25T12:00:00Z") }, users.admin, justBefore(planEnd)), 409);
    const third = await notices.createNotice(
      { startsAt: at("2026-11-25T10:00:00Z"), endsAt: at("2026-11-25T12:00:00Z") },
      users.admin,
      planEnd,
    );
    assert.equal(third.phase, "announced");
    assert.equal(third.publishAt.getTime(), planEnd.getTime());

    const cancelled = await notices.cancelNotice(third.id, users.root, at("2026-11-24T00:00:00Z"));
    assert.equal(cancelled.phase, "cancelled");
    assert.equal(cancelled.cancelledByName, null);

    assert.deepEqual(
      (await notices.listNotices(at("2026-11-26T00:00:00Z"))).map((n) => [n.id, n.phase]),
      [
        [third.id, "cancelled"],
        [next.id, "finished"],
        [id, "finished"],
      ],
    );
  });

  test("two people saving at the same moment do not leave two open notices", async () => {
    await db.delete(maintenanceNoticesTable);
    const input = { startsAt: START, endsAt: END };
    const results = await Promise.allSettled([
      notices.createNotice(input, users.admin, T0930),
      notices.createNotice(input, users.root, T0930),
      notices.createNotice(input, users.admin, T0930),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    for (const r of results) if (r.status === "rejected") assert.equal(r.reason.status, 409);
    assert.equal((await db.select().from(maintenanceNoticesTable)).length, 1);
  });

  test("the journal states the period in Baku time", async () => {
    const entries = (await journal()).filter(([, actor]) => actor === "Sistem Admini");
    // START and END are 20 November in UTC and 21 November in Baku.
    assert.deepEqual(entries[0], [
      "notice.create",
      "Sistem Admini",
      "Təkmilləşdirmə bildirişi yaradıldı: 21.11.2026 00:30 – 21.11.2026 02:30 (yayım: 20.11.2026 09:00)",
    ]);
    assert.deepEqual(entries[1], ["notice.finish", "Sistem Admini", "Təkmilləşdirmə işləri bitirildi: 21.11.2026 00:30 – 21.11.2026 02:30"]);
    assert.deepEqual(entries[2], ["notice.create", "Sistem Admini", "Təkmilləşdirmə bildirişi yaradıldı: 25.11.2026 14:00 – 25.11.2026 16:00"]);
    assert.equal((await journal()).some(([, actor]) => actor !== "Sistem Admini"), false, "nothing in a Super Admin's name");
  });
});
