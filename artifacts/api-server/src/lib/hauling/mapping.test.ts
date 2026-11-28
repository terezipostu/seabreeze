/**
 * The only place that knows the shape of the source's answers
 * (`mapping.ts`), checked value by value against the contract in
 * `docs/ads-api/ADS_API_v1_OpenAPI.json`. No database.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  ContractError,
  RowError,
  SHIFT_PAGE_SIZE,
  SOURCE_KEY_HEADER,
  SOURCE_PATHS,
  activeFromStatus,
  asList,
  asShiftPage,
  bool,
  date,
  day,
  int,
  mapPeredok,
  mapPoint,
  mapProject,
  mapReceipt,
  mapShift,
  mapTransportType,
  mapUnit,
  num,
  shiftStatus,
  shiftsQuery,
  sourceHeaders,
  sourceId,
  str,
} from "./mapping";

describe("Mənbə müqaviləsi — sorğular", () => {
  test("yalnız yeddi ünvan, hamısı /api/v1 altında", () => {
    assert.deepEqual(Object.values(SOURCE_PATHS).sort(), [
      "/api/v1/axle-types",
      "/api/v1/goods-types",
      "/api/v1/points",
      "/api/v1/projects",
      "/api/v1/receipts",
      "/api/v1/shifts",
      "/api/v1/units",
    ]);
  });

  test("açar tək bir başlıqda gedir: X-Api-Key", () => {
    assert.equal(SOURCE_KEY_HEADER, "X-Api-Key");
    assert.deepEqual(sourceHeaders("k-123"), { Accept: "application/json", "X-Api-Key": "k-123" });
  });

  test("növbə səhifəsinin sorğusu: from/to, page, pageSize 100", () => {
    assert.equal(SHIFT_PAGE_SIZE, 100);
    assert.deepEqual(shiftsQuery({ from: "2026-03-09", to: "2026-03-12" }, 3), { from: "2026-03-09", to: "2026-03-12", page: "3", pageSize: "100" });
    assert.deepEqual(shiftsQuery({ from: null, to: "2026-03-12" }, 1), { to: "2026-03-12", page: "1", pageSize: "100" });
  });

  test("cavabın forması: çeklər və soraqçalar — siyahı, növbələr — səhifə obyekti", () => {
    assert.deepEqual(asList([1, 2]), [1, 2]);
    assert.throws(() => asList({ items: [1] }), ContractError);
    assert.throws(() => asList({ rows: [1] }), ContractError);
    assert.throws(() => asList("x"), ContractError);
    assert.throws(() => asList(null), ContractError);

    assert.deepEqual(asShiftPage({ total: 7, page: 1, pageSize: 100, rows: [{}] }), { total: 7, page: 1, pageSize: 100, rows: [{}] });
    assert.deepEqual(asShiftPage({ total: "7", page: "2", pageSize: "100", rows: [] }), { total: 7, page: 2, pageSize: 100, rows: [] });
    assert.equal(asShiftPage({ rows: [] }).total, null);
    assert.throws(() => asShiftPage([{}]), ContractError);
    assert.throws(() => asShiftPage({ total: 1, items: [] }), ContractError);
    assert.throws(() => asShiftPage(null), ContractError);
  });
});

describe("Mənbə müqaviləsi — dəyərlər", () => {
  test("sourceId(): rəqəm və rəqəm mətni eyni identifikatordur", () => {
    assert.equal(sourceId(7), "7");
    assert.equal(sourceId("7"), "7");
    assert.equal(sourceId(" 007 "), "7");
    assert.equal(sourceId("12345678901234567890"), "12345678901234567890");
    assert.equal(sourceId("A-7"), "A-7", "rəqəm olmayan mətn olduğu kimi qalır");
    assert.equal(sourceId(""), null);
    assert.equal(sourceId(null), null);
    assert.equal(sourceId(7.5), null);
    assert.equal(sourceId({ id: 7 }), null);
  });

  test("num() və int(): rəqəm mətni oxunur, başqa heç nə 0-a çevrilmir", () => {
    assert.equal(num(18), 18);
    assert.equal(num("25.5"), 25.5);
    assert.equal(num(" 25 "), 25);
    assert.equal(num("18,5"), null, "vergüllü yazılış müqavilədə yoxdur — təxmin edilmir");
    assert.equal(num(""), null);
    assert.equal(num("abc"), null);
    assert.equal(num(null), null);
    assert.equal(num(NaN), null);
    assert.equal(int("3"), 3);
    assert.equal(int(3.5), null);
    assert.equal(int("3.5"), null);
    assert.equal(int(3_000_000_000), null);
    assert.equal(int(null), null);
  });

  test("str() və bool(): olmayan dəyər null qalır", () => {
    assert.equal(str("  Ada "), "Ada");
    assert.equal(str(""), null);
    assert.equal(str("   "), null);
    assert.equal(str(null), null);
    assert.equal(str({ name: "m³" }), null);
    assert.equal(str(12), "12");
    assert.equal(bool(true), true);
    assert.equal(bool(false), false);
    assert.equal(bool("true"), null);
    assert.equal(bool(1), null);
    assert.equal(bool(undefined), null);
  });

  test("date(): saat qurşağı olmayan vaxt Bakı vaxtıdır", () => {
    assert.equal(date("2026-03-10T23:59:00+04:00")?.toISOString(), "2026-03-10T19:59:00.000Z");
    assert.equal(date("2026-03-10T19:59:00Z")?.toISOString(), "2026-03-10T19:59:00.000Z");
    assert.equal(date("2026-03-10T23:59:00")?.toISOString(), "2026-03-10T19:59:00.000Z");
    assert.equal(date("2026-03-10 23:59")?.toISOString(), "2026-03-10T19:59:00.000Z");
    assert.equal(date("2026-03-10T23:59:00.1234567+0400")?.toISOString(), "2026-03-10T19:59:00.123Z");
    assert.equal(date("10.03.2026 23:59"), null);
    assert.equal(date("2026-13-40T00:00:00"), null);
    assert.equal(date(""), null);
    assert.equal(date(null), null);
    assert.equal(date(1_773_172_740), null);
  });

  test("day(): təqvim günü", () => {
    assert.equal(day("2026-03-10"), "2026-03-10");
    assert.equal(day("2026-03-10T00:00:00"), "2026-03-10");
    assert.equal(day("2026-02-30"), null);
    assert.equal(day("10.03.2026"), null);
    assert.equal(day(null), null);
  });

  test("vəziyyət sözləri: tanınmayan yazılış haqqında heç nə fərz edilmir", () => {
    assert.equal(activeFromStatus("active"), true);
    assert.equal(activeFromStatus("Aktiv"), true);
    assert.equal(activeFromStatus("inactive"), false);
    assert.equal(activeFromStatus("DEAKTİV"), false);
    assert.equal(activeFromStatus("archived?"), null);
    assert.equal(activeFromStatus(null), null);
    assert.equal(shiftStatus("open", null), "open");
    assert.equal(shiftStatus("closed", null), "closed");
    assert.equal(shiftStatus("Bağlı", null), "closed");
    assert.equal(shiftStatus("AÇIQ", new Date()), "open");
    assert.equal(shiftStatus("BAĞLI", null), "closed");
    assert.equal(shiftStatus("???", null), "open");
    assert.equal(shiftStatus(null, new Date()), "closed");
  });
});

const RECEIPT = {
  id: "0010017",
  receiptNumber: 1010017,
  unloadedAt: "2026-03-10T23:59:00+04:00",
  createdAt: "2026-03-11T00:02:00+04:00",
  pointId: "1",
  pointName: "Ada",
  shiftId: 504,
  shiftNumber: "4",
  isCardless: false,
  cardId: 104,
  cardlessCardId: null,
  cardNumber: "C-1004",
  plateNumber: "99-TS-104",
  driverName: "Sürücü Dörd",
  driverPhone: "+994 55 100 00 04",
  axleTypeId: "2",
  axleType: "Qoşa peredok",
  projectId: 2,
  projectName: "Layihə B",
  goodsTypeId: 1,
  goodsType: "Torpaq",
  unit: "m³",
  quantity: "25.5",
  tripNumber: 1,
  printCount: "2",
  lastPrintedAt: "2026-03-11T00:05:00+04:00",
  note: "  yoxlanılıb ",
  operator: "Operator B",
  publicUrl: "https://example.invalid/r/10017",
};

describe("Mənbə müqaviləsi — çek", () => {
  test("bütün sahələr; beş ayrı fakt ayrı qalır", () => {
    const r = mapReceipt(RECEIPT);
    assert.deepEqual(r, {
      extId: "10017",
      receiptNo: "1010017",
      unloadedAt: new Date("2026-03-10T19:59:00.000Z"),
      createdAtExt: new Date("2026-03-10T20:02:00.000Z"),
      pointExtId: "1",
      pointName: "Ada",
      shiftExtId: "504",
      shiftNo: 4,
      isCardless: false,
      cardExtId: "104",
      cardlessCardExtId: null,
      cardNo: "C-1004",
      plateNumber: "99-TS-104",
      driverName: "Sürücü Dörd",
      driverPhone: "+994 55 100 00 04",
      peredokExtId: "2",
      peredokName: "Qoşa peredok",
      projectExtId: "2",
      projectName: "Layihə B",
      transportTypeExtId: "1",
      transportTypeName: "Torpaq",
      unitName: "m³",
      quantity: 25.5,
      tripNo: 1,
      printCount: 2,
      lastPrintedAt: new Date("2026-03-10T20:05:00.000Z"),
      note: "yoxlanılıb",
      operatorName: "Operator B",
    });
    // The receipt number, the trip number and the print count are three different numbers.
    assert.notEqual(r.receiptNo, String(r.tripNo));
    assert.notEqual(r.tripNo, r.printCount);
    assert.ok(!JSON.stringify(r).includes("example.invalid"), "«publicUrl» saxlanmır");
  });

  test("mətn kimi gələn çek nömrəsi olduğu kimi qalır (baş sıfırlar itmir)", () => {
    assert.equal(mapReceipt({ ...RECEIPT, receiptNumber: "0001234" }).receiptNo, "0001234");
  });

  test("null gələn ad və əlaqə null qalır — heç nə uydurulmur", () => {
    const r = mapReceipt({
      ...RECEIPT,
      pointName: null, plateNumber: null, driverName: null, driverPhone: null, axleTypeId: null, axleType: null,
      projectName: null, goodsType: null, unit: null, lastPrintedAt: null, note: null, operator: null, cardId: null,
    });
    assert.deepEqual(
      [r.pointName, r.plateNumber, r.driverName, r.driverPhone, r.peredokExtId, r.peredokName, r.projectName, r.transportTypeName, r.unitName, r.lastPrintedAt, r.note, r.operatorName, r.cardExtId],
      Array(13).fill(null),
    );
    // The ids the names belonged to are still there: the row can be linked later.
    assert.deepEqual([r.pointExtId, r.projectExtId, r.transportTypeExtId], ["1", "2", "1"]);
  });

  test("tanınmayan sətir rədd edilir; səbəbdə yalnız sahənin adı olur", () => {
    assert.throws(() => mapReceipt({ ...RECEIPT, id: null }), (e: unknown) => e instanceof RowError && e.message === "«id» yoxdur");
    assert.throws(() => mapReceipt({ ...RECEIPT, unloadedAt: "dünən" }), (e: unknown) => e instanceof RowError && e.message === "«unloadedAt» yoxdur");
    // «createdAt» is not a substitute for the unloading time.
    assert.throws(() => mapReceipt({ ...RECEIPT, unloadedAt: null }), RowError);
    assert.throws(() => mapReceipt({ ...RECEIPT, quantity: "çox" }), (e: unknown) => e instanceof RowError && e.message === "«quantity» yoxdur");
    assert.throws(() => mapReceipt("sətir"), RowError);
    assert.throws(() => mapReceipt(null), RowError);
  });
});

describe("Mənbə müqaviləsi — növbə və soraqçalar", () => {
  const SHIFT = {
    id: "504", number: "4", date: "2026-03-10", title: "Gecə növbəsi", status: "open", startedAt: "2026-03-10T20:00:00+04:00", endedAt: null,
    pointId: 1, pointName: "Ada", operator: "Operator B", receiptCount: "4",
    totals: [{ unit: "m³", quantity: 75 }, { unit: "ton", quantity: "12.5" }, { unit: "m³", quantity: "18" }, { unit: null, quantity: 3 }],
  };

  test("növbə: öz «çek sayı» və vahid üzrə cəmləri ilə", () => {
    assert.deepEqual(mapShift(SHIFT), {
      extId: "504",
      shiftNo: 4,
      shiftDate: "2026-03-10",
      title: "Gecə növbəsi",
      pointExtId: "1",
      pointName: "Ada",
      operatorName: "Operator B",
      startedAt: new Date("2026-03-10T16:00:00.000Z"),
      endedAt: null,
      statusText: "open",
      status: "open",
      unloadCount: 4,
      // Lines of one unit are added together; different units never are.
      totals: [{ unit: "m³", quantity: 93 }, { unit: "ton", quantity: 12.5 }, { unit: null, quantity: 3 }],
    });
    assert.equal(mapShift({ ...SHIFT, status: "closed", endedAt: "2026-03-11T08:00:00+04:00" }).status, "closed");
    assert.throws(() => mapShift({ ...SHIFT, startedAt: null }), RowError);
    assert.throws(() => mapShift({ ...SHIFT, totals: null }), RowError);
    assert.throws(() => mapShift({ ...SHIFT, totals: [{ unit: "m³", quantity: null }] }), RowError);
  });

  test("soraqçalar: ad null ola bilər, vəziyyət sözü olduğu kimi saxlanır", () => {
    assert.deepEqual(mapPoint({ id: 1, name: "Ada", address: null, phone: " +994 ", status: "active" }), { extId: "1", name: "Ada", phone: "+994", address: null, status: "active", isActive: true });
    assert.deepEqual(mapPoint({ id: "3", name: null, status: "arxiv" }), { extId: "3", name: null, phone: null, address: null, status: "arxiv", isActive: null });
    assert.deepEqual(mapUnit({ id: 2, name: "ton", status: "inactive" }), { extId: "2", name: "ton", status: "inactive", isActive: false });
    assert.deepEqual(mapTransportType({ id: 2, name: "Zibil", unitId: "1", unit: "m³", status: "active", allPoints: false, pointIds: [1, "1", "02", null] }), {
      extId: "2", name: "Zibil", unitExtId: "1", unitName: "m³", pointExtIds: ["1", "2"], allPoints: false, status: "active", isActive: true,
    });
    assert.deepEqual(mapPeredok({ id: 2, name: "Qoşa peredok", quantity: "25", status: "active" }), { extId: "2", name: "Qoşa peredok", standardQuantity: 25, status: "active", isActive: true });
    assert.equal(mapPeredok({ id: 2, name: "Qoşa peredok", quantity: null, status: "active" }).standardQuantity, null);
    assert.deepEqual(mapProject({ id: 5, name: "Layihə B", goodsTypeId: "1", status: "active" }), { extId: "5", name: "Layihə B", transportTypeExtId: "1", status: "active", isActive: true });
    assert.throws(() => mapPoint({ name: "adsız" }), RowError);
  });
});
