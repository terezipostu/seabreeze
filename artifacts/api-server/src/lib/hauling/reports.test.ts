/**
 * End-to-end check of the Daşınma numbers: a fixed set of unloading data (see
 * `src/test/hauling-fixture.ts`) is pulled through the real reading (HTTP →
 * mapping → upsert) into a dedicated test database, then every figure the
 * panel shows — dashboard, overview, the 11 detail reports, lists and the
 * Excel files — is compared with totals worked out by hand in the fixture
 * header. The reading itself (failures, paging, what is never sent) is
 * covered in `sync.test.ts`.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Response } from "express";
import type ExcelJS from "exceljs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { captureXlsx as captureWorkbook, rowCells, rowValues } from "../../test/xlsx";
import { PERIOD, POINT, PROJECT, SHIFT, SOURCE_TEST_ADDRESS, SOURCE_TEST_KEY, TYPE, createSourceFixture } from "../../test/hauling-fixture";
import { logSink, startSourceStub, type SourceStub } from "../../test/hauling-source";
import { addDays, bakuDateString } from "../time";

// `@workspace/db` opens its pool from DATABASE_URL the moment it is imported,
// so the test database has to be ready before any hauling module is loaded.
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "hauling" });
process.env["DASINMA_API_KEY"] = SOURCE_TEST_KEY;
process.env["DASINMA_API_BASE_URL"] = SOURCE_TEST_ADDRESS;
process.env["LOG_LEVEL"] ??= "silent";

const { db, pool, haulingReceiptsTable, haulingShiftsTable, haulingSyncRunsTable, haulingOperationsTable } = await import("@workspace/db");
const { asc, eq, sql } = await import("drizzle-orm");
const sync = await import("./sync");
const queries = await import("./queries");
const excel = await import("./excel");

const EXPECTED_COUNTS = { points: 3, units: 2, transportTypes: 2, peredoks: 2, projects: 3, shifts: 5, receipts: 24 };

let source: SourceStub;
const sink = logSink();
let localIds: { ada: number; aypara: number; projectB: number; zibil: number };

const read = () => sync.runSync("interval", { transport: source.transport, log: sink.log });

before(async () => {
  source = await startSourceStub(createSourceFixture(), SOURCE_TEST_KEY);
});

after(async () => {
  await source.close();
  await pool.end();
});

type Row = Record<string, unknown>;
const pick = <T extends Row>(row: T, keys: string[]): Row => Object.fromEntries(keys.map((k) => [k, row[k]]));
const byKey = <T extends Row>(rows: T[], key = "label") => new Map(rows.map((r) => [String(r[key]), r]));
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
const sumBy = (rows: Row[], key: string) => rows.reduce((a, r) => a + Number(r[key] ?? 0), 0);

type UnitLine = { unit: string | null; quantity: number; trips?: number; share?: number };
/** The fixture has one unit: the single «m³» line of a total, with its quantity (and share) spread next to the other figures. */
function flat<T extends { totals: UnitLine[] }>(row: T): Omit<T, "totals"> & { quantity: number; share?: number } {
  const { totals, ...rest } = row;
  assert.equal(totals.length, 1, "bir vahid gözlənilir");
  assert.equal(totals[0]!.unit, "m³");
  return { ...rest, quantity: totals[0]!.quantity, ...(totals[0]!.share === undefined ? {} : { share: totals[0]!.share }) };
}
const M3 = (quantity: number, trips: number) => [{ unit: "m³", quantity, trips }];

async function receiptIds(): Promise<Array<{ id: number; extId: string }>> {
  return db.select({ id: haulingReceiptsTable.id, extId: haulingReceiptsTable.extId }).from(haulingReceiptsTable).orderBy(asc(haulingReceiptsTable.extId));
}

async function total(table: typeof haulingReceiptsTable | typeof haulingShiftsTable | typeof haulingSyncRunsTable): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(table as typeof haulingReceiptsTable);
  return r?.n ?? 0;
}

// ---------------------------------------------------------------- reading

describe("Boşaltma məlumatının oxunması", () => {
  test("ilk oxunuş yeddi resursun hamısını saxlayır", async () => {
    const run = await read();
    assert.ok(run);
    assert.equal(run.status, "ok", run.error ?? undefined);
    assert.equal(run.error, null);
    assert.deepEqual(run.counts, EXPECTED_COUNTS);
    assert.equal(await total(haulingReceiptsTable), 24);
    assert.equal(await total(haulingShiftsTable), 5);
    assert.equal(await sync.sourceState(), "ok");

    // Seven GET requests, each with the key; receipts and catalogs without any parameter.
    assert.deepEqual([...source.paths()].sort(), ["/api/v1/axle-types", "/api/v1/goods-types", "/api/v1/points", "/api/v1/projects", "/api/v1/receipts", "/api/v1/shifts", "/api/v1/units"]);
    assert.ok(source.requests.every((r) => r.method === "GET" && r.authorized));
    for (const r of source.requests) if (r.path !== "/api/v1/shifts") assert.deepEqual(r.query, {}, r.path);
    // Shifts: the first read has no lower bound, reaches to tomorrow and asks for pages of 100.
    assert.deepEqual(source.requests.find((r) => r.path === "/api/v1/shifts")!.query, { to: addDays(bakuDateString(new Date()), 1), page: "1", pageSize: "100" });

    const ids = await receiptIds();
    assert.equal(new Set(ids.map((r) => r.extId)).size, 24);
  });

  test("təkrar oxunuş yeni çek yaratmır: eyni sətirlər yerində yenilənir", async () => {
    const before = await receiptIds();
    source.reset();
    const run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);
    assert.deepEqual(await receiptIds(), before);
    assert.equal(await total(haulingShiftsTable), 5);
    assert.equal(await total(haulingSyncRunsTable), 2);
    // Shifts are now asked from the oldest shift still held as open (S4, 10.03) — not from the beginning.
    assert.equal(source.requests.find((r) => r.path === "/api/v1/shifts")!.query["from"], "2026-03-10");
    assert.deepEqual(run?.counts, { ...EXPECTED_COUNTS, shifts: 3 });
  });

  test("sahələr olduğu kimi saxlanıb: vaxtlar Bakı vaxtı ilə, identifikatorlar bir formada", async () => {
    const one = async (extId: string) => (await db.select().from(haulingReceiptsTable).where(eq(haulingReceiptsTable.extId, extId)))[0]!;
    const r17 = await one("10017");
    assert.equal(r17.unloadedAt.toISOString(), "2026-03-10T19:59:00.000Z");
    assert.equal(r17.createdAtExt?.toISOString(), "2026-03-10T20:02:00.000Z", "qeydə alınma vaxtı ayrıca saxlanır");
    assert.equal(r17.unitName, "m³");
    assert.equal(r17.cardNo, "C-1004");
    assert.equal(r17.isCardless, false);
    assert.equal(r17.shiftExtId, String(SHIFT.s4));
    assert.equal(r17.shiftNo, 4);
    const r19 = await one("10019");
    assert.equal(r19.unloadedAt.toISOString(), "2026-03-10T20:30:00.000Z", "saat qurşağı olmayan vaxt Bakı vaxtıdır");
    const r15 = await one("10015");
    assert.deepEqual([r15.driverName, r15.isCardless, r15.cardNo, r15.peredokName, r15.printCount], [null, true, "KS-01", null, 0]);
    // Receipt 7 came with its ids and counters as text: it is the same point, shift and project as its neighbours.
    const r7 = await one("10007");
    assert.deepEqual([r7.pointExtId, r7.shiftExtId, r7.shiftNo, r7.projectExtId, r7.transportTypeExtId, r7.quantity, r7.tripNo, r7.printCount], ["2", "502", 2, "2", "1", 25, 1, 1]);
    const [s4] = await db.select().from(haulingShiftsTable).where(eq(haulingShiftsTable.extId, String(SHIFT.s4)));
    assert.deepEqual([s4!.status, s4!.endedAt, s4!.shiftDate, s4!.title, s4!.unloadCount], ["open", null, "2026-03-10", "Növbə 4", 4]);
    assert.equal(s4!.startedAt.toISOString(), "2026-03-10T16:00:00.000Z");
    assert.deepEqual(s4!.totals, [{ unit: "m³", quantity: 93 }]);
    // Nothing of the source's address is kept with a receipt.
    assert.ok(!JSON.stringify(r17).includes("dasinma.test"));

    const points = await queries.listPoints();
    const projects = await queries.listProjects();
    const types = await queries.listTransportTypes();
    localIds = {
      ada: points.find((p) => p.extId === String(POINT.ada))!.id,
      aypara: points.find((p) => p.extId === String(POINT.aypara))!.id,
      projectB: projects.find((p) => p.extId === String(PROJECT.b))!.id,
      zibil: types.find((t) => t.extId === String(TYPE.zibil))!.id,
    };
  });
});

// ---------------------------------------------------------------- overview

describe("Ümumi baxış", () => {
  test("dövr üzrə KPI-lar", async () => {
    const o = await queries.overview(PERIOD);
    assert.equal(o.dateFrom, PERIOD.dateFrom);
    assert.equal(o.dateTo, PERIOD.dateTo);
    assert.equal(o.trips, 24);
    assert.equal(o.vehicles, 7);
    assert.deepEqual(o.totals, M3(500, 24));
    assert.equal(o.missingReceipts, 0);
    assert.equal(o.cardlessTrips, 3);
    assert.equal(o.cardlessShare, 12.5);
    assert.equal(o.unprintedReceipts, 2);
    assert.equal(o.longOpenShifts, 1);
  });

  test("daşıma növü, məntəqə və günlər üzrə bölgü", async () => {
    const o = await queries.overview(PERIOD);
    const keys = ["label", "trips", "vehicles", "quantity", "share"];
    assert.deepEqual(o.byTransportType.map((r) => pick(flat(r), keys)), [
      { label: "Torpaq", trips: 21, vehicles: 7, quantity: 446, share: 89.2 },
      { label: "Zibil", trips: 3, vehicles: 1, quantity: 54, share: 10.8 },
    ]);
    assert.deepEqual(o.byPoint.map((r) => pick(flat(r), keys)), [
      { label: "Ada", trips: 16, vehicles: 6, quantity: 326, share: 65.2 },
      { label: "Aypara", trips: 8, vehicles: 5, quantity: 174, share: 34.8 },
    ]);
    assert.deepEqual(o.byDay, [
      { date: "2026-03-09", trips: 9, totals: M3(192, 9) },
      { date: "2026-03-10", trips: 8, totals: M3(159, 8) },
      { date: "2026-03-11", trips: 7, totals: M3(149, 7) },
    ]);
  });

  test("top maşınlar, sürücülər və layihələr", async () => {
    const o = await queries.overview(PERIOD);
    const vehicles = byKey(o.topVehicles.map(flat));
    assert.equal(vehicles.size, 7);
    assert.deepEqual(pick(vehicles.get("99-TS-101")!, ["trips", "quantity", "share", "sub"]), { trips: 5, quantity: 90, share: 18, sub: "Sürücü Bir" });
    assert.deepEqual(pick(vehicles.get("99-TS-104")!, ["trips", "quantity", "share", "sub"]), { trips: 5, quantity: 125, share: 25, sub: "Sürücü Dörd" });
    assert.deepEqual(pick(vehicles.get("10-BB-020")!, ["trips", "quantity", "share"]), { trips: 1, quantity: 12, share: 2.4 });
    assert.equal("sub" in vehicles.get("10-BB-020")!, false);

    const drivers = byKey(o.topDrivers.map(flat));
    assert.equal(drivers.size, 6);
    assert.deepEqual(pick(drivers.get("Sürücü Bir")!, ["trips", "vehicles", "quantity", "share"]), { trips: 7, vehicles: 2, quantity: 126, share: 25.2 });
    assert.deepEqual(pick(drivers.get("—")!, ["trips", "quantity", "share", "sub"]), { trips: 1, quantity: 12, share: 2.4, sub: "10-BB-020" });

    assert.deepEqual(o.topProjects.map((r) => pick(flat(r), ["label", "sub", "trips", "vehicles", "quantity", "share"])), [
      { label: "Layihə A", sub: "Torpaq", trips: 11, vehicles: 6, quantity: 203, share: 40.6 },
      { label: "Layihə B", sub: "Torpaq", trips: 10, vehicles: 3, quantity: 243, share: 48.6 },
      { label: "Zibil sahəsi", sub: "Zibil", trips: 3, vehicles: 1, quantity: 54, share: 10.8 },
    ]);
  });
});

// ---------------------------------------------------------------- period & filters

describe("Dövr sərhədləri (Bakı vaxtı) və filtrlər", () => {
  test("bir gün: 23:59 həmin günə, 00:00 növbəti günə düşür", async () => {
    const tue = await queries.overview({ dateFrom: "2026-03-10", dateTo: "2026-03-10" });
    assert.deepEqual(pick(flat(tue), ["trips", "quantity", "vehicles", "cardlessTrips"]), { trips: 8, quantity: 159, vehicles: 5, cardlessTrips: 1 });
    const wed = await queries.overview({ dateFrom: "2026-03-11", dateTo: "2026-03-11" });
    assert.deepEqual(pick(flat(wed), ["trips", "quantity", "vehicles", "cardlessTrips"]), { trips: 7, quantity: 149, vehicles: 6, cardlessTrips: 1 });
    const mon = await queries.overview({ dateFrom: "2026-03-09", dateTo: "2026-03-09" });
    assert.deepEqual(pick(flat(mon), ["trips", "quantity", "vehicles"]), { trips: 9, quantity: 192, vehicles: 6 });
    const none = await queries.overview({ dateFrom: "2026-03-08", dateTo: "2026-03-08" });
    // A day without receipts has no unit either: an empty list, not «0 m³».
    assert.deepEqual(pick(none, ["trips", "totals", "vehicles", "cardlessShare"]), { trips: 0, totals: [], vehicles: 0, cardlessShare: 0 });
  });

  test("tərs verilmiş tarixlər yerdəyişir, boş dövr bu günə düşür", async () => {
    const swapped = await queries.overview({ dateFrom: PERIOD.dateTo, dateTo: PERIOD.dateFrom });
    assert.equal(swapped.dateFrom, PERIOD.dateFrom);
    assert.equal(swapped.dateTo, PERIOD.dateTo);
    assert.equal(swapped.trips, 24);
    const today = bakuDateString(new Date());
    const dflt = await queries.overview({});
    assert.equal(dflt.dateFrom, today);
    assert.equal(dflt.dateTo, today);
    assert.equal(dflt.trips, 0);
    const bad = await queries.overview({ dateFrom: "10.03.2026", dateTo: "garbage" });
    assert.equal(bad.dateFrom, today);
  });

  test("məntəqə, layihə, daşıma növü və axtarış filtrləri", async () => {
    const aypara = await queries.overview({ ...PERIOD, pointId: localIds.aypara });
    assert.deepEqual(pick(flat(aypara), ["trips", "quantity", "vehicles"]), { trips: 8, quantity: 174, vehicles: 5 });
    const projectB = await queries.overview({ ...PERIOD, projectId: localIds.projectB });
    assert.deepEqual(pick(flat(projectB), ["trips", "quantity", "vehicles"]), { trips: 10, quantity: 243, vehicles: 3 });
    const zibil = await queries.overview({ ...PERIOD, transportTypeId: localIds.zibil });
    assert.deepEqual(pick(flat(zibil), ["trips", "quantity", "vehicles"]), { trips: 3, quantity: 54, vehicles: 1 });
    const zibilAtAypara = await queries.overview({ ...PERIOD, transportTypeId: localIds.zibil, pointId: localIds.aypara });
    assert.equal(zibilAtAypara.trips, 0);
    const card = await queries.overview({ ...PERIOD, q: "C-1004" });
    assert.deepEqual(pick(flat(card), ["trips", "quantity"]), { trips: 5, quantity: 125 });
    // The number of a point's cardless card finds the receipts made with it.
    assert.equal((await queries.overview({ ...PERIOD, q: "KS-01" })).trips, 2);
    const pointName = await queries.overview({ ...PERIOD, q: "aypara" });
    assert.equal(pointName.trips, 8);
    const unknown = await queries.overview({ ...PERIOD, pointId: 999_999 });
    assert.equal(unknown.trips, 0);
  });
});

// ---------------------------------------------------------------- detail reports

describe("Detallı hesabatlar", () => {
  const STD = ["label", "trips", "vehicles", "quantity", "share"];

  test("hər 11 növ bütün çekləri bölüşdürür (cəmlər 24 səfər / 500 m³)", async () => {
    assert.equal(queries.REPORT_KINDS.length, 11);
    for (const kind of queries.REPORT_KINDS) {
      const t = await queries.report(kind, PERIOD);
      assert.equal(t.kind, kind);
      assert.equal(t.title, queries.REPORT_TITLES[kind]);
      assert.deepEqual(t.units, ["m³"]);
      assert.equal(sumBy(t.rows, "trips"), 24, `${kind}: səfərlərin cəmi`);
      assert.equal(sumBy(t.rows, "quantity"), 500, `${kind}: miqdarın cəmi`);
      assert.equal(Math.round(sumBy(t.rows, "share") * 10) / 10, 100, `${kind}: payların cəmi`);
      assert.deepEqual(pick(t.totals, ["trips", "quantity", "vehicles", "share"]), { trips: 24, quantity: 500, vehicles: 7, share: 100 }, `${kind}: cəmi sətri`);
      for (const c of t.columns) assert.ok(c.key === "label" || t.rows.every((r) => c.key in r), `${kind}: «${c.key}» sütunu sətirlərdə yoxdur`);
    }
    await assert.rejects(queries.report("nonsense" as never, PERIOD), (e: unknown) => e instanceof sync.HaulingError && e.status === 400);
  });

  test("daşıma növü üzrə", async () => {
    const t = await queries.report("transport_type", PERIOD);
    assert.deepEqual(t.columns.map((c) => c.key), STD);
    assert.deepEqual(t.rows.map((r) => pick(r, STD)), [
      { label: "Torpaq", trips: 21, vehicles: 7, quantity: 446, share: 89.2 },
      { label: "Zibil", trips: 3, vehicles: 1, quantity: 54, share: 10.8 },
    ]);
  });

  test("rəhbərlik paneli və detallı hesabat: eyni material kateqoriyaları və reys başlığı", async () => {
    const options = { leadership: true };
    const compare = async (filters: Parameters<typeof queries.report>[1]) => {
      const panel = await queries.dashboard(filters, options);
      const detail = await queries.report("transport_type", filters, options);
      assert.equal(panel.unloads, detail.totals["trips"]);
      assert.equal(panel.vehicles, detail.totals["vehicles"]);
      assert.equal(panel.points.reduce((sum, p) => sum + p.unloads, 0), panel.unloads);
      assert.deepEqual(panel.totals.map(u => u.quantity), detail.units.map((_, i) => detail.totals[queries.unitKey("quantity", i)]));
      return { panel, detail };
    };
    const { detail: leader } = await compare({ ...PERIOD, transportType: "Torpaq" });
    assert.equal(leader.totals["trips"], 21);
    assert.equal(leader.columns.find(c => c.key === "trips")?.label, "Reys sayı");
    const ordinary = await queries.report("transport_type", PERIOD);
    assert.equal(ordinary.columns.find(c => c.key === "trips")?.label, "Boşaltma (səfər)");
    assert.equal(ordinary.totals["trips"], 24);
    assert.equal((await compare({ ...PERIOD, transportType: "Skala" })).panel.unloads, 0);
    // Dedicated test database only: temporarily represent fixture rows with
    // the actual source material names.
    const changed = await db.update(haulingOperationsTable).set({ transportTypeName: "Dəniz qumu" })
      .where(eq(haulingOperationsTable.transportTypeName, "Zibil")).returning({ id: haulingOperationsTable.id });
    try {
      assert.equal(changed.length, 3);
      const { panel, detail: sand } = await compare({ ...PERIOD, transportType: "Qum" });
      assert.equal(panel.unloads, 3);
      assert.deepEqual(panel.totals, M3(54, 3));
      assert.equal(sand.totals["trips"], 3);
      await compare({ ...PERIOD, transportType: "Qum", point: "Ada", project: "Zibil sahəsi" });
      await compare({ ...PERIOD, transportType: "Qum", point: "Aypara" });
      assert.equal((await queries.dashboard({ ...PERIOD, transportType: "Qum" })).unloads, 0);
      const both = await compare({ ...PERIOD, transportType: ["Qum", "Torpaq"], point: ["Ada", "Aypara"] });
      assert.equal(both.panel.unloads, 24);
      assert.equal(both.panel.points.length, 2);
      const one = await compare({ ...PERIOD, transportType: ["Qum", "Torpaq"], point: ["Aypara", "Unknown"] });
      assert.equal(one.panel.unloads, 8);
      assert.equal(one.panel.points.length, 1);
      assert.equal(sand.totals["quantity"], 54);
      assert.equal(sand.rows[0]?.["label"], "Dəniz qumu");
      assert.equal((await queries.report("transport_type", { ...PERIOD, transportType: "Qum" })).totals["trips"], 0);
      assert.equal((await queries.report("transport_type", { ...PERIOD, transportType: "Dəniz qumu" })).totals["trips"], 3);
      for (const row of changed) await db.update(haulingOperationsTable).set({ transportTypeName: "Skala" }).where(eq(haulingOperationsTable.id, row.id));
      assert.equal((await compare({ ...PERIOD, transportType: "Skala" })).panel.unloads, 3);
      assert.equal((await compare({ ...PERIOD, transportType: "Qum" })).panel.unloads, 0);
      assert.equal((await compare(PERIOD)).panel.unloads, 24);
    } finally {
      for (const row of changed) await db.update(haulingOperationsTable).set({ transportTypeName: "Zibil" }).where(eq(haulingOperationsTable.id, row.id));
    }
  });

  test("layihə üzrə", async () => {
    const t = await queries.report("project", PERIOD);
    assert.deepEqual(t.columns.map((c) => c.key), ["label", "type", "trips", "vehicles", "quantity", "share"]);
    assert.deepEqual(t.rows.map((r) => pick(r, ["label", "type", ...STD.slice(1)])), [
      { label: "Layihə A", type: "Torpaq", trips: 11, vehicles: 6, quantity: 203, share: 40.6 },
      { label: "Layihə B", type: "Torpaq", trips: 10, vehicles: 3, quantity: 243, share: 48.6 },
      { label: "Zibil sahəsi", type: "Zibil", trips: 3, vehicles: 1, quantity: 54, share: 10.8 },
    ]);
  });

  test("məntəqə üzrə", async () => {
    const t = await queries.report("point", PERIOD);
    assert.deepEqual(t.rows.map((r) => pick(r, STD)), [
      { label: "Ada", trips: 16, vehicles: 6, quantity: 326, share: 65.2 },
      { label: "Aypara", trips: 8, vehicles: 5, quantity: 174, share: 34.8 },
    ]);
  });

  test("növbə (kassa) üzrə — ilk/son çek vaxtı ilə", async () => {
    const t = await queries.report("shift", PERIOD);
    assert.deepEqual(t.columns.map((c) => c.key), ["shiftNo", "point", "operator", "first", "last", "trips", "vehicles", "quantity", "share"]);
    const rows = t.rows.map((r) => ({ ...pick(r, ["shiftExtId", "shiftNo", "point", "operator", "trips", "vehicles", "quantity", "share"]), first: iso(r["first"]), last: iso(r["last"]) }));
    assert.deepEqual(rows, [
      { shiftExtId: "501", shiftNo: 1, point: "Ada", operator: "Operator A", trips: 6, vehicles: 4, quantity: 124, share: 24.8, first: "2026-03-09T04:15:00.000Z", last: "2026-03-09T12:05:00.000Z" },
      { shiftExtId: "502", shiftNo: 2, point: "Aypara", operator: "Operator B", trips: 3, vehicles: 2, quantity: 68, share: 13.6, first: "2026-03-09T04:40:00.000Z", last: "2026-03-09T11:30:00.000Z" },
      { shiftExtId: "503", shiftNo: 3, point: "Ada", operator: "Operator A", trips: 6, vehicles: 4, quantity: 109, share: 21.8, first: "2026-03-10T04:05:00.000Z", last: "2026-03-10T14:30:00.000Z" },
      { shiftExtId: "504", shiftNo: 4, point: "Ada", operator: "Operator B", trips: 4, vehicles: 3, quantity: 93, share: 18.6, first: "2026-03-10T16:10:00.000Z", last: "2026-03-10T20:30:00.000Z" },
      { shiftExtId: "505", shiftNo: 5, point: "Aypara", operator: "Operator A", trips: 5, vehicles: 5, quantity: 106, share: 21.2, first: "2026-03-11T04:20:00.000Z", last: "2026-03-11T13:55:00.000Z" },
    ]);
  });

  test("operator üzrə", async () => {
    const t = await queries.report("operator", PERIOD);
    assert.deepEqual(t.rows.map((r) => pick(r, STD)), [
      { label: "Operator A", trips: 17, vehicles: 7, quantity: 339, share: 67.8 },
      { label: "Operator B", trips: 7, vehicles: 4, quantity: 161, share: 32.2 },
    ]);
  });

  test("saat üzrə — Bakı saatı ilə (23:59 → 23, 00:00 → 0)", async () => {
    const t = await queries.report("hour", PERIOD);
    assert.deepEqual(t.columns.map((c) => c.key), STD);
    assert.deepEqual(t.rows.map((r) => pick(r, ["hour", "label", "trips", "quantity"])), [
      { hour: 0, label: "00:00–01:00", trips: 2, quantity: 43 },
      { hour: 8, label: "08:00–09:00", trips: 4, quantity: 86 },
      { hour: 9, label: "09:00–10:00", trips: 3, quantity: 61 },
      { hour: 10, label: "10:00–11:00", trips: 2, quantity: 43 },
      { hour: 11, label: "11:00–12:00", trips: 2, quantity: 36 },
      { hour: 12, label: "12:00–13:00", trips: 1, quantity: 18 },
      { hour: 13, label: "13:00–14:00", trips: 2, quantity: 43 },
      { hour: 14, label: "14:00–15:00", trips: 1, quantity: 20 },
      { hour: 15, label: "15:00–16:00", trips: 2, quantity: 43 },
      { hour: 16, label: "16:00–17:00", trips: 1, quantity: 25 },
      { hour: 17, label: "17:00–18:00", trips: 1, quantity: 20 },
      { hour: 18, label: "18:00–19:00", trips: 1, quantity: 12 },
      { hour: 20, label: "20:00–21:00", trips: 1, quantity: 25 },
      { hour: 23, label: "23:00–00:00", trips: 1, quantity: 25 },
    ]);
    const h = byKey(t.rows, "hour");
    assert.deepEqual(pick(h.get("0")!, ["vehicles", "share"]), { vehicles: 2, share: 8.6 });
    assert.deepEqual(pick(h.get("8")!, ["vehicles", "share"]), { vehicles: 2, share: 17.2 });
    assert.deepEqual(pick(h.get("9")!, ["vehicles", "share"]), { vehicles: 3, share: 12.2 });
  });

  test("həftə günü üzrə", async () => {
    const t = await queries.report("weekday", PERIOD);
    assert.deepEqual(t.columns.map((c) => c.key), STD);
    assert.equal(t.columns[0]!.label, "Həftə günü");
    assert.deepEqual(t.rows.map((r) => pick(r, ["dow", ...STD])), [
      { dow: 1, label: "Bazar ertəsi", trips: 9, vehicles: 6, quantity: 192, share: 38.4 },
      { dow: 2, label: "Çərşənbə axşamı", trips: 8, vehicles: 5, quantity: 159, share: 31.8 },
      { dow: 3, label: "Çərşənbə", trips: 7, vehicles: 6, quantity: 149, share: 29.8 },
    ]);
  });

  test("maşın üzrə — sürücülər və orta səfər", async () => {
    const t = await queries.report("vehicle", PERIOD);
    assert.deepEqual(t.columns.map((c) => c.key), ["label", "drivers", "trips", "quantity", "share", "avg"]);
    const v = byKey(t.rows);
    assert.equal(v.size, 7);
    const keys = ["drivers", "trips", "quantity", "share", "avg"];
    assert.deepEqual(pick(v.get("99-TS-101")!, keys), { drivers: "Sürücü Bir", trips: 5, quantity: 90, share: 18, avg: 18 });
    assert.deepEqual(pick(v.get("99-TS-102")!, keys), { drivers: "Sürücü İki", trips: 5, quantity: 125, share: 25, avg: 25 });
    assert.deepEqual(pick(v.get("99-TS-104")!, keys), { drivers: "Sürücü Dörd", trips: 5, quantity: 125, share: 25, avg: 25 });
    assert.deepEqual(pick(v.get("99-TS-103")!, keys), { drivers: "Sürücü Üç", trips: 4, quantity: 72, share: 14.4, avg: 18 });
    assert.deepEqual(pick(v.get("10-AA-010")!, keys), { drivers: "Kartsız Sürücü", trips: 2, quantity: 40, share: 8, avg: 20 });
    assert.deepEqual(pick(v.get("99-TS-105")!, keys), { drivers: "Sürücü Bir", trips: 2, quantity: 36, share: 7.2, avg: 18 });
    assert.deepEqual(pick(v.get("10-BB-020")!, keys), { drivers: null, trips: 1, quantity: 12, share: 2.4, avg: 12 });
    // Most trips first; ties broken by quantity.
    assert.deepEqual(new Set(t.rows.slice(0, 2).map((r) => r["label"])), new Set(["99-TS-102", "99-TS-104"]));
    assert.equal(t.rows[2]!["label"], "99-TS-101");
    assert.equal(t.rows[6]!["label"], "10-BB-020");
    assert.deepEqual(pick(t.totals, ["trips", "quantity", "vehicles", "avg"]), { trips: 24, quantity: 500, vehicles: 7, avg: 20.83 });
  });

  test("sürücü üzrə — bir sürücü iki maşınla", async () => {
    const t = await queries.report("driver", PERIOD);
    assert.deepEqual(t.columns.map((c) => c.key), ["label", "plates", "trips", "quantity", "share", "avg"]);
    const d = byKey(t.rows);
    assert.equal(d.size, 6);
    assert.equal(t.rows[0]!["label"], "Sürücü Bir");
    assert.deepEqual(pick(d.get("Sürücü Bir")!, ["trips", "quantity", "share", "avg"]), { trips: 7, quantity: 126, share: 25.2, avg: 18 });
    assert.deepEqual(String(d.get("Sürücü Bir")!["plates"]).split(", ").sort(), ["99-TS-101", "99-TS-105"]);
    assert.deepEqual(pick(d.get("Sürücü Dörd")!, ["plates", "trips", "quantity", "share", "avg"]), { plates: "99-TS-104", trips: 5, quantity: 125, share: 25, avg: 25 });
    assert.deepEqual(pick(d.get("Kartsız Sürücü")!, ["plates", "trips", "quantity", "share", "avg"]), { plates: "10-AA-010", trips: 2, quantity: 40, share: 8, avg: 20 });
    assert.deepEqual(pick(d.get("—")!, ["plates", "trips", "quantity", "share", "avg"]), { plates: "10-BB-020", trips: 1, quantity: 12, share: 2.4, avg: 12 });
  });

  test("peredok üzrə — kartsız çeklər «—» sətrində", async () => {
    const t = await queries.report("peredok", PERIOD);
    assert.deepEqual(t.columns.map((c) => c.key), [...STD, "avg"]);
    assert.deepEqual(t.rows.map((r) => pick(r, [...STD, "avg"])), [
      { label: "Tək peredok", trips: 11, vehicles: 3, quantity: 198, share: 39.6, avg: 18 },
      { label: "Qoşa peredok", trips: 10, vehicles: 2, quantity: 250, share: 50, avg: 25 },
      { label: "—", trips: 3, vehicles: 2, quantity: 52, share: 10.4, avg: 17.33 },
    ]);
    assert.equal(t.totals["avg"], 20.83);
  });

  test("boşaltma tarixçəsi — günlər üzrə kartsız sayı ilə", async () => {
    const t = await queries.report("history", PERIOD);
    assert.deepEqual(t.columns.map((c) => c.key), ["date", "trips", "vehicles", "quantity", "cardless", "share"]);
    assert.deepEqual(t.rows.map((r) => pick(r, ["date", "trips", "vehicles", "quantity", "cardless", "share"])), [
      { date: "2026-03-09", trips: 9, vehicles: 6, quantity: 192, cardless: 1, share: 38.4 },
      { date: "2026-03-10", trips: 8, vehicles: 5, quantity: 159, cardless: 1, share: 31.8 },
      { date: "2026-03-11", trips: 7, vehicles: 6, quantity: 149, cardless: 1, share: 29.8 },
    ]);
    assert.equal(t.totals["cardless"], 3);
  });

  test("filtrlər hesabatlara da tətbiq olunur", async () => {
    const t = await queries.report("point", { ...PERIOD, projectId: localIds.projectB });
    assert.deepEqual(t.rows.map((r) => pick(r, STD)), [
      { label: "Ada", trips: 6, vehicles: 3, quantity: 143, share: 58.8 },
      { label: "Aypara", trips: 4, vehicles: 2, quantity: 100, share: 41.2 },
    ]);
    const day = await queries.report("hour", { dateFrom: "2026-03-10", dateTo: "2026-03-10" });
    assert.deepEqual(day.rows.map((r) => r["hour"]), [8, 9, 10, 13, 15, 18, 20, 23]);
  });
});

// ---------------------------------------------------------------- dashboard

describe("Panel", () => {
  test("məntəqələr üzrə 08:00–18:00 və 18:00–00:00 iş növbələri", async () => {
    const d = await queries.pointShiftActivity("2026-03-10", "2026-03-10");
    const ada = d.points.find(p => p.name === "Ada")!;
    const aypara = d.points.find(p => p.name === "Aypara")!;
    assert.deepEqual(ada.day, { trips: 5, totals: M3(97, 5) });
    assert.deepEqual(ada.night, { trips: 3, totals: M3(62, 3) });
    assert.deepEqual(ada.total, { trips: 8, totals: M3(159, 8) });
    assert.equal(ada.outside.trips, 0);
    assert.equal(ada.hourlyTrips.reduce((n, trips) => n + trips, 0), ada.total.trips);
    assert.equal(ada.hourlyTrips[8], 1);
    assert.equal(ada.hourlyTrips[18], 1);
    assert.ok(ada.hourlyTrips.slice(0, 8).every(trips => trips === 0));
    assert.equal(ada.lastRegistrationAt, "2026-03-10T19:59:00.000Z");
    assert.equal(aypara.lastRegistrationAt, null);
    assert.equal(aypara.total.trips, 0);
    assert.equal(ada.pointNo, 1);
    assert.equal(aypara.pointNo, 2);
    assert.equal(ada.open?.startedAt, "2026-03-10T16:00:00.000Z");
    assert.equal(aypara.open, null);
    const next = await queries.pointShiftActivity("2026-03-11", "2026-03-11");
    const nextAda = next.points.find(p => p.name === "Ada")!;
    const nextAypara = next.points.find(p => p.name === "Aypara")!;
    assert.deepEqual(nextAda.outside, { trips: 2, totals: M3(43, 2) });
    assert.equal(nextAda.total.trips, 0);
    assert.equal(nextAda.lastRegistrationAt, null);
    assert.equal(nextAypara.hourlyTrips.reduce((n, trips) => n + trips, 0), 5);
    assert.deepEqual(nextAypara.day, { trips: 5, totals: M3(106, 5) });
    assert.equal(nextAypara.night.trips, 0);
    const empty = await queries.pointShiftActivity("2026-03-07", "2026-03-07");
    assert.ok(empty.points.every(p => p.total.trips === 0));
  });
  test("məntəqə detalları: eyni növbə, tarix, məntəqə və səhifələmə", async () => {
    const dateFrom = "2026-03-10";
    const dateTo = dateFrom;
    const d = await queries.pointShiftActivity(dateFrom, dateTo);
    const ada = d.points.find(p => p.name === "Ada")!;
    for (const part of ["day", "night", "total"] as const) {
      const f = { pointKey: ada.key, part, dateFrom, dateTo };
      const first = await queries.pointShiftReceipts(f, 1, 2);
      assert.equal(first.trips, ada[part].trips);
      assert.deepEqual(first.totals, ada[part].totals);
      assert.equal(first.items.length, 2);
      const all = await queries.pointShiftReceipts(f, 1, 50);
      assert.equal(all.items.reduce((n, r) => n + r.trips, 0), ada[part].trips);
      assert.ok(all.items.every(r => r.pointName === "Ada"));
      const second = await queries.pointShiftReceipts(f, 2, 2);
      assert.ok(second.items.every(r => !first.items.some(x => x.id === r.id)));
    }
    const nextDay = { pointKey: ada.key, part: "total" as const, dateFrom: "2026-03-11", dateTo: "2026-03-11" };
    assert.equal((await queries.pointShiftReceipts(nextDay, 1, 50)).trips, 0, "00:00–08:00 does not belong to either reported shift");
    const open = await queries.pointShiftReceipts({ ...nextDay, part: "open", startedAt: new Date(ada.open!.startedAt) }, 1, 50, new Date("2026-03-11T12:00:00+04:00"));
    assert.equal(open.trips, 4);
    assert.deepEqual(open.totals, M3(93, 4));
    assert.ok(open.items.every(r => r.pointName === "Ada"));
    assert.equal((await queries.pointShiftReceipts({ ...nextDay, pointKey: "id:nonexistent" }, 1, 50)).total, 0);
  });

  test("məntəqə detalı: sütun filtrləri bütün nəticələrə və cəmlərə tətbiq olunur", async () => {
    const day = { dateFrom: "2026-03-10", dateTo: "2026-03-10" };
    const activity = await queries.pointShiftActivity(day.dateFrom, day.dateTo);
    const ada = activity.points.find(p => p.name === "Ada")!;
    const scope = { ...day, pointKey: ada.key, part: "day" as const };
    const columns = { filterQuantity: 18, filterTransportType: "Torpaq", filterSource: "live" as const };
    const filtered = await queries.pointShiftReceipts({ ...scope, columns }, 1, 1);
    assert.equal(filtered.total, 2);
    assert.equal(filtered.trips, 2);
    assert.deepEqual(filtered.totals, M3(36, 2));
    assert.equal(filtered.vehicles, 1);
    assert.equal(filtered.items.length, 1);
    const next = await queries.pointShiftReceipts({ ...scope, columns }, 2, 1);
    assert.equal(next.total, 2);
    assert.notEqual(next.items[0]!.id, filtered.items[0]!.id);
    const time = await queries.pointShiftReceipts({ ...scope, columns: { filterDate: day.dateFrom, filterTime: "08:05", filterPlate: "99ts101" } }, 1, 50);
    assert.equal(time.total, 1);
    assert.equal(time.trips, 1);
    const wrongTime = await queries.pointShiftReceipts({ ...scope, columns: { filterTime: "18:30" } }, 1, 50);
    assert.equal(wrongTime.total, 0);
    const night = await queries.pointShiftReceipts({ ...scope, part: "night", columns: { filterPrintCount: 0 } }, 1, 50);
    assert.equal(night.total, 1);
    assert.equal(night.trips, 1);
    assert.deepEqual(night.totals, M3(12, 1));
    assert.equal((await queries.pointShiftReceipts({ ...scope, columns: { filterPoint: "Aypara" } }, 1, 50)).total, 0);
    assert.deepEqual(queries.parsePointShiftColumnFilters({ filterPrintCount: "0", filterQuantity: "18,5", filterDriver: " Sürücü " }), { filterDriver: "Sürücü", filterQuantity: 18.5, filterPrintCount: 0 });
    for (const invalid of [{ filterTime: "24:00" }, { filterDate: "2026-02-30" }, { filterTrips: "-1" }, { filterSource: "unknown" }, { filterDriver: ["a", "b"] }]) {
      assert.equal(queries.parsePointShiftColumnFilters(invalid), null);
    }
  });

  test("rəhbərlik paneli: tarix aralığı və birləşdirilmiş filtrlər", async () => {
    const all = await queries.dashboard({ ...PERIOD });
    assert.equal(all.unloads, 24);
    assert.equal(all.vehicles, (await queries.overview(PERIOD)).vehicles);
    const empty = await queries.dashboard({ ...PERIOD, pointId: localIds.aypara, projectId: localIds.projectB, transportTypeId: localIds.zibil });
    assert.equal(empty.unloads, 0);
    assert.equal(empty.vehicles, 0);
    assert.equal(empty.points.length, 2);
    assert.ok(empty.points.every((p) => p.unloads === 0 && p.vehicles === 0 && p.totals.length === 0));
    const point = await queries.dashboard({ ...PERIOD, point: "Aypara" });
    assert.equal(point.unloads, 8);
    assert.equal(point.vehicles, 5);
    assert.equal(point.points.length, 1);
    assert.equal(point.points[0]!.name, "Aypara");
    assert.deepEqual(point.recentReceipts, []);
    const noDay = await queries.dashboard({ dateFrom: "2026-03-08", dateTo: "2026-03-08" });
    assert.equal(noDay.unloads, 0);
    assert.equal(noDay.vehicles, 0);
    assert.equal(noDay.points.length, 2);
    assert.ok(noDay.points.every((p) => p.unloads === 0 && p.vehicles === 0 && p.totals.length === 0));
    const closed = noDay.points.find((p) => p.name === "Aypara");
    assert.ok(closed);
    assert.equal(closed.openShiftNo, null);
    const selectedEmpty = await queries.dashboard({ dateFrom: "2026-03-08", dateTo: "2026-03-08", point: "Aypara" });
    assert.deepEqual(selectedEmpty.points.map((p) => p.name), ["Aypara"]);
    assert.equal(selectedEmpty.points[0]!.unloads, 0);
  });
  test("gün üzrə KPI-lar, məntəqələr və açıq növbə", async () => {
    const d = await queries.dashboard("2026-03-10");
    assert.deepEqual(pick(d, ["date", "unloads", "totals", "vehicles"]), { date: "2026-03-10", unloads: 8, totals: M3(159, 8), vehicles: 5 });
    assert.deepEqual(
      d.points.map((p) => ({ ...pick(p, ["name", "unloads", "totals", "vehicles", "openShiftNo", "operatorName"]), openShiftSince: p.openShiftSince?.toISOString() ?? null })),
      [
        { name: "Ada", unloads: 8, totals: M3(159, 8), vehicles: 5, openShiftNo: 4, operatorName: "Operator B", openShiftSince: "2026-03-10T16:00:00.000Z" },
        { name: "Aypara", unloads: 0, totals: [], vehicles: 0, openShiftNo: null, operatorName: null, openShiftSince: null },
      ],
      "deaktiv və çeksiz məntəqə panelə düşməməlidir",
    );
    assert.equal(d.recentReceipts.length, 20);
    assert.equal(d.recentReceipts[0]!.receiptNo, "2010024");
    assert.equal(d.recentReceipts[0]!.unloadedAt!.toISOString(), "2026-03-11T13:55:00.000Z");
  });

  test("gecə yarısından sonrakı çeklər növbəti günə aiddir", async () => {
    const d = await queries.dashboard("2026-03-11");
    assert.deepEqual(pick(d, ["unloads", "totals", "vehicles"]), { unloads: 7, totals: M3(149, 7), vehicles: 6 });
    assert.deepEqual(d.points.map((p) => pick(p, ["name", "unloads", "totals", "vehicles"])), [
      { name: "Ada", unloads: 2, totals: M3(43, 2), vehicles: 2 },
      { name: "Aypara", unloads: 5, totals: M3(106, 5), vehicles: 5 },
    ]);
    const empty = await queries.dashboard("2026-03-08");
    assert.deepEqual(pick(empty, ["unloads", "totals", "vehicles"]), { unloads: 0, totals: [], vehicles: 0 });
    assert.equal(empty.points.length, 2);
  });
});

// ---------------------------------------------------------------- lists

describe("Siyahılar və soraqçalar", () => {
  test("çeklər — səhifələmə və cəm", async () => {
    const page1 = await queries.listReceipts(PERIOD, 1, 10);
    assert.deepEqual(pick(page1, ["total", "totals", "page", "pageSize"]), { total: 24, totals: M3(500, 24), page: 1, pageSize: 10 });
    assert.equal(page1.items.length, 10);
    assert.equal(page1.items[0]!.receiptNo, "2010024");
    assert.equal(page1.items[0]!.unitName, "m³");
    const page3 = await queries.listReceipts(PERIOD, 3, 10);
    assert.equal(page3.items.length, 4);
    assert.equal(page3.items[3]!.receiptNo, "1010001");
    const all: string[] = [];
    await queries.iterateReceipts(PERIOD, (r) => all.push(r.extId!));
    assert.equal(all.length, 24);
    assert.equal(all[0], "10001");
    assert.equal(all[23], "10024");
  });

  test("filtr adları: bütün dövr, tarix sərhədləri və boş nəticə", async () => {
    const { listFilterNames } = await import("./operations/reviews");
    const expected = {
      points: ["Ada", "Aypara"],
      projects: ["Layihə A", "Layihə B", "Zibil sahəsi"].sort((a, b) => a.localeCompare(b, "az")),
      transportTypes: ["Torpaq", "Zibil"],
      contractors: [],
      namesById: {
        point: { "1": "Ada", "2": "Aypara" },
        project: { "1": "Layihə A", "2": "Layihə B", "3": "Zibil sahəsi" },
        transportType: { "1": "Torpaq", "2": "Zibil" },
      },
    };
    assert.deepEqual(await listFilterNames(), expected);
    assert.deepEqual(await listFilterNames(PERIOD), expected);
    assert.deepEqual(await listFilterNames({ dateFrom: PERIOD.dateFrom }), expected);
    assert.deepEqual(await listFilterNames({ dateTo: PERIOD.dateTo }), expected);
    assert.deepEqual(await listFilterNames({ dateFrom: "2000-01-01", dateTo: "2000-01-02" }), {
      points: [], projects: [], transportTypes: [], contractors: [],
      namesById: { point: {}, project: {}, transportType: {} },
    });
    const none = await queries.listReceipts({ ...PERIOD, pointId: 999_999 }, 1, 10);
    assert.deepEqual(pick(none, ["items", "total", "trips", "totals"]), { items: [], total: 0, trips: 0, totals: [] });
    const beyond = await queries.listReceipts(PERIOD, 100, 10);
    assert.deepEqual(pick(beyond, ["items", "total", "trips", "totals"]), { items: [], total: 24, trips: 24, totals: M3(500, 24) });
  });

  test("növbələr — öz rəqəmləri ilə", async () => {
    const separated = { dateFrom: "2026-03-09", dateTo: "2026-03-11", dateRanges: "2026-03-09:2026-03-09,2026-03-11:2026-03-11" };
    assert.equal((await queries.listShifts(separated, 1, 50)).total, 3);
    assert.equal((await queries.listReceipts(separated, 1, 50)).trips, 16);
    assert.equal((await queries.overview(separated)).trips, 16);
    assert.equal((await queries.report("history", separated)).totals.trips, 16);
    assert.equal((await queries.dashboard(separated)).unloads, 16);
    const shifts = await queries.listShifts(PERIOD, 1, 50);
    assert.equal(shifts.total, 5);
    const combined = await queries.listShifts({ ...PERIOD, status: ["open", "closed"], point: ["Aypara", "Ada"] }, 1, 50);
    assert.deepEqual(combined, shifts);
    assert.equal((await queries.listShifts({ ...PERIOD, status: ["open", "closed"], point: ["Aypara", "Unknown"] }, 1, 50)).total, 2);
    const open = await queries.listShifts({ ...PERIOD, status: "open" }, 1, 50);
    assert.deepEqual(open.items.map((s) => pick(s, ["extId", "shiftNo", "shiftDate", "title", "status", "unloadCount", "totals", "missingInSource"])), [
      { extId: "504", shiftNo: 4, shiftDate: "2026-03-10", title: "Növbə 4", status: "open", unloadCount: 4, totals: [{ unit: "m³", quantity: 93 }], missingInSource: false },
    ]);
    assert.equal((await queries.listShifts({ ...PERIOD, pointId: localIds.aypara }, 1, 50)).total, 2);
  });

  test("soraqçalar", async () => {
    const points = await queries.listPoints();
    assert.deepEqual(points.map((p) => [p.name, p.isActive]), [["Ada", true], ["Aypara", true], ["Köhnə məntəqə", false]]);
    const types = byKey(await queries.listTransportTypes(), "name");
    assert.deepEqual(pick(types.get("Zibil")!, ["pointNames", "allPoints", "unitName"]), { pointNames: ["Ada"], allPoints: false, unitName: "m³" });
    assert.deepEqual(pick(types.get("Torpaq")!, ["pointNames", "allPoints"]), { pointNames: [], allPoints: true });
    assert.deepEqual((await queries.listProjects()).map((p) => [p.name, p.transportTypeName]), [["Layihə A", "Torpaq"], ["Layihə B", "Torpaq"], ["Zibil sahəsi", "Zibil"]]);
    assert.deepEqual((await queries.listUnits()).map((u) => u.name), ["m³", "ton"]);
    assert.deepEqual((await queries.listPeredoks()).map((p) => [p.name, p.standardQuantity]), [["Qoşa peredok", 25], ["Tək peredok", 18]]);
    // The status wording is kept as it came next to what it means.
    assert.deepEqual(pick(points[2]!, ["status", "isActive", "missingInSource"]), { status: "inactive", isActive: false, missingInSource: false });
  });
});

// ---------------------------------------------------------------- excel

const captureXlsx = async (run: (res: Response) => Promise<void>): Promise<ExcelJS.Worksheet> => (await captureWorkbook(run)).worksheets[0]!;
const HEADER = { companyName: "SeaBreeze Construction", title: "Test", periodLabel: "09.03.2026 — 11.03.2026", generatedBy: "Test" };

describe("Excel ixracı", () => {
  test("hesabat faylı: başlıq, sətirlər və «Cəmi»", async () => {
    const table = await queries.report("transport_type", PERIOD);
    const ws = await captureXlsx((res) => excel.streamReportXlsx(res, { ...HEADER, title: table.title }, "test.xlsx", table));
    assert.equal(ws.rowCount, 8);
    assert.deepEqual(rowValues(ws, 5), ["Daşıma növü", "Boşaltma (səfər)", "Maşın", "Miqdar (m³)", "Pay"]);
    assert.deepEqual(rowValues(ws, 6), ["Torpaq", 21, 7, 446, 89.2]);
    assert.deepEqual(rowValues(ws, 7), ["Zibil", 3, 1, 54, 10.8]);
    assert.deepEqual(rowValues(ws, 8), ["Cəmi", 24, 7, 500, 100]);
  });

  test("tarixçə faylı günləri Bakı tarixi ilə yazır", async () => {
    const table = await queries.report("history", PERIOD);
    const ws = await captureXlsx((res) => excel.streamReportXlsx(res, { ...HEADER, title: table.title }, "test.xlsx", table));
    assert.deepEqual(rowValues(ws, 6), ["09.03.2026", 9, 6, 192, 1, 38.4]);
    assert.deepEqual(rowValues(ws, 8), ["11.03.2026", 7, 6, 149, 1, 29.8]);
    assert.deepEqual(rowValues(ws, 9), ["Cəmi", 24, 7, 500, 3, 100]);
  });

  test("çeklər faylı: 24 sətir, miqdarın cəmi 500", async () => {
    const ws = await captureXlsx((res) => excel.streamReceiptsXlsx(res, HEADER, "test.xlsx", (emit) => queries.iterateReceipts(PERIOD, emit)));
    assert.equal(ws.rowCount, 5 + 24);
    assert.deepEqual(rowValues(ws, 5), excel.RECEIPT_COLS.map((c) => c.header));
    assert.deepEqual(rowCells(ws, 6, 22), [
      "1010001", "09.03.2026", "08:15", "99-TS-101", "Sürücü Bir", null, "C-1001", "Xeyr", "Layihə A", "Torpaq", 18, "m³", 1, "Ada", 1, "Operator A",
      "Tək peredok", 1, "09.03.2026 08:15", "12.03.2026 09:00", null, null,
    ]);
    // Receipt 15: cardless, no driver, never printed — empty cells, nothing filled in.
    assert.deepEqual(rowCells(ws, 5 + 15, 22), [
      "1010015", "10.03.2026", "18:30", "10-BB-020", null, null, "KS-01", "Bəli", "Layihə A", "Torpaq", 12, "m³", 1, "Ada", 3, "Operator A",
      null, 0, null, "10.03.2026 18:30", null, null,
    ]);
    // Receipt 17: 23:59 Baku on 10.03 — not 19:59, not 11.03.
    assert.deepEqual(rowValues(ws, 5 + 17).slice(0, 4), ["1010017", "10.03.2026", "23:59", "99-TS-104"]);
    assert.deepEqual(rowValues(ws, 5 + 18).slice(0, 4), ["1010018", "11.03.2026", "00:00", "99-TS-104"]);
    let sum = 0;
    for (let n = 6; n <= 29; n++) sum += Number(ws.getRow(n).getCell(11).value);
    assert.equal(sum, 500);
  });
});

// ---------------------------------------------------------------- a second unit and changes (last: they alter the stored data)

describe("İkinci vahid və mənbədəki dəyişiklik", () => {
  test("təkrar çap yeni səfər yaratmır; bağlanan növbə yenilənir", async () => {
    const r6 = source.data.receipts.find((r) => r["id"] === 10_006)!;
    r6["printCount"] = 3;
    r6["lastPrintedAt"] = "2026-03-09T16:06:00+04:00";
    const s4 = source.data.shifts.find((s) => s["id"] === SHIFT.s4)!;
    s4["endedAt"] = "2026-03-11T08:00:00+04:00";
    s4["status"] = "closed";
    const before = await receiptIds();

    const run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);
    assert.deepEqual(await receiptIds(), before);
    const [row] = await db.select().from(haulingReceiptsTable).where(eq(haulingReceiptsTable.extId, "10006"));
    assert.equal(row!.printCount, 3);
    assert.equal(row!.lastPrintedAt?.toISOString(), "2026-03-09T12:06:00.000Z");
    const [shift] = await db.select().from(haulingShiftsTable).where(eq(haulingShiftsTable.extId, String(SHIFT.s4)));
    assert.equal(shift!.status, "closed");
    assert.equal(shift!.endedAt?.toISOString(), "2026-03-11T04:00:00.000Z");
    const o = await queries.overview(PERIOD);
    assert.deepEqual([o.trips, o.totals, o.unprintedReceipts, o.longOpenShifts], [24, M3(500, 24), 1, 0]);
  });

  test("başqa vahiddə olan miqdar «m³»-ə əlavə olunmur — hər vahid ayrıca cəmlənir", async () => {
    // Two more unloadings on 11.03 at Aypara, counted in tons, and one without any unit.
    const template = source.data.receipts.find((r) => r["id"] === 10_020)!;
    source.data.receipts.push(
      { ...template, id: 10_101, receiptNumber: "2010101", unloadedAt: "2026-03-11T18:10:00+04:00", createdAt: "2026-03-11T18:10:00+04:00", unit: "ton", quantity: 30, tripNumber: 2 },
      { ...template, id: 10_102, receiptNumber: "2010102", unloadedAt: "2026-03-11T18:40:00+04:00", createdAt: "2026-03-11T18:40:00+04:00", unit: "ton", quantity: "12.5", tripNumber: 3 },
      { ...template, id: 10_103, receiptNumber: "2010103", unloadedAt: "2026-03-11T19:00:00+04:00", createdAt: "2026-03-11T19:00:00+04:00", unit: null, quantity: 7, tripNumber: 4 },
    );
    const run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);

    // 24 + 3 trips; 500 m³ stays 500 m³, 30 + 12.5 = 42.5 ton, 7 without a unit. Never 549.5.
    const o = await queries.overview(PERIOD);
    assert.equal(o.trips, 27);
    assert.equal(o.vehicles, 7);
    assert.deepEqual(o.totals, [
      { unit: "m³", quantity: 500, trips: 24 },
      { unit: "ton", quantity: 42.5, trips: 2 },
      { unit: null, quantity: 7, trips: 1 },
    ]);
    assert.deepEqual(o.byDay[2], {
      date: "2026-03-11",
      trips: 10,
      totals: [
        { unit: "m³", quantity: 149, trips: 7 },
        { unit: "ton", quantity: 42.5, trips: 2 },
        { unit: null, quantity: 7, trips: 1 },
      ],
    });
    assert.deepEqual(o.byDay[0], { date: "2026-03-09", trips: 9, totals: M3(192, 9) });
    // Aypara: 174 m³ of the 500 (34.8 %) and all of the tons.
    assert.deepEqual(o.byPoint.find((p) => p.label === "Aypara")!.totals, [
      { unit: "m³", quantity: 174, trips: 8, share: 34.8 },
      { unit: "ton", quantity: 42.5, trips: 2, share: 100 },
      { unit: null, quantity: 7, trips: 1, share: 100 },
    ]);

    const t = await queries.report("point", PERIOD);
    assert.deepEqual(t.units, ["m³", "ton", null]);
    assert.deepEqual(t.columns.map((c) => [c.key, c.unit]), [
      ["label", undefined], ["trips", undefined], ["vehicles", undefined],
      ["quantity", "m³"], ["quantity_2", "ton"], ["quantity_3", null],
      ["share", "m³"], ["share_2", "ton"], ["share_3", null],
    ]);
    assert.deepEqual(t.rows.map((r) => pick(r, ["label", "trips", "quantity", "quantity_2", "quantity_3", "share", "share_2", "share_3"])), [
      { label: "Ada", trips: 16, quantity: 326, quantity_2: 0, quantity_3: 0, share: 65.2, share_2: 0, share_3: 0 },
      { label: "Aypara", trips: 11, quantity: 174, quantity_2: 42.5, quantity_3: 7, share: 34.8, share_2: 100, share_3: 100 },
    ]);
    assert.deepEqual(pick(t.totals, ["trips", "vehicles", "quantity", "quantity_2", "quantity_3"]), { trips: 27, vehicles: 7, quantity: 500, quantity_2: 42.5, quantity_3: 7 });

    const ws = await captureXlsx((res) => excel.streamReportXlsx(res, { ...HEADER, title: t.title }, "test.xlsx", t));
    assert.deepEqual(rowValues(ws, 5), ["Məntəqə", "Boşaltma (səfər)", "Maşın", "Miqdar (m³)", "Miqdar (ton)", "Miqdar (vahidsiz)", "Pay (m³)", "Pay (ton)", "Pay (vahidsiz)"]);
    assert.deepEqual(rowValues(ws, 7), ["Aypara", 11, 5, 174, 42.5, 7, 34.8, 100, 100]);
    assert.deepEqual(rowValues(ws, 8), ["Cəmi", 27, 7, 500, 42.5, 7, 100, 100, 100]);

    const list = await queries.listReceipts(PERIOD, 1, 5);
    assert.equal(list.total, 27);
    assert.deepEqual(list.totals, o.totals);
    const day = await queries.dashboard("2026-03-11");
    // One vehicle appears under three units. Count it once per point and
    // once in the dashboard, even when it also visited a different point.
    assert.equal(day.vehicles, 6);
    const point = day.points.find(p => p.name === "Aypara")!;
    assert.deepEqual([point.unloads, point.vehicles, point.totals], [8, 5, [
      { unit: "m³", quantity: 106, trips: 5 },
      { unit: "ton", quantity: 42.5, trips: 2 },
      { unit: null, quantity: 7, trips: 1 },
    ]]);
    assert.deepEqual([day.unloads, day.totals], [10, [{ unit: "m³", quantity: 149, trips: 7 }, { unit: "ton", quantity: 42.5, trips: 2 }, { unit: null, quantity: 7, trips: 1 }]]);
  });

  test("növbənin öz «çek sayı» çeklərin sayına əlavə olunmur", async () => {
    // The source says shift 5 had 50 receipts; the receipts themselves are what is counted.
    const s5 = source.data.shifts.find((s) => s["id"] === SHIFT.s5)!;
    s5["receiptCount"] = 50;
    s5["totals"] = [{ unit: "m³", quantity: 999 }];
    // Shift 5 is closed and three days old: only a full read reaches it again.
    await db.execute(sql`update hauling_integration set resources = resources - 'shifts'`);
    const run = await read();
    assert.equal(run?.status, "ok", run?.error ?? undefined);
    const shifts = await queries.listShifts({ ...PERIOD, pointId: localIds.aypara }, 1, 50);
    assert.deepEqual(shifts.items.map((s) => [s.extId, s.unloadCount, s.totals]), [
      ["505", 50, [{ unit: "m³", quantity: 999 }]],
      ["502", 3, [{ unit: "m³", quantity: 68 }]],
    ]);
    const o = await queries.overview(PERIOD);
    assert.equal(o.trips, 27);
    assert.deepEqual(o.totals[0], { unit: "m³", quantity: 500, trips: 24 });
    const t = await queries.report("shift", PERIOD);
    assert.deepEqual(pick(byKey(t.rows, "shiftExtId").get("505")!, ["trips", "quantity", "quantity_2"]), { trips: 8, quantity: 106, quantity_2: 42.5 });
  });
});
