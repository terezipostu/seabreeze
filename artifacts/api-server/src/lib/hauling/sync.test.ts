/**
 * The reading of the unloading data itself (v2.6 §11): what is sent and what
 * is never sent, how pages are followed, what a failed, partial or empty
 * answer may and may not change, what is written down about a run, and when a
 * run starts at all. The figures built from the data are in `reports.test.ts`.
 *
 * Source data: `src/test/hauling-fixture.ts` (24 receipts, 5 shifts, the five
 * catalogs) behind the stub in `src/test/hauling-source.ts`. Every test starts
 * from empty tables (`fresh()`).
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { HaulingResource, Role } from "@workspace/db";
import { PERIOD, SHIFT, SOURCE_TEST_ADDRESS, SOURCE_TEST_KEY, createSourceFixture, syntheticShift, type Raw } from "../../test/hauling-fixture";
import { logSink, startSourceStub, type RecordedRequest, type SourceStub, type StubAnswer } from "../../test/hauling-source";
import type { Transport } from "./sync";
import { addDays, bakuDateString } from "../time";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "hauling_sync" });
process.env["LOG_LEVEL"] ??= "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");

const {
  db,
  pool,
  usersTable,
  activityLogTable,
  haulingIntegrationTable,
  haulingSyncRunsTable,
  haulingReceiptsTable,
  haulingShiftsTable,
  haulingPointsTable,
  haulingProjectsTable,
} = await import("@workspace/db");
const { asc, eq, sql } = await import("drizzle-orm");
const sync = await import("./sync");
const queries = await import("./queries");
const { getSettings } = await import("../settings");
const { default: app } = await import("../../app");

const RESOURCES: HaulingResource[] = ["points", "units", "transportTypes", "peredoks", "projects", "shifts", "receipts"];
const SEVEN = ["/api/v1/axle-types", "/api/v1/goods-types", "/api/v1/points", "/api/v1/projects", "/api/v1/receipts", "/api/v1/shifts", "/api/v1/units"];
const SHIFTS_PATH = "/api/v1/shifts";

let source: SourceStub;
const sink = logSink();
/** What the sync is given in place of the network and the server log. */
const deps = () => ({ transport: source.transport, log: sink.log });
const read = () => sync.runSync("interval", deps());

before(async () => {
  source = await startSourceStub(createSourceFixture(), SOURCE_TEST_KEY);
});

after(async () => {
  await source.close();
  await pool.end();
});

/** Empty tables, the untouched fixture, both parameters set, nothing recorded. */
async function fresh(): Promise<void> {
  await db.execute(sql`
    truncate hauling_receipts, hauling_shifts, hauling_points, hauling_units, hauling_transport_types,
             hauling_peredoks, hauling_projects, hauling_sync_runs, hauling_integration, activity_log restart identity`);
  await getSettings();
  await db.execute(sql`update settings set initial_reset_at = null where id = 1`);
  source.data = createSourceFixture();
  source.reset();
  sink.lines.length = 0;
  process.env["DASINMA_API_KEY"] = SOURCE_TEST_KEY;
  process.env["DASINMA_API_BASE_URL"] = SOURCE_TEST_ADDRESS;
  delete process.env["NODE_TLS_REJECT_UNAUTHORIZED"];
}

async function count(table: string): Promise<number> {
  const res = await db.execute(sql`select count(*)::int as n from ${sql.identifier(table)}`);
  return Number((res.rows[0] as { n: number }).n);
}
const integration = async () => (await db.select().from(haulingIntegrationTable))[0]!;
const receipt = async (extId: string) => (await db.select().from(haulingReceiptsTable).where(eq(haulingReceiptsTable.extId, extId)))[0]!;
const shiftRow = async (extId: string) => (await db.select().from(haulingShiftsTable).where(eq(haulingShiftsTable.extId, extId)))[0];
const src = (list: Raw[], id: number): Raw => list.find((r) => Number(r["id"]) === id)!;
const without = (list: Raw[], ...ids: number[]): Raw[] => list.filter((r) => !ids.includes(Number(r["id"])));
const shiftRequests = () => source.requests.filter((r) => r.path === SHIFTS_PATH);
/** Moves the last attempt into the past, as if that much time had gone by. */
const age = (seconds: number) => db.execute(sql`update hauling_integration set last_sync_at = now() - make_interval(secs => ${seconds})`);
const only = (path: string, answer: (req: RecordedRequest) => StubAnswer) => (req: RecordedRequest) => (req.path === path ? answer(req) : undefined);

/** Everything the server keeps or writes about the reading, as one text. */
async function everythingWritten(): Promise<string> {
  return JSON.stringify([
    sink.lines,
    await db.select().from(haulingSyncRunsTable),
    await db.select().from(haulingIntegrationTable),
    await db.select().from(activityLogTable),
  ]);
}
function assertNoSecrets(text: string): void {
  for (const secret of [SOURCE_TEST_KEY, SOURCE_TEST_ADDRESS, "dasinma.test"]) assert.ok(!text.includes(secret), `«${secret}» yazılıb`);
}

// ---------------------------------------------------------------- what is sent

describe("Mənbəyə nə göndərilir", () => {
  test("yalnız yeddi GET sorğusu; açar yalnız X-Api-Key başlığında", async () => {
    await fresh();
    const run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);
    assert.equal(source.requests.length, 7);
    assert.deepEqual(source.paths().sort(), SEVEN);
    for (const r of source.requests) {
      assert.equal(r.method, "GET");
      assert.equal(r.headers["x-api-key"], SOURCE_TEST_KEY);
      // The key travels in that one header and nowhere else.
      assert.deepEqual(Object.entries(r.headers).filter(([, v]) => v.includes(SOURCE_TEST_KEY)).map(([k]) => k), ["x-api-key"]);
      for (const name of ["authorization", "proxy-authorization", "cookie"]) assert.equal(name in r.headers, false, name);
      assert.ok(!JSON.stringify(r.query).includes(SOURCE_TEST_KEY));
      assert.equal(r.headers["content-length"] ?? "0", "0", "sorğunun gövdəsi olmur");
    }
    // Receipts and the five catalogs: no parameter at all. Shifts: only the four of the contract.
    for (const r of source.requests) assert.deepEqual(Object.keys(r.query).sort(), r.path === SHIFTS_PATH ? ["page", "pageSize", "to"] : [], r.path);
    assert.deepEqual(run.resources && Object.fromEntries(RESOURCES.map((r) => [r, run.resources[r]?.requests])), {
      points: 1, units: 1, transportTypes: 1, peredoks: 1, projects: 1, shifts: 1, receipts: 1,
    });
  });

  test("hələ heç nə olmayan mənbə: boş cavab uğurlu oxunuşdur", async () => {
    await fresh();
    source.data = { points: [], units: [], transportTypes: [], peredoks: [], projects: [], shifts: [], receipts: [] };
    const run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);
    assert.deepEqual(run.counts, { points: 0, units: 0, transportTypes: 0, peredoks: 0, projects: 0, shifts: 0, receipts: 0 });
    assert.equal(await sync.sourceState(), "ok");
  });
});

// ---------------------------------------------------------------- the address and the certificate

describe("Ünvan və sertifikat", () => {
  const refused: Array<[string, string, string | null]> = [
    ["http ünvanı", "http://dasinma.test/gate", "not_https"],
    ["ünvan deyil", "dasinma.test/gate", "bad_address"],
    ["başqa protokol", "ftp://dasinma.test/gate", "not_https"],
    ["ünvanın içində istifadəçi adı və parol", "https://user:parol@dasinma.test/gate", "bad_address"],
  ];
  for (const [name, address, code] of refused) {
    test(`${name}: heç bir sorğu göndərilmir, açar getmir`, async () => {
      await fresh();
      process.env["DASINMA_API_BASE_URL"] = address;
      let calls = 0;
      const counting: Transport = (url, headers, signal) => {
        calls++;
        return source.transport(url, headers, signal);
      };
      const run = await sync.runSync("interval", { transport: counting, log: sink.log });
      assert.equal(run?.status, "error");
      assert.equal(run.error, code);
      assert.equal(calls, 0);
      assert.equal(source.requests.length, 0);
      for (const r of RESOURCES) assert.deepEqual(run.resources[r], { ok: false, requests: 0, rows: 0, rejected: 0, missing: 0, error: code });
      assert.equal(await sync.sourceState(), "error");
      const written = await everythingWritten();
      assertNoSecrets(written);
      assert.ok(!written.includes("parol"));
    });
  }

  test("sertifikat yoxlaması söndürülmüş proses oxumur", async () => {
    await fresh();
    process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = "0";
    try {
      const run = await read();
      assert.equal(run?.status, "error");
      assert.equal(run.error, "tls_check_disabled");
      assert.equal(source.requests.length, 0);
    } finally {
      delete process.env["NODE_TLS_REJECT_UNAUTHORIZED"];
    }
  });

  describe("əsl bağlantı (HTTPS)", () => {
    let dir = "";
    let trusted: SourceStub;
    let otherName: SourceStub;
    const pems: string[] = [];
    /** A self-signed certificate valid for `subjectAltName` only. */
    function certificate(name: string, subjectAltName: string): { key: string; cert: string } {
      const key = join(dir, `${name}.key`);
      const cert = join(dir, `${name}.crt`);
      execFileSync("/usr/bin/openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", `/CN=${name}`, "-addext", `subjectAltName=${subjectAltName}`], { stdio: "ignore" });
      const pair = { key: readFileSync(key, "utf8"), cert: readFileSync(cert, "utf8") };
      pems.push(pair.cert);
      return pair;
    }
    /** The real transport: nothing injected but the log. */
    const readForReal = () => sync.runSync("interval", { log: sink.log });
    const allFailWith = (run: Awaited<ReturnType<typeof read>>, code: string) => {
      assert.equal(run?.status, "error");
      for (const r of RESOURCES) assert.equal(run.resources[r]?.error, code, r);
    };

    before(async () => {
      dir = mkdtempSync(join(tmpdir(), "sb-source-"));
      trusted = await startSourceStub(createSourceFixture(), SOURCE_TEST_KEY, certificate("yerli", "IP:127.0.0.1"));
      otherName = await startSourceStub(createSourceFixture(), SOURCE_TEST_KEY, certificate("basqa", "DNS:dasinma.test"));
    });
    after(async () => {
      await trusted.close();
      await otherName.close();
      rmSync(dir, { recursive: true, force: true });
    });

    test("tanınmayan sertifikat: bağlantı qurulmur, sorğu və açar getmir", async () => {
      await fresh();
      process.env["DASINMA_API_BASE_URL"] = `${trusted.localUrl}/gate`;
      const run = await readForReal();
      allFailWith(run, "certificate");
      assert.equal(trusted.requests.length, 0);
      assert.equal(await count("hauling_receipts"), 0);
    });

    test("etibarlı sertifikatla oxunur; yönləndirmənin arxasınca getmir; ad uyğun gəlmirsə oxumur", async () => {
      await fresh();
      // From here on this process trusts the two test certificates, the way a real one is trusted through its issuer.
      tls.setDefaultCACertificates([...tls.getCACertificates("default"), ...pems]);
      process.env["DASINMA_API_BASE_URL"] = `${trusted.localUrl}/gate`;
      const run = await readForReal();
      assert.equal(run?.status, "ok", run?.error ?? undefined);
      assert.deepEqual(trusted.paths().sort(), SEVEN);
      assert.ok(trusted.requests.every((r) => r.method === "GET" && r.authorized));
      assert.equal(await count("hauling_receipts"), 24);
      assertNoSecrets(await everythingWritten());
      assert.ok(!(await everythingWritten()).includes("127.0.0.1"), "ünvan heç yerə yazılmır");

      // The source answers with a redirect to another address: it is refused, the key is not carried there.
      trusted.reset();
      trusted.override = (req) => ({ status: 302, headers: { location: `${source.localUrl}/gate${req.path}` } });
      const redirected = await readForReal();
      allFailWith(redirected, "redirect 302");
      assert.equal(trusted.requests.length, 7);
      assert.equal(source.requests.length, 0);
      assert.equal(await count("hauling_receipts"), 24);

      // A trusted certificate issued for another name (the address is an IP the certificate does not list).
      process.env["DASINMA_API_BASE_URL"] = `${otherName.localUrl}/gate`;
      const mismatch = await readForReal();
      allFailWith(mismatch, "certificate");
      assert.equal(otherName.requests.length, 0);

      // Nobody answers at the address.
      const port = (await new Promise<number>((resolve) => {
        const probe = app.listen(0, "127.0.0.1", () => {
          const p = (probe.address() as AddressInfo).port;
          probe.close(() => resolve(p));
        });
      }));
      process.env["DASINMA_API_BASE_URL"] = `https://127.0.0.1:${port}/gate`;
      allFailWith(await readForReal(), "unreachable");
      assert.equal(await count("hauling_receipts"), 24, "uğursuz oxunuş saxlanmış çeklərə toxunmur");
    });
  });
});

// ---------------------------------------------------------------- shifts: pages

describe("Növbələr — səhifələr", () => {
  test("mənbə səhifəni kiçildirsə də bütün səhifələr oxunur", async () => {
    await fresh();
    source.shiftPageCap = 2;
    const run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);
    assert.deepEqual(source.pagesAsked(), ["1", "2", "3"]);
    assert.ok(shiftRequests().every((r) => r.query["pageSize"] === "100" && r.query["to"] === addDays(bakuDateString(new Date()), 1) && !("from" in r.query)));
    assert.equal(await count("hauling_shifts"), 5);
    assert.equal(run.resources.shifts?.requests, 3);
  });

  test("düz iki dolu səhifə (200 növbə)", async () => {
    await fresh();
    source.data.shifts = Array.from({ length: 200 }, (_, i) => syntheticShift(i + 1, "2026-03-09"));
    const run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);
    assert.deepEqual(source.pagesAsked(), ["1", "2"]);
    assert.equal(await count("hauling_shifts"), 200);
  });

  test("ikinci səhifə alınmırsa heç bir növbə saxlanmır və oxunuş tam sayılmır", async () => {
    await fresh();
    source.shiftPageCap = 2;
    source.override = only(SHIFTS_PATH, (req) => (req.query["page"] === "2" ? { status: 500, body: { error: "boom" } } : (undefined as never)));
    const run = await read();
    assert.equal(run?.status, "error");
    assert.equal(run.error, "shifts: http_error 500");
    assert.deepEqual(run.resources.shifts, { ok: false, requests: 2, rows: 0, rejected: 0, missing: 0, error: "http_error 500" });
    assert.equal(await count("hauling_shifts"), 0);
    // The other six were read on their own.
    assert.equal(run.resources.receipts?.ok, true);
    assert.equal(await count("hauling_receipts"), 24);
    const state = await integration();
    assert.equal(state.lastSuccessAt, null);
    assert.equal(state.consecutiveFailures, 1);
    assert.equal(state.resources.shifts?.lastSuccessAt, null);
    assert.equal(state.resources.shifts?.lastError, "http_error 500");
    assert.equal(state.resources.receipts?.lastSuccessAt, run.startedAt.toISOString());
    assert.equal(await sync.sourceState(), "error");

    // The next read still asks for every shift: the failed one did not count.
    source.override = null;
    source.requests.length = 0;
    const again = await read();
    assert.equal(again?.status, "ok", again?.error ?? undefined);
    assert.deepEqual(source.pagesAsked(), ["1", "2", "3"]);
    assert.equal("from" in shiftRequests()[0]!.query, false);
    assert.equal(await count("hauling_shifts"), 5);
    assert.equal((await integration()).consecutiveFailures, 0);
  });

  test("«total»-dan az növbə gəlibsə oxunuş natamamdır", async () => {
    await fresh();
    // A short page although more are promised.
    source.override = only(SHIFTS_PATH, () => ({ status: 200, body: { total: 5, page: 1, pageSize: 100, rows: source.data.shifts.slice(0, 3) } }));
    let run = await read();
    assert.equal(run?.resources.shifts?.error, "incomplete_pages 3/5");
    assert.equal(await count("hauling_shifts"), 0);

    // A source that ignores «page» and keeps sending the same rows.
    source.requests.length = 0;
    source.override = only(SHIFTS_PATH, () => ({ status: 200, body: { total: 9, page: 1, pageSize: 5, rows: source.data.shifts } }));
    run = await read();
    assert.equal(run?.resources.shifts?.error, "incomplete_pages 5/9");
    assert.deepEqual(source.pagesAsked(), ["1", "2"]);
    assert.equal(await count("hauling_shifts"), 0);

    // The same source with an honest total: one page is the whole answer.
    source.override = null;
    source.ignorePaging = true;
    source.requests.length = 0;
    run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);
    assert.deepEqual(source.pagesAsked(), ["1"]);
    assert.equal(await count("hauling_shifts"), 5);
  });

  test("bitməyən səhifələr 400-cü səhifədə dayandırılır", async () => {
    await fresh();
    source.override = only(SHIFTS_PATH, (req) => ({ status: 200, body: { total: 1_000_000, page: Number(req.query["page"]), pageSize: 1, rows: [syntheticShift(Number(req.query["page"]), "2026-03-09")] } }));
    const run = await read();
    assert.equal(sync.MAX_PAGES, 400);
    assert.deepEqual(run?.resources.shifts, { ok: false, requests: 400, rows: 0, rejected: 0, missing: 0, error: "too_many_pages 400" });
    assert.equal(await count("hauling_shifts"), 0);
  });

  test("gözlənilən formada olmayan cavab", async () => {
    await fresh();
    source.override = only(SHIFTS_PATH, () => ({ status: 200, body: source.data.shifts }));
    assert.equal((await read())?.resources.shifts?.error, "bad_shape");
    source.override = only(SHIFTS_PATH, () => ({ status: 200, body: { rows: source.data.shifts } }));
    assert.equal((await read())?.resources.shifts?.error, "bad_shape total");
    assert.equal(await count("hauling_shifts"), 0);
  });
});

// ---------------------------------------------------------------- failed, partial and empty answers

describe("Uğursuz, natamam və boş cavab saxlanmış məlumatı əvəz etmir", () => {
  test("hər resurs ayrıca uğurlu və ya uğursuz olur", async () => {
    await fresh();
    const answers: Record<string, StubAnswer> = {
      "/api/v1/points": { status: 302, headers: { location: "https://elsewhere.invalid/api/v1/points" } },
      "/api/v1/units": { status: 200, body: { items: [] } },
      "/api/v1/goods-types": { status: 500, body: { error: `key ${SOURCE_TEST_KEY} at ${SOURCE_TEST_ADDRESS}` } },
      "/api/v1/axle-types": { status: 404 },
      "/api/v1/projects": { status: 200, raw: "<html>xəta</html>" },
      "/api/v1/shifts": { status: 403 },
    };
    source.override = (req) => answers[req.path];
    const run = await read();
    assert.equal(run?.status, "error");
    assert.equal(run.error, "points: redirect 302; units: bad_shape; transportTypes: http_error 500; peredoks: http_error 404; projects: not_json; shifts: unauthorized 403");
    assert.equal(source.requests.length, 7, "yönləndirmənin arxasınca gedilmir");
    assert.deepEqual(run.resources.receipts, { ok: true, requests: 1, rows: 24, rejected: 0, missing: 0, error: null });
    assert.deepEqual(run.counts, { points: 0, units: 0, transportTypes: 0, peredoks: 0, projects: 0, shifts: 0, receipts: 24 });
    assertNoSecrets(await everythingWritten());
  });

  test("səhv açar: yeddi cavabın hamısı rədd edilir, heç nə dəyişmir", async () => {
    await fresh();
    assert.equal((await read())?.status, "ok");
    process.env["DASINMA_API_KEY"] = "sehv-acar-0000";
    const run = await read();
    assert.equal(run?.status, "error");
    for (const r of RESOURCES) assert.equal(run.resources[r]?.error, "unauthorized 401", r);
    assert.equal(await count("hauling_receipts"), 24);
    assert.ok(!(await everythingWritten()).includes("sehv-acar-0000"));
  });

  test("şəbəkə xətası: səbəb ünvansız yazılır", async () => {
    await fresh();
    const broken: Transport = async () => {
      throw new Error(`connect ECONNREFUSED ${SOURCE_TEST_ADDRESS} (${SOURCE_TEST_KEY})`);
    };
    const run = await sync.runSync("interval", { transport: broken, log: sink.log });
    assert.equal(run?.status, "error");
    for (const r of RESOURCES) assert.equal(run.resources[r]?.error, "unreachable", r);
    assertNoSecrets(await everythingWritten());
  });

  test("tanınmayan sətirlər: yararlı sətirlər saxlanır, resurs tam sayılmır, heç nə «görünmür» kimi işarələnmir", async () => {
    await fresh();
    const first = await read();
    assert.equal(first?.status, "ok", first?.error ?? undefined);
    const before = await receipt("10003");

    src(source.data.receipts, 10_003)["unloadedAt"] = `dünən ${SOURCE_TEST_KEY}`;
    src(source.data.receipts, 10_005)["quantity"] = 21;
    source.data.receipts = without(source.data.receipts, 10_024);
    source.data.points[1] = { name: "İdentifikatorsuz" };
    const run = await read();
    assert.equal(run?.status, "error");
    assert.equal(run.error, "points: rows_rejected 1: «id» yoxdur; receipts: rows_rejected 1: «unloadedAt» yoxdur");
    assert.deepEqual(run.resources.receipts, { ok: false, requests: 1, rows: 22, rejected: 1, missing: 0, error: "rows_rejected 1: «unloadedAt» yoxdur" });
    assert.deepEqual(run.resources.points, { ok: false, requests: 1, rows: 2, rejected: 1, missing: 0, error: "rows_rejected 1: «id» yoxdur" });

    assert.equal(await count("hauling_receipts"), 24);
    assert.equal((await receipt("10005")).quantity, 21);
    assert.deepEqual(await receipt("10003"), before, "tanınmayan sətir saxlanmış çeki dəyişmir");
    assert.equal((await receipt("10024")).missingSince, null);
    assert.equal(await count("hauling_points"), 3);
    assert.equal((await db.select().from(haulingPointsTable).where(eq(haulingPointsTable.extId, "2")))[0]!.missingSince, null);

    // Each resource keeps its own time of success.
    const state = await integration();
    assert.equal(state.resources.receipts?.lastSuccessAt, first.startedAt.toISOString());
    assert.equal(state.resources.receipts?.lastAttemptAt, run.startedAt.toISOString());
    assert.equal(state.resources.projects?.lastSuccessAt, run.startedAt.toISOString());
    assert.equal(state.lastSuccessAt?.toISOString(), first.startedAt.toISOString());
    assertNoSecrets(await everythingWritten());
  });

  test("optional unchanged-receipt mode preserves inserts, changes, missing and returning rows", async () => {
    await fresh();
    const previous = process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS;
    process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS = "1";
    try {
      assert.equal((await read())?.status, "ok");
      assert.equal(await count("hauling_receipts"), 24);
      const original = await receipt("10005");
      const sentinel = new Date("2000-01-01T00:00:00.000Z");
      await db.update(haulingReceiptsTable).set({ syncedAt: sentinel });
      const repeated = await read();
      assert.equal(repeated?.status, "ok");
      assert.equal(repeated?.resources.receipts?.rows, 24);
      assert.equal((await receipt("10005")).syncedAt.getTime(), sentinel.getTime());
      src(source.data.receipts, 10_005)["quantity"] = 21;
      const all = source.data.receipts;
      source.data.receipts = without(all, 10_024);
      assert.equal((await read())?.status, "ok");
      const changed = await receipt("10005");
      assert.equal(changed.quantity, 21);
      assert.equal(changed.id, original.id);
      assert.notEqual(changed.syncedAt.getTime(), sentinel.getTime());
      const gone = await receipt("10024");
      assert.ok(gone.missingSince);
      source.data.receipts = all;
      assert.equal((await read())?.status, "ok");
      assert.equal((await receipt("10024")).missingSince, null);
      assert.equal((await receipt("10024")).id, gone.id);
      assert.equal(await count("hauling_receipts"), 24);
      delete process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS;
      assert.equal((await read())?.status, "ok");
      assert.notEqual((await receipt("10003")).syncedAt.getTime(), sentinel.getTime());
    } finally {
      if (previous === undefined) delete process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS;
      else process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS = previous;
    }
  });

  test("optional larger receipt batch crosses a chunk boundary without losing changes", async () => {
    await fresh();
    const flag = process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS;
    const size = process.env.SEABREEZE_HAULING_RECEIPT_BATCH_SIZE;
    process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS = "1";
    process.env.SEABREEZE_HAULING_RECEIPT_BATCH_SIZE = "1000";
    try {
      const example = source.data.receipts[0]!;
      source.data.receipts = Array.from({ length: 1001 }, (_, i) => ({
        ...example, id: 30000 + i, receiptNumber: String(30000 + i), tripNumber: i + 1,
      }));
      const first = await read();
      assert.equal(first?.status, "ok", first?.error ?? undefined);
      assert.equal(first?.resources.receipts?.rows, 1001);
      assert.equal(await count("hauling_receipts"), 1001);
      const sentinel = new Date("2000-01-01T00:00:00.000Z");
      await db.update(haulingReceiptsTable).set({ syncedAt: sentinel });
      const lastId = (await receipt("31000")).id;
      source.data.receipts[1000]!["quantity"] = 21;
      const next = await read();
      assert.equal(next?.status, "ok", next?.error ?? undefined);
      assert.equal(next?.resources.receipts?.rows, 1001);
      assert.equal(await count("hauling_receipts"), 1001);
      assert.equal((await receipt("30000")).syncedAt.getTime(), sentinel.getTime());
      const last = await receipt("31000");
      assert.equal(last.id, lastId);
      assert.equal(last.quantity, 21);
      assert.notEqual(last.syncedAt.getTime(), sentinel.getTime());
    } finally {
      if (flag === undefined) delete process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS;
      else process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS = flag;
      if (size === undefined) delete process.env.SEABREEZE_HAULING_RECEIPT_BATCH_SIZE;
      else process.env.SEABREEZE_HAULING_RECEIPT_BATCH_SIZE = size;
    }
  });

  test("optional receipt JSONB mode matches VALUES data and preserves partial and returning receipts", async () => {
    const flags = ["SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS", "SEABREEZE_HAULING_RECEIPT_BATCH_SIZE", "SEABREEZE_HAULING_RECEIPT_JSONB"] as const;
    const previous = flags.map((key) => process.env[key]);
    process.env[flags[0]] = "1";
    process.env[flags[1]] = "500";
    const customise = () => {
      const row = src(source.data.receipts, 10_005);
      row["quantity"] = "21.1236";
      row["unloadedAt"] = "2026-05-13T09:12:15.123+04:00";
      row["driverName"] = "Əli 'test' \"şüşə\"";
      row["note"] = "Sətir 1\nSətir 2 \\ test";
      row["driverPhone"] = null;
      row["isCardless"] = false;
      row["printCount"] = 0;
    };
    const businessRows = async () => (await db.select().from(haulingReceiptsTable).orderBy(asc(haulingReceiptsTable.extId)))
      .map(({ id, syncedAt, ...rest }) => rest);
    try {
      delete process.env[flags[2]];
      await fresh();
      customise();
      const legacy = await read();
      assert.equal(legacy?.status, "ok", legacy?.error ?? undefined);
      const expected = await businessRows();
      assert.equal(expected.length, 24);
      process.env[flags[2]] = "1";
      await fresh();
      customise();
      const first = await read();
      assert.equal(first?.status, "ok", first?.error ?? undefined);
      assert.deepEqual(first?.resources.receipts, legacy?.resources.receipts);
      assert.deepEqual(await businessRows(), expected);
      const original = await receipt("10005");
      const sentinel = new Date("2000-01-01T00:00:00.000Z");
      await db.update(haulingReceiptsTable).set({ syncedAt: sentinel });
      assert.equal((await read())?.status, "ok");
      assert.equal((await receipt("10005")).syncedAt.getTime(), sentinel.getTime());
      const all = source.data.receipts;
      src(all, 10_005)["quantity"] = 22.5;
      src(all, 10_005)["note"] = null;
      source.data.receipts = without(all, 10_024);
      assert.equal((await read())?.status, "ok");
      const changed = await receipt("10005");
      assert.equal(changed.id, original.id);
      assert.equal(changed.quantity, 22.5);
      assert.equal(changed.note, null);
      assert.notEqual(changed.syncedAt.getTime(), sentinel.getTime());
      const gone = await receipt("10024");
      assert.ok(gone.missingSince);
      source.data.receipts = all;
      assert.equal((await read())?.status, "ok");
      assert.equal((await receipt("10024")).id, gone.id);
      assert.equal((await receipt("10024")).missingSince, null);
      const before = await receipt("10003");
      const bad = src(all, 10_003);
      bad["unloadedAt"] = "invalid";
      src(all, 10_005)["quantity"] = 23;
      source.data.receipts = without(all, 10_024);
      const partial = await read();
      assert.equal(partial?.status, "error");
      assert.equal(partial?.resources.receipts?.rejected, 1);
      assert.equal(partial?.resources.receipts?.missing, 0);
      assert.deepEqual(await receipt("10003"), before);
      assert.equal((await receipt("10005")).quantity, 23);
      assert.equal((await receipt("10024")).missingSince, null);
      source.data.receipts = [];
      const empty = await read();
      assert.equal(empty?.status, "error");
      assert.equal(await count("hauling_receipts"), 24);
      assert.equal((await receipt("10024")).missingSince, null);
    } finally {
      flags.forEach((key, i) => {
        const value = previous[i];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
    }
  });

  test("optional receipt JSONB mode rolls back earlier batches when a later batch fails", async () => {
    const flags = ["SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS", "SEABREEZE_HAULING_RECEIPT_BATCH_SIZE", "SEABREEZE_HAULING_RECEIPT_JSONB"] as const;
    const previous = flags.map((key) => process.env[key]);
    process.env[flags[0]] = "1";
    process.env[flags[1]] = "500";
    process.env[flags[2]] = "1";
    try {
      await fresh();
      const example = source.data.receipts[0]!;
      source.data.receipts = Array.from({ length: 501 }, (_, i) => ({
        ...example, id: 30000 + i, receiptNumber: String(30000 + i), tripNumber: i + 1,
      }));
      const first = await read();
      assert.equal(first?.status, "ok", first?.error ?? undefined);
      assert.equal(first?.resources.receipts?.rows, 501);
      assert.equal(await count("hauling_receipts"), 501);
      const before = await db.select().from(haulingReceiptsTable).orderBy(asc(haulingReceiptsTable.extId));
      source.data.receipts[0]!["quantity"] = 23;
      // numeric(14,3) cannot store this value. The first 500 rows must not commit.
      source.data.receipts[500]!["quantity"] = 1_000_000_000_000;
      const failed = await read();
      assert.equal(failed?.status, "error");
      assert.equal(failed?.resources.receipts?.ok, false);
      assert.deepEqual(await db.select().from(haulingReceiptsTable).orderBy(asc(haulingReceiptsTable.extId)), before);
      source.data.receipts[500]!["quantity"] = 24;
      const recovered = await read();
      assert.equal(recovered?.status, "ok", recovered?.error ?? undefined);
      assert.equal((await receipt("30000")).quantity, 23);
      assert.equal((await receipt("30500")).quantity, 24);
      assert.equal(await count("hauling_receipts"), 501);
    } finally {
      flags.forEach((key, i) => {
        const value = previous[i];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
    }
  });

  test("conditional receipts reuse a committed snapshot, re-read local changes and reject partial content", async () => {
    const old = process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS;
    process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS = "1";
    try {
      await fresh();
      const tag = '"receipts-v1"';
      const path = "/api/v1/receipts";
      source.override = only(path, req => req.headers["if-none-match"] === tag
        ? { status: 304 } : { status: 200, headers: { etag: tag }, body: source.data.receipts });
      assert.equal((await read())?.status, "ok");
      const second = await read();
      assert.equal(second?.resources.receipts?.rows, 24);
      assert.equal(second?.resources.receipts?.requests, 1);
      assert.equal(source.requests.filter(r => r.path === path).at(-1)?.headers["if-none-match"], tag);
      await db.delete(haulingReceiptsTable).where(eq(haulingReceiptsTable.extId, "10007"));
      const repair = await read();
      assert.equal(repair?.resources.receipts?.requests, 2);
      assert.equal(await count("hauling_receipts"), 24);
      source.override = only(path, () => ({ status: 206, body: source.data.receipts.slice(0, 1) }));
      assert.equal((await read())?.resources.receipts?.ok, false);
      assert.equal((await receipt("10007")).missingSince, null);
      source.override = only(path, () => ({ status: 304 }));
      assert.equal((await read())?.resources.receipts?.ok, false);
      assertNoSecrets(await everythingWritten());
    } finally {
      if (old === undefined) delete process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS;
      else process.env.SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS = old;
    }
  });

  test("without ETags a committed proof skips repeats, handles changes and detects mirror drift", async () => {
    const flags = ["SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS", "SEABREEZE_HAULING_RECEIPT_JSONB",
      "SEABREEZE_HAULING_RECEIPT_PREFILTER", "SEABREEZE_HAULING_SNAPSHOT", "SEABREEZE_HAULING_SYNC_TIMING"];
    const original = flags.map(key => process.env[key]);
    flags.forEach(key => { process.env[key] = "1"; });
    const hasStage = (id: number, stage: string) => sink.lines.some(line =>
      line.fields.runId === id && line.fields.stage === "receipts." + stage);
    try {
      await fresh();
      const all = source.data.receipts;
      assert.equal((await read())?.status, "ok");
      const repeat = (await read())!;
      assert.equal(repeat.status, "ok");
      assert.equal(repeat.resources.receipts?.rows, 24);
      assert.equal(repeat.resources.receipts?.requests, 1);
      assert.equal(hasStage(repeat.id, "map"), false);
      src(all, 10_005)["note"] = "updated";
      const single = (await read())!;
      assert.equal(single.status, "ok");
      assert.equal(hasStage(single.id, "prefilter.read"), false);
      assert.equal(hasStage(single.id, "markMissing"), false);
      assert.equal(sink.lines.find(l => l.fields.runId === single.id &&
        l.fields.event === "hauling.sync.receipt_prefilter")?.fields.upsertRows, 1);
      assert.equal((await receipt("10005")).note, "updated");
      await db.delete(haulingReceiptsTable).where(eq(haulingReceiptsTable.extId, "10005"));
      const repair = (await read())!;
      assert.equal(hasStage(repair.id, "prefilter.read"), true);
      assert.equal((await receipt("10005")).note, "updated");
      const appended = { ...all[0], id: 99988 };
      source.data.receipts = [...all, appended];
      const extra = (await read())!;
      assert.equal(extra.resources.receipts?.rows, 25);
      assert.equal(hasStage(extra.id, "markMissing"), false);
      assert.ok(await receipt("99988"));
      source.data.receipts = all;
      assert.equal((await read())?.resources.receipts?.missing, 1);
      assert.ok((await receipt("99988")).missingSince);
      // A changed response can also arrive after an independent mirror edit.
      await db.delete(haulingReceiptsTable).where(eq(haulingReceiptsTable.extId, "10006"));
      src(all, 10_005)["note"] = "updated again";
      const concurrent = (await read())!;
      assert.ok(hasStage(concurrent.id, "prefilter.read"));
      assert.equal((await receipt("10005")).note, "updated again");
      assert.ok(await receipt("10006"));
      source.data.receipts = without(all, 10_024);
      assert.equal((await read())?.resources.receipts?.missing, 1);
      assert.ok((await receipt("10024")).missingSince);
      source.data.receipts = all;
      assert.equal((await read())?.status, "ok");
      assert.equal((await receipt("10024")).missingSince, null);
      source.data.receipts = without(all, 10_024);
      src(all, 10_005)["quantity"] = "invalid";
      assert.equal((await read())?.resources.receipts?.rejected, 1);
      assert.equal((await read())?.resources.receipts?.rejected, 1);
      assert.equal((await receipt("10024")).missingSince, null);
      source.data.receipts = [];
      assert.equal((await read())?.status, "error");
      assert.equal(await count("hauling_receipts"), 25);
      assertNoSecrets(await everythingWritten());
    } finally {
      flags.forEach((key, i) => {
        if (original[i] === undefined) delete process.env[key];
        else process.env[key] = original[i];
      });
    }
  });

  test("optional receipt prefilter skips identical rows and checks the current database", async () => {
    const flags = ["SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS", "SEABREEZE_HAULING_RECEIPT_JSONB", "SEABREEZE_HAULING_RECEIPT_PREFILTER", "SEABREEZE_HAULING_SYNC_TIMING"] as const;
    const previous = flags.map((key) => process.env[key]);
    flags.forEach((key) => { process.env[key] = "1"; });
    const counts = (runId: number, sourceRows: number, upsertRows: number) => {
      const records = sink.lines.filter((line) => line.fields.event === "hauling.sync.receipt_prefilter" && line.fields.runId === runId);
      assert.equal(records.length, 1);
      assert.deepEqual(records[0]!.fields, { event: "hauling.sync.receipt_prefilter", runId, sourceRows, upsertRows, skippedRows: sourceRows - upsertRows });
    };
    try {
      await fresh();
      const all = source.data.receipts;
      const row = src(all, 10_005);
      row["quantity"] = "21.125";
      row["unloadedAt"] = "2026-05-13T09:12:15.123+04:00";
      row["driverName"] = "Əli:; -; ğüşə 🚚";
      row["note"] = "Sətir 1\nSətir 2 \\ test";
      row["driverPhone"] = null;
      row["isCardless"] = false;
      row["printCount"] = 0;
      const first = await read();
      assert.equal(first?.status, "ok", first?.error ?? undefined);
      counts(first!.id, 24, 24);
      const baseline = await db.select().from(haulingReceiptsTable).orderBy(asc(haulingReceiptsTable.extId));
      const second = await read();
      assert.equal(second?.status, "ok", second?.error ?? undefined);
      assert.equal(second?.resources.receipts?.rows, 24);
      counts(second!.id, 24, 0);
      const phases = sink.lines.filter((line) => line.fields.event === "hauling.sync.timing" &&
        line.fields.runId === second!.id && typeof line.fields.stage === "string" &&
        line.fields.stage.startsWith("receipts.prefilter."));
      assert.deepEqual(phases.map((line) => line.fields.stage), [
        "receipts.prefilter.lock", "receipts.prefilter.read", "receipts.prefilter.compare",
      ]);
      for (const { fields } of phases) {
        assert.equal(fields.ok, true);
        assert.ok(typeof fields.durationMs === "number" && fields.durationMs >= 0);
        assert.deepEqual(Object.keys(fields).sort(), ["event", "runId", "stage", "ok", "durationMs"].sort());
      }
      assert.deepEqual(await db.select().from(haulingReceiptsTable).orderBy(asc(haulingReceiptsTable.extId)), baseline);
      // Direct DB changes/deletion must not be hidden by a previous source read.
      await db.update(haulingReceiptsTable).set({ driverName: "different" }).where(eq(haulingReceiptsTable.extId, "10005"));
      const expectedTime = (await receipt("10006")).unloadedAt;
      await db.execute(sql`update hauling_receipts set issued_at = issued_at + interval '1 microsecond' where ext_id = '10006'`);
      await db.delete(haulingReceiptsTable).where(eq(haulingReceiptsTable.extId, "10007"));
      // Extra precision is deliberately sent rather than guessed.
      src(all, 10_008)["quantity"] = "12.3456";
      source.data.receipts = without(all, 10_024);
      const changed = await read();
      assert.equal(changed?.status, "ok", changed?.error ?? undefined);
      counts(changed!.id, 23, 4);
      assert.equal((await receipt("10005")).driverName, row["driverName"]);
      const precise = await db.execute(sql`select issued_at = ${expectedTime.toISOString()}::timestamptz as exact from hauling_receipts where ext_id = '10006'`);
      assert.equal(precise.rows[0]?.exact, true);
      assert.ok(await receipt("10007"));
      assert.equal((await receipt("10008")).quantity, 12.346);
      const gone = await receipt("10024");
      assert.ok(gone.missingSince);
      source.data.receipts = all;
      const returned = await read();
      assert.equal(returned?.status, "ok", returned?.error ?? undefined);
      counts(returned!.id, 24, 2);
      assert.equal((await receipt("10024")).id, gone.id);
      assert.equal((await receipt("10024")).missingSince, null);
      const protectedRow = await receipt("10003");
      src(all, 10_003)["unloadedAt"] = "invalid";
      row["note"] = null;
      source.data.receipts = without(all, 10_024);
      const partial = await read();
      assert.equal(partial?.status, "error");
      assert.equal(partial?.resources.receipts?.rejected, 1);
      assert.equal(partial?.resources.receipts?.missing, 0);
      counts(partial!.id, 22, 2);
      assert.deepEqual(await receipt("10003"), protectedRow);
      assert.equal((await receipt("10005")).note, null);
      assert.equal((await receipt("10024")).missingSince, null);
      source.data.receipts = [];
      assert.equal((await read())?.status, "error");
      assert.equal(await count("hauling_receipts"), 24);
      assert.equal((await receipt("10024")).missingSince, null);
      assertNoSecrets(await everythingWritten());
    } finally {
      flags.forEach((key, i) => {
        const value = previous[i];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
    }
  });

  test("optional receipt prefilter rolls back across batches and requires both existing flags", async () => {
    const flags = ["SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS", "SEABREEZE_HAULING_RECEIPT_JSONB", "SEABREEZE_HAULING_RECEIPT_PREFILTER", "SEABREEZE_HAULING_SYNC_TIMING", "SEABREEZE_HAULING_RECEIPT_BATCH_SIZE"] as const;
    const previous = flags.map((key) => process.env[key]);
    flags.forEach((key) => { process.env[key] = "1"; });
    process.env[flags[4]] = "500";
    try {
      await fresh();
      const example = source.data.receipts[0]!;
      source.data.receipts = Array.from({ length: 501 }, (_, i) => ({
        ...example, id: 30000 + i, receiptNumber: String(30000 + i), tripNumber: i + 1, quantity: 20,
      }));
      assert.equal((await read())?.status, "ok");
      const before = await db.select().from(haulingReceiptsTable).orderBy(asc(haulingReceiptsTable.extId));
      for (const row of source.data.receipts) row["quantity"] = 23;
      source.data.receipts[500]!["quantity"] = 1_000_000_000_000;
      const failed = await read();
      assert.equal(failed?.status, "error");
      assert.equal(failed?.resources.receipts?.ok, false);
      assert.deepEqual(await db.select().from(haulingReceiptsTable).orderBy(asc(haulingReceiptsTable.extId)), before);
      const countLine = sink.lines.find((line) => line.fields.event === "hauling.sync.receipt_prefilter" && line.fields.runId === failed?.id);
      assert.equal(countLine?.fields.upsertRows, 501);
      source.data.receipts[500]!["quantity"] = 24;
      const recovered = await read();
      assert.equal(recovered?.status, "ok");
      assert.equal((await receipt("30000")).quantity, 23);
      assert.equal((await receipt("30500")).quantity, 24);
      assert.equal(await count("hauling_receipts"), 501);
      for (const key of [flags[0], flags[1]]) {
        delete process.env[key];
        const legacy = await read();
        assert.equal(legacy?.status, "ok");
        assert.equal(sink.lines.some((line) => line.fields.event === "hauling.sync.receipt_prefilter" && line.fields.runId === legacy?.id), false);
        process.env[key] = "1";
      }
    } finally {
      flags.forEach((key, i) => {
        const value = previous[i];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
    }
  });

  test("optional sync timings report fixed stages without changing receipt results", async () => {
    await fresh();
    const previous = process.env.SEABREEZE_HAULING_SYNC_TIMING;
    process.env.SEABREEZE_HAULING_SYNC_TIMING = "1";
    try {
      const run = await read();
      assert.equal(run?.status, "ok", run?.error ?? undefined);
      assert.equal(run?.resources.receipts?.rows, 24);
      const timings = sink.lines.filter((line) => line.fields.event === "hauling.sync.timing");
      assert.deepEqual(timings.map((line) => line.fields.stage).sort(), [
        "resource.points", "resource.units", "resource.transportTypes", "resource.peredoks",
        "resource.projects", "resource.shifts", "resource.receipts", "receipts.fetch",
        "receipts.map", "receipts.transaction", "receipts.upsert", "receipts.markMissing",
        "operations.refreshLiveChanges",
      ].sort());
      for (const line of timings) {
        assert.equal(line.fields.runId, run?.id);
        assert.equal(line.fields.ok, true);
        assert.ok(typeof line.fields.durationMs === "number" && line.fields.durationMs >= 0);
        assert.deepEqual(Object.keys(line.fields).sort(), ["event", "runId", "stage", "ok", "durationMs"].sort());
      }
    } finally {
      if (previous === undefined) delete process.env.SEABREEZE_HAULING_SYNC_TIMING;
      else process.env.SEABREEZE_HAULING_SYNC_TIMING = previous;
    }
  });

  test("boş cavab saxlanmış sətirlərin «silindi» deməsi kimi qəbul edilmir", async () => {
    await fresh();
    assert.equal((await read())?.status, "ok");
    source.data.receipts = [];
    source.data.projects = [];
    source.data.shifts = [];
    const run = await read();
    assert.equal(run?.status, "error");
    assert.equal(run.error, "projects: empty_answer; shifts: empty_answer; receipts: empty_answer");
    assert.deepEqual([await count("hauling_receipts"), await count("hauling_projects"), await count("hauling_shifts")], [24, 3, 5]);
    for (const table of ["hauling_receipts", "hauling_projects", "hauling_shifts"]) {
      const res = await db.execute(sql`select count(*)::int as n from ${sql.identifier(table)} where missing_since is not null`);
      assert.equal(Number((res.rows[0] as { n: number }).n), 0, table);
    }
    const o = await queries.overview(PERIOD);
    assert.deepEqual([o.trips, o.totals], [24, [{ unit: "m³", quantity: 500, trips: 24 }]]);
  });

  test("mənbədən itən sətir silinmir — işarələnir; qayıdanda işarə götürülür", async () => {
    await fresh();
    assert.equal((await read())?.status, "ok");
    const all = createSourceFixture();
    // Receipt 24, the project «Zibil sahəsi» and shifts 1 and 5 are no longer listed.
    source.data.receipts = without(all.receipts, 10_024);
    source.data.projects = without(all.projects, 3);
    source.data.shifts = without(all.shifts, SHIFT.s1, SHIFT.s5);
    const run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);
    assert.deepEqual([run.resources.receipts?.missing, run.resources.projects?.missing, run.resources.shifts?.missing], [1, 1, 1]);
    assert.deepEqual([await count("hauling_receipts"), await count("hauling_projects"), await count("hauling_shifts")], [24, 3, 5]);
    const gone = await receipt("10024");
    assert.ok(gone.missingSince instanceof Date);
    assert.equal(gone.quantity, 20, "işarələnən çekin məlumatı yerində qalır");
    assert.ok((await db.select().from(haulingProjectsTable).where(eq(haulingProjectsTable.extId, "3")))[0]!.missingSince);
    assert.ok((await shiftRow("505"))!.missingSince);
    // Shift 1 (09.03) is older than the days that were asked for (from 10.03): its absence says nothing.
    assert.equal(shiftRequests().at(-1)!.query["from"], "2026-03-10");
    assert.equal((await shiftRow("501"))!.missingSince, null);
    // The receipt stays in the figures and is counted as «not seen at the source».
    const o = await queries.overview(PERIOD);
    assert.deepEqual([o.trips, o.missingReceipts], [24, 1]);

    // Still absent: the first mark stands.
    const second = await read();
    assert.deepEqual([second?.status, second?.resources.receipts?.missing], ["ok", 0]);
    assert.equal((await receipt("10024")).missingSince?.getTime(), gone.missingSince.getTime());

    source.data = all;
    const back = await read();
    assert.equal(back?.status, "ok", back?.error ?? undefined);
    assert.equal((await receipt("10024")).missingSince, null);
    assert.equal((await receipt("10024")).id, gone.id);
    assert.equal((await shiftRow("505"))!.missingSince, null);
    assert.equal((await queries.overview(PERIOD)).missingReceipts, 0);
  });
});

// ---------------------------------------------------------------- what is stored

describe("Saxlanan məlumat", () => {
  test("eyni identifikator rəqəm və ya mətn kimi gəlsə də eyni çekdir; təkrar çap yeni səfər deyil", async () => {
    await fresh();
    assert.equal((await read())?.status, "ok");
    const ids = await db.select({ id: haulingReceiptsTable.id, extId: haulingReceiptsTable.extId }).from(haulingReceiptsTable).orderBy(asc(haulingReceiptsTable.id));
    for (const r of source.data.receipts) {
      r["id"] = Number(r["id"]) % 2 ? `00${r["id"]}` : String(r["id"]);
      r["shiftId"] = String(r["shiftId"]);
      r["pointId"] = ` ${r["pointId"]} `;
    }
    const printed = src(source.data.receipts, 10_002);
    printed["printCount"] = "4";
    printed["lastPrintedAt"] = "2026-03-13T10:00:00+04:00";
    const run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);
    assert.deepEqual(await db.select({ id: haulingReceiptsTable.id, extId: haulingReceiptsTable.extId }).from(haulingReceiptsTable).orderBy(asc(haulingReceiptsTable.id)), ids);
    const r2 = await receipt("10002");
    assert.deepEqual([r2.printCount, r2.tripNo, r2.lastPrintedAt?.toISOString(), r2.pointExtId, r2.shiftExtId], [4, 1, "2026-03-13T06:00:00.000Z", "1", "501"]);
    const o = await queries.overview(PERIOD);
    assert.deepEqual([o.trips, o.totals, o.vehicles], [24, [{ unit: "m³", quantity: 500, trips: 24 }], 7]);
    assert.equal(run.resources.receipts?.missing, 0);
  });

  test("mənbənin vermədiyi ad boş qalır — heç nə uydurulmur", async () => {
    await fresh();
    Object.assign(src(source.data.receipts, 10_001), { pointName: null, projectName: null, goodsType: null, driverName: null, plateNumber: null, operator: null, axleType: null });
    src(source.data.points, 1)["name"] = null;
    src(source.data.projects, 2)["name"] = null;
    const run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);
    const r1 = await receipt("10001");
    assert.deepEqual(
      [r1.pointName, r1.projectName, r1.transportTypeName, r1.driverName, r1.plateNumber, r1.operatorName, r1.peredokName],
      [null, null, null, null, null, null, null],
    );
    // The ids are kept, so the row can still be told apart; the catalogs are not used to fill a name in.
    assert.deepEqual([r1.pointExtId, r1.projectExtId, r1.transportTypeExtId], ["1", "1", "1"]);
    assert.equal((await queries.listPoints()).find((p) => p.extId === "1")!.name, null);
    assert.equal((await queries.listProjects()).find((p) => p.extId === "2")!.name, null);
    // Reports show what the receipt says: the nameless receipt has its own «—» row.
    const t = await queries.report("point", PERIOD);
    assert.deepEqual(t.rows.map((r) => [r["label"], r["trips"], r["quantity"]]), [["Ada", 15, 308], ["Aypara", 8, 174], ["—", 1, 18]]);
    assert.deepEqual((await queries.report("vehicle", PERIOD)).rows.find((r) => r["label"] === "—"), { label: "—", drivers: null, trips: 1, vehicles: 0, quantity: 18, share: 3.6, avg: 18 });
  });
});

// ---------------------------------------------------------------- what is written down

describe("Oxunuşun qeydi", () => {
  test("hər oxunuş tarixçədə və texniki jurnalda; son uğurlu oxunuşun vaxtı yalnız orada", async () => {
    await fresh();
    const ok = await read();
    assert.equal(ok?.status, "ok", ok?.error ?? undefined);
    assert.equal(sink.lines.length, 1);
    assert.deepEqual([sink.lines[0]!.level, sink.lines[0]!.message], ["info", "hauling read finished"]);
    assert.deepEqual(
      { ...sink.lines[0]!.fields, durationMs: 0, resources: null },
      { runId: ok.id, trigger: "interval", ok: true, durationMs: 0, requests: 7, lastSuccessAt: ok.startedAt.toISOString(), consecutiveFailures: 0, resources: null },
    );

    source.override = () => ({ status: 503 });
    const failed = await read();
    assert.equal(failed?.status, "error");
    assert.deepEqual([sink.lines[1]!.level, sink.lines[1]!.message], ["warn", "hauling read failed"]);
    // After a failure the log still names the last successful read.
    assert.equal(sink.lines[1]!.fields["lastSuccessAt"], ok.startedAt.toISOString());
    assert.equal(sink.lines[1]!.fields["consecutiveFailures"], 1);

    const runs = await db.select().from(haulingSyncRunsTable).orderBy(asc(haulingSyncRunsTable.id));
    assert.deepEqual(runs.map((r) => [r.trigger, r.status, r.finishedAt !== null, r.startedByName]), [["interval", "ok", true, null], ["interval", "error", true, null]]);
    const state = await integration();
    assert.deepEqual([state.lastStatus, state.consecutiveFailures, state.lastSuccessAt?.toISOString(), state.baseUrl], ["error", 1, ok.startedAt.toISOString(), ""]);
    assert.equal(await count("activity_log"), 0, "ayrı-ayrı oxunuşlar əməliyyat jurnalına düşmür");
    assertNoSecrets(await everythingWritten());
  });

  test("ardıcıl üç uğursuz oxunuş əməliyyat jurnalına bir qeyd salır", async () => {
    await fresh();
    process.env["DASINMA_API_BASE_URL"] = "http://dasinma.test/gate";
    await read();
    await read();
    assert.equal(await count("activity_log"), 0);
    await read();
    await read();
    const entries = await db.select().from(activityLogTable);
    assert.equal(entries.length, 1);
    assert.deepEqual(
      [entries[0]!.action, entries[0]!.entityType, entries[0]!.actorId, entries[0]!.actorName, entries[0]!.summary, entries[0]!.details],
      ["hauling.sync.degraded", "hauling_sync", null, "Sistem", "Daşınma: boşaltma məlumatı alınmır (ardıcıl 3 uğursuz cəhd)", { consecutiveFailures: 3 }],
    );
    assert.equal((await integration()).consecutiveFailures, 4);

    // One good read ends the streak; the next streak gets its own entry.
    process.env["DASINMA_API_BASE_URL"] = SOURCE_TEST_ADDRESS;
    assert.equal((await read())?.status, "ok");
    const healed = await integration();
    assert.deepEqual([healed.consecutiveFailures, healed.degradedAt, healed.lastError], [0, null, null]);
    assert.equal(await sync.sourceState(), "ok");
    process.env["DASINMA_API_BASE_URL"] = "http://dasinma.test/gate";
    for (let i = 0; i < 3; i++) await read();
    assert.equal(await count("activity_log"), 2);
    assertNoSecrets(await everythingWritten());
  });
});

// ---------------------------------------------------------------- when a run starts

describe("Oxunuş nə vaxt başlayır", () => {
  test("açar və ya ünvan yoxdursa heç nə başlamır və heç nə yazılmır", async () => {
    for (const missing of ["DASINMA_API_KEY", "DASINMA_API_BASE_URL"]) {
      await fresh();
      process.env[missing] = missing === "DASINMA_API_KEY" ? "   " : "";
      assert.equal(sync.isConfigured(), false);
      assert.equal(await read(), null);
      assert.deepEqual(await sync.requestSync("open", deps()), { started: false, finished: null });
      assert.equal(await sync.sourceState(), "not_configured");
      assert.equal(await count("hauling_sync_runs"), 0);
      assert.equal(source.requests.length, 0);
      assert.equal(sink.lines.length, 0);
    }
    // The old parameter name is not read any more.
    await fresh();
    delete process.env["DASINMA_API_KEY"];
    process.env["ADS_API_KEY"] = SOURCE_TEST_KEY;
    try {
      assert.equal(await read(), null);
      assert.equal(source.requests.length, 0);
    } finally {
      delete process.env["ADS_API_KEY"];
    }
  });

  test("one database statement checks the opening interval without changing a recent run", async () => {
    await fresh();
    const result = await sync.requestSync("open", deps());
    assert.equal((await result.finished)?.status, "ok");
    const before = await sync.getIntegration();
    let acquisitions = 0;
    const acquire = () => { acquisitions++; };
    pool.on("acquire", acquire);
    try {
      assert.equal((await sync.requestSync("open", deps())).started, false);
      assert.equal(acquisitions, 1);
    } finally {
      pool.off("acquire", acquire);
    }
    assert.deepEqual(await sync.getIntegration(), before);
  });

  test("şöbə açılanda: son cəhddən bir dəqiqə keçməyibsə yeni oxunuş başlamır", async () => {
    await fresh();
    assert.equal(await sync.sourceState(), "pending");
    const first = await sync.requestSync("open", deps());
    assert.equal(first.started, true);
    const run = await first.finished;
    assert.deepEqual([run?.status, run?.trigger], ["ok", "open"]);
    assert.equal(await sync.sourceState(), "ok");

    assert.deepEqual(await sync.requestSync("open", deps()), { started: false, finished: null });
    await age(59);
    assert.equal((await sync.requestSync("open", deps())).started, false);
    // The scheduler waits five minutes.
    await age(61);
    assert.equal((await sync.requestSync("interval", deps())).started, false);
    const opened = await sync.requestSync("open", deps());
    assert.equal(opened.started, true);
    await opened.finished;
    await age(299);
    assert.equal((await sync.requestSync("interval", deps())).started, false);
    await age(301);
    const scheduled = await sync.requestSync("interval", deps());
    assert.equal(scheduled.started, true);
    assert.equal((await scheduled.finished)?.trigger, "interval");
    assert.equal(await count("hauling_sync_runs"), 3);
  });

  test("iki oxunuş eyni vaxtda getmir", async () => {
    await fresh();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let entered!: () => void;
    const inside = new Promise<void>((resolve) => (entered = resolve));
    const slow: Transport = async (url, headers, signal) => {
      entered();
      await gate;
      return source.transport(url, headers, signal);
    };
    const first = await sync.requestSync("open", { transport: slow, log: sink.log });
    assert.equal(first.started, true);
    await inside;
    assert.equal(await read(), null);
    await age(3600);
    assert.equal((await sync.requestSync("open", deps())).started, false);
    assert.equal((await sync.requestSync("interval", deps())).started, false);
    assert.equal(await count("hauling_sync_runs"), 1);
    release();
    assert.equal((await first.finished)?.status, "ok");
    assert.equal(source.requests.length, 7);
    assert.equal(await count("hauling_sync_runs"), 1);
  });

  test("başqa server nüsxəsinin oxunuşu davam edirsə gözlənilir; dayanmış nüsxənin yeri 15 dəqiqədən sonra götürülür", async () => {
    await fresh();
    assert.equal((await read())?.status, "ok");
    // Another instance holds the slot.
    await db.execute(sql`update hauling_integration set last_status = 'running', last_sync_at = now() - interval '2 minutes'`);
    await db.insert(haulingSyncRunsTable).values({ trigger: "interval", status: "running" });
    assert.equal(await read(), null);
    assert.equal((await sync.requestSync("open", deps())).started, false);
    assert.equal(await sync.sourceState(), "ok");

    await db.execute(sql`update hauling_integration set last_sync_at = now() - interval '16 minutes'`);
    const run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);
    const runs = await db.select().from(haulingSyncRunsTable).orderBy(asc(haulingSyncRunsTable.id));
    assert.deepEqual(runs.map((r) => [r.status, r.error]), [["ok", null], ["error", "abandoned"], ["ok", null]]);
  });
});

// ---------------------------------------------------------------- the one-time reset

describe("Birdəfəlik sıfırlamadan sonra", () => {
  test("növbələr yenidən tam oxunur", async () => {
    await fresh();
    assert.equal((await read())?.status, "ok");
    source.requests.length = 0;
    const previous = await read();
    assert.equal(previous?.status, "ok");
    assert.equal(shiftRequests()[0]!.query["from"], "2026-03-10");

    // The reset empties receipts and shifts.
    await db.delete(haulingReceiptsTable);
    await db.delete(haulingShiftsTable);
    // Put the reset strictly between the two sync starts. On fast databases
    // using new Date() here can give the next run the same millisecond.
    const resetAt = new Date(previous!.startedAt.getTime() + 1);
    await db.execute(sql`update settings set initial_reset_at = ${resetAt} where id = 1`);
    source.requests.length = 0;
    const run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);
    assert.equal("from" in shiftRequests()[0]!.query, false);
    assert.deepEqual([await count("hauling_receipts"), await count("hauling_shifts")], [24, 5]);

    source.requests.length = 0;
    assert.equal((await read())?.status, "ok");
    assert.equal(shiftRequests()[0]!.query["from"], "2026-03-10");
  });

  test("sıfırlama oxunuşun ortasına düşərsə növbələr saxlanmır və növbəti oxunuş tam olur", async () => {
    await fresh();
    assert.equal((await read())?.status, "ok");
    const during: Transport = async (url, headers, signal) => {
      if (url.pathname.endsWith(SHIFTS_PATH)) {
        await db.delete(haulingShiftsTable);
        await db.execute(sql`update settings set initial_reset_at = ${new Date()} where id = 1`);
      }
      return source.transport(url, headers, signal);
    };
    source.requests.length = 0;
    const run = await sync.runSync("interval", { transport: during, log: sink.log });
    assert.equal(run?.error, "shifts: reset_during_read");
    assert.equal(shiftRequests()[0]!.query["from"], "2026-03-10");
    assert.equal(await count("hauling_shifts"), 0, "üç günün növbələri boşaldılmış cədvələ tam siyahı kimi yazılmır");

    source.requests.length = 0;
    const next = await read();
    assert.equal(next?.status, "ok", next?.error ?? undefined);
    assert.equal("from" in shiftRequests()[0]!.query, false);
    assert.equal(await count("hauling_shifts"), 5);
  });
});

// ---------------------------------------------------------------- the panel's side

describe("Panelin gördüyü", () => {
  const PASSWORD = randomBytes(12).toString("hex");
  const ACCOUNTS: Array<{ key: "admin" | "boss" | "op"; username: string; role: Role }> = [
    { key: "admin", username: "t_admin", role: "admin" },
    { key: "boss", username: "t_manager", role: "manager" },
    { key: "op", username: "t_operator", role: "op_1c" },
  ];
  const cookie: Record<string, string> = {};
  let server: Server;
  let base = "";

  async function call(method: string, path: string, as?: string): Promise<{ status: number; json: unknown; text: string }> {
    const res = await fetch(`${base}${path}`, { method, headers: as ? { cookie: cookie[as]! } : {} });
    const text = await res.text();
    let json: unknown = null;
    if ((res.headers.get("content-type") ?? "").includes("application/json")) json = JSON.parse(text);
    return { status: res.status, json, text };
  }

  before(async () => {
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    await db.insert(usersTable).values(ACCOUNTS.map((a) => ({ username: a.username, fullName: a.username, role: a.role, passwordHash })));
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    for (const a of ACCOUNTS) {
      const res = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: a.username, password: PASSWORD }) });
      assert.equal(res.status, 200, `login ${a.key}`);
      cookie[a.key] = res.headers.getSetCookie().map((c) => c.split(";")[0]!).find((c) => c.startsWith("sb_session="))!;
    }
  });
  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test("Haradan: ADS layihəsinin adı dəyişəndə köhnə və mənbədən çıxmış çeklər bir seçimdə qalır", async () => {
    await fresh();
    const oldName = "Busines District";
    const newName = "Business District";
    const project = src(source.data.projects, 1);
    project["name"] = oldName;
    for (const row of source.data.receipts) if (Number(row["projectId"]) === 1) row["projectName"] = oldName;
    assert.equal((await read())?.status, "ok");
    const prior = await queries.listReceipts({ ...PERIOD, project: oldName }, 1, 50);
    assert.equal(prior.trips, 11);

    // One receipt disappears before the correction. The others keep their original text.
    source.data.receipts = without(source.data.receipts, 10_001);
    assert.equal((await read())?.status, "ok");
    project["name"] = newName;
    assert.equal((await read())?.status, "ok");
    const names = await call("GET", "/api/hauling/filters", "boss");
    assert.equal(names.status, 200);
    assert.deepEqual((names.json as { projects: string[] }).projects, [newName, "Layihə B", "Zibil sahəsi"]);
    const params = new URLSearchParams({ ...PERIOD, project: newName });
    const dash = await call("GET", `/api/hauling/dashboard?${params}`, "boss");
    assert.equal(dash.status, 200);
    assert.equal((dash.json as { unloads: number }).unloads, prior.trips);
    const afterRename = await queries.listReceipts({ ...PERIOD, project: [newName] }, 1, 50);
    assert.deepEqual(afterRename.items.map(r => r.id), prior.items.map(r => r.id));
    assert.deepEqual(afterRename.totals, prior.totals);
    assert.equal(afterRename.items.filter(r => r.missingInSource).length, 1);
    assert.equal((await receipt("10001")).projectName, oldName);
    assert.equal((await receipt("10002")).projectName, oldName);
    assert.equal((await queries.overview({ ...PERIOD, project: [newName, "Layihə B"] })).trips, 21);

    // A later rebuild of a single day must keep the same label for both receipt spellings.
    src(source.data.receipts, 10_002)["projectName"] = newName;
    assert.equal((await read())?.status, "ok");
    assert.equal((await queries.overview({ ...PERIOD, project: newName })).trips, prior.trips);
    assert.equal((await queries.overview({ ...PERIOD, project: oldName })).trips, 0);
    assert.equal((await queries.overview(PERIOD)).trips, 24);
    const { liveChangedDays } = await import("./operations/resolve");
    assert.deepEqual(await liveChangedDays(), [], "adi təkrar sinxronizasiya eyni günləri yenidən hesablamır");

    // A missing ID or a nameless catalog entry is not evidence of a rename.
    src(source.data.receipts, 10_003)["projectId"] = null;
    src(source.data.receipts, 10_003)["projectName"] = oldName;
    src(source.data.projects, 2)["name"] = null;
    assert.equal((await read())?.status, "ok");
    assert.equal((await queries.overview({ ...PERIOD, project: oldName })).trips, 1);
    assert.equal((await queries.overview({ ...PERIOD, project: newName })).trips, 11);
    assert.equal((await queries.overview({ ...PERIOD, project: "Layihə B" })).trips, 9);
  });

  test("Haraya və daşınma növü: ADS-də ad dəyişəndə əvvəlki reyslər və növbələr eyni ID ilə tapılır", async () => {
    await fresh();
    assert.equal((await read())?.status, "ok");
    const before = await queries.listReceipts({ ...PERIOD, point: "Ada", transportType: "Torpaq" }, 1, 50);
    const shifts = await queries.listShifts({ ...PERIOD, point: "Ada" }, 1, 50);
    assert.ok(before.trips > 0 && shifts.total > 0);
    source.data.receipts = without(source.data.receipts, 10_001);
    assert.equal((await read())?.status, "ok");

    const point = "Yeni ada", transportType = "Dəniz qumu";
    src(source.data.points, 1)["name"] = point;
    src(source.data.transportTypes, 1)["name"] = transportType;
    assert.equal((await read())?.status, "ok");
    const names = await call("GET", "/api/hauling/filters", "boss");
    assert.equal(names.status, 200);
    const labels = names.json as { points: string[]; transportTypes: string[]; namesById: Record<string, Record<string, string>> };
    assert.deepEqual(labels.points, ["Aypara", point]);
    assert.deepEqual(labels.transportTypes, [transportType, "Zibil"]);
    assert.equal(labels.namesById.point?.["1"], point);
    assert.equal(labels.namesById.transportType?.["1"], transportType);
    const filter = { ...PERIOD, point, transportType };
    const dash = await call("GET", `/api/hauling/dashboard?${new URLSearchParams(filter)}`, "boss");
    assert.equal(dash.status, 200);
    assert.equal((dash.json as { unloads: number }).unloads, before.trips);
    const after = await queries.listReceipts(filter, 1, 50);
    assert.deepEqual(after.items.map(r => r.id), before.items.map(r => r.id));
    assert.deepEqual(after.totals, before.totals);
    assert.equal(after.items.filter(r => r.missingInSource).length, 1);
    assert.equal((await queries.report("transport_type", filter)).totals.trips, before.trips);
    const current = await queries.listShifts({ ...PERIOD, point: [point] }, 1, 50);
    assert.deepEqual(current.items.map(s => s.id), shifts.items.map(s => s.id));
    assert.ok(current.items.every(s => s.pointName === point));
    assert.equal((await queries.listShifts({ ...PERIOD, point: "Ada" }, 1, 50)).total, 0);
    const raw = await receipt("10001");
    assert.deepEqual([raw.pointName, raw.transportTypeName], ["Ada", "Torpaq"]);

    // A subsequent receipt change re-resolves a day containing both spellings.
    Object.assign(src(source.data.receipts, 10_002), { pointName: point, goodsType: transportType });
    assert.equal((await read())?.status, "ok");
    assert.equal((await queries.overview(filter)).trips, before.trips);
    assert.equal((await queries.overview({ ...PERIOD, point: [point, "Aypara"], transportType: [transportType, "Zibil"] })).trips, 24);
    const { liveChangedDays } = await import("./operations/resolve");
    assert.deepEqual(await liveChangedDays(), []);
  });

  test("ADS-də Qum və Dəniz qumu ayrı növlərdirsə, rəhbərlik filtri onların reyslərini qarışdırmır", async () => {
    await fresh();
    src(source.data.transportTypes, 1)["name"] = "Dəniz qumu";
    src(source.data.transportTypes, 2)["name"] = "Qum";
    assert.equal((await read())?.status, "ok");
    const options = { leadership: true };
    for (const [transportType, trips] of [["Qum", 3], ["Dəniz qumu", 21], [["Dəniz qumu", "Qum"], 24]] as const) {
      const filter = { ...PERIOD, transportType: typeof transportType === "string" ? transportType : [...transportType] };
      assert.equal((await queries.dashboard(filter, options)).unloads, trips);
      assert.equal((await queries.report("transport_type", filter, options)).totals.trips, trips);
    }
  });

  test("server açılanda köhnə məntəqə adını yeniləyir, ID-siz və adsız mənbələrə toxunmur", async () => {
    await fresh();
    Object.assign(src(source.data.receipts, 10_001), { pointId: null, goodsTypeId: null });
    Object.assign(src(source.data.receipts, 10_002), { pointName: null, goodsType: null });
    src(source.data.transportTypes, 1)["name"] = "Yeni torpaq";
    assert.equal((await read())?.status, "ok");
    const { refreshUnsettled, liveChangedDays } = await import("./operations/resolve");
    await db.update(haulingPointsTable).set({ name: "Sahil" }).where(eq(haulingPointsTable.extId, "1"));
    const pending = await liveChangedDays();
    assert.ok(pending.length > 0);
    assert.equal(await refreshUnsettled(), pending.length);
    assert.deepEqual(await liveChangedDays(), []);
    assert.equal(await refreshUnsettled(), 0);
    const rows = (await queries.listReceipts(PERIOD, 1, 50)).items;
    const pair = (id: string) => {
      const row = rows.find(item => item.extId === id)!;
      return [row.pointName, row.transportTypeName];
    };
    assert.deepEqual(pair("10001"), ["Ada", "Torpaq"]);
    assert.deepEqual(pair("10002"), [null, null]);
    assert.deepEqual(pair("10003"), ["Sahil", "Yeni torpaq"]);
    assert.equal((await shiftRow("501"))?.pointName, "Ada");
  });

  test("vəziyyət bir sözdür: nə vaxt, nə ünvan, nə mənbənin adı", async () => {
    await fresh();
    assert.deepEqual((await call("GET", "/api/hauling/status", "boss")).json, { state: "pending" });
    assert.equal((await read())?.status, "ok");
    assert.deepEqual((await call("GET", "/api/hauling/status", "boss")).json, { state: "ok" });
    source.override = () => ({ status: 500 });
    await read();
    const failing = await call("GET", "/api/hauling/status", "admin");
    assert.deepEqual(failing.json, { state: "error" });
    assertNoSecrets(failing.text);
    process.env["DASINMA_API_KEY"] = "";
    assert.deepEqual((await call("GET", "/api/hauling/status", "admin")).json, { state: "not_configured" });
    // Opening the department: «started» and nothing else. Not configured — nothing starts.
    assert.deepEqual((await call("POST", "/api/hauling/refresh", "boss")).json, { started: false });
    process.env["DASINMA_API_KEY"] = SOURCE_TEST_KEY;
    // Configured, but the last attempt was a moment ago.
    assert.deepEqual((await call("POST", "/api/hauling/refresh", "boss")).json, { started: false });
    assert.equal(await count("hauling_sync_runs"), 2);

    assert.equal((await call("GET", "/api/hauling/status")).status, 401);
    assert.equal((await call("GET", "/api/hauling/status", "op")).status, 403);
    assert.equal((await call("POST", "/api/hauling/refresh", "op")).status, 403);
  });

  test("çeklərdə və soraqçalarda mənbənin ünvanı və açarı yoxdur", async () => {
    await fresh();
    assert.equal((await read())?.status, "ok");
    for (const path of [
      `/api/hauling/receipts?dateFrom=${PERIOD.dateFrom}&dateTo=${PERIOD.dateTo}&pageSize=100`,
      `/api/hauling/shifts?dateFrom=${PERIOD.dateFrom}&dateTo=${PERIOD.dateTo}`,
      "/api/hauling/dashboard?date=2026-03-10",
      `/api/hauling/reports/overview?dateFrom=${PERIOD.dateFrom}&dateTo=${PERIOD.dateTo}`,
      "/api/hauling/points",
      "/api/hauling/projects",
      "/api/hauling/transport-types",
      "/api/hauling/units",
      "/api/hauling/peredoks",
    ]) {
      const res = await call("GET", path, "boss");
      assert.equal(res.status, 200, path);
      assertNoSecrets(res.text);
      assert.ok(!res.text.includes("publicUrl"), path);
    }
  });

  test("«Kartlar» və «İnteqrasiya» ünvanları yoxdur; soraqçalar yalnız oxunur", async () => {
    for (const [method, path] of [
      ["GET", "/api/hauling/integration"],
      ["PATCH", "/api/hauling/integration"],
      ["POST", "/api/hauling/integration/sync"],
      ["GET", "/api/hauling/cards"],
      ["POST", "/api/hauling/points"],
      ["PATCH", "/api/hauling/points/1"],
      ["DELETE", "/api/hauling/projects/1"],
      ["POST", "/api/hauling/transport-types"],
      ["PUT", "/api/hauling/units/1"],
      ["POST", "/api/hauling/peredoks"],
      ["POST", "/api/hauling/receipts"],
      ["DELETE", "/api/hauling/receipts/1"],
    ] as const) {
      assert.equal((await call(method, path, "admin")).status, 404, `${method} ${path}`);
    }
  });
});
