/**
 * A small, fixed set of unloading data with hand-verified totals, in the
 * shapes of the source contract (`docs/ads-api/ADS_API_v1_OpenAPI.json`):
 * flat rows, ids and counters as numbers on most rows and as numeric strings
 * on some, a status wording on catalogs, shifts with their own `totals`.
 *
 * All times below are Baku local time (UTC+4). Period: Mon 09.03.2026 –
 * Wed 11.03.2026. Two receipts sit exactly on a Baku midnight boundary
 * (23:59 and 00:00) so a query that forgets the +4 h offset moves them to the
 * wrong day/hour. Receipt 19 carries its time without an offset — such a value
 * is Baku time. Receipts 1 and 17 were registered (`createdAt`) on a later day
 * than they were unloaded: every figure goes by `unloadedAt`.
 *
 *  #  date   time  point  shift op  plate       driver         card    type    project      qty trip print
 *  1  09.03  08:15 Ada    S1    A   99-TS-101   Sürücü Bir     C-1001  Torpaq  Layihə A     18  1    1
 *  2  09.03  09:30 Ada    S1    A   99-TS-102   Sürücü İki     C-1002  Torpaq  Layihə A     25  1    1
 *  3  09.03  10:45 Ada    S1    A   99-TS-101   Sürücü Bir     C-1001  Torpaq  Layihə B     18  2    1
 *  4  09.03  12:00 Ada    S1    A   99-TS-103   Sürücü Üç      C-1003  Zibil   Zibil sahəsi 18  1    1
 *  5  09.03  14:20 Ada    S1    A   10-AA-010   Kartsız Sürücü kartsız Torpaq  Layihə A     20  1    1
 *  6  09.03  16:05 Ada    S1    A   99-TS-102   Sürücü İki     C-1002  Torpaq  Layihə B     25  2    0
 *  7  09.03  08:40 Aypara S2    B   99-TS-104   Sürücü Dörd    C-1004  Torpaq  Layihə B     25  1    1
 *  8  09.03  11:10 Aypara S2    B   99-TS-105   Sürücü Bir     C-1005  Torpaq  Layihə A     18  1    1
 *  9  09.03  15:30 Aypara S2    B   99-TS-104   Sürücü Dörd    C-1004  Torpaq  Layihə B     25  2    1
 * 10  10.03  08:05 Ada    S3    A   99-TS-101   Sürücü Bir     C-1001  Torpaq  Layihə A     18  1    1
 * 11  10.03  09:00 Ada    S3    A   99-TS-103   Sürücü Üç      C-1003  Zibil   Zibil sahəsi 18  1    1
 * 12  10.03  10:30 Ada    S3    A   99-TS-102   Sürücü İki     C-1002  Torpaq  Layihə B     25  1    1
 * 13  10.03  13:00 Ada    S3    A   99-TS-101   Sürücü Bir     C-1001  Torpaq  Layihə A     18  2    1
 * 14  10.03  15:45 Ada    S3    A   99-TS-103   Sürücü Üç      C-1003  Zibil   Zibil sahəsi 18  2    1
 * 15  10.03  18:30 Ada    S3    A   10-BB-020   (yoxdur)       kartsız Torpaq  Layihə A     12  1    0
 * 16  10.03  20:10 Ada    S4    B   99-TS-102   Sürücü İki     C-1002  Torpaq  Layihə B     25  2    1
 * 17  10.03  23:59 Ada    S4    B   99-TS-104   Sürücü Dörd    C-1004  Torpaq  Layihə B     25  1    1
 * 18  11.03  00:00 Ada    S4    B   99-TS-104   Sürücü Dörd    C-1004  Torpaq  Layihə B     25  2    1
 * 19  11.03  00:30 Ada    S4    B   99-TS-101   Sürücü Bir     C-1001  Torpaq  Layihə A     18  3    1
 * 20  11.03  08:20 Aypara S5    A   99-TS-104   Sürücü Dörd    C-1004  Torpaq  Layihə B     25  1    1
 * 21  11.03  09:15 Aypara S5    A   99-TS-105   Sürücü Bir     C-1005  Torpaq  Layihə A     18  1    1
 * 22  11.03  11:00 Aypara S5    A   99-TS-103   Sürücü Üç      C-1003  Torpaq  Layihə A     18  1    1
 * 23  11.03  13:40 Aypara S5    A   99-TS-102   Sürücü İki     C-1002  Torpaq  Layihə B     25  1    1
 * 24  11.03  17:55 Aypara S5    A   10-AA-010   Kartsız Sürücü kartsız Torpaq  Layihə A     20  1    1
 *
 * Day totals: 09.03 → 9 trips / 192 / 6 vehicles; 10.03 → 8 / 159 / 5;
 * 11.03 → 7 / 149 / 6. Period: 24 trips, 500 (m³), 7 vehicles, 3 cardless,
 * 2 unprinted. Shifts S1–S3 and S5 are closed, S4 (night, Ada) is still open.
 * Cardless receipts carry the number of the point's cardless card (KS-01 at
 * Ada, KS-02 at Aypara) and no axle type.
 */

export const SOURCE_TEST_KEY = "test-dasinma-key-7Qx2";
/** The address the tests configure. Nothing listens there: the test transport maps it onto the local stub. */
export const SOURCE_TEST_ADDRESS = "https://dasinma.test/gate";

export const PERIOD = { dateFrom: "2026-03-09", dateTo: "2026-03-11" } as const;

export const POINT = { ada: 1, aypara: 2, old: 3 } as const;
export const TYPE = { torpaq: 1, zibil: 2 } as const;
export const PROJECT = { a: 1, b: 2, zibil: 3 } as const;
export const SHIFT = { s1: 501, s2: 502, s3: 503, s4: 504, s5: 505 } as const;

const POINT_NAME: Record<number, string> = { 1: "Ada", 2: "Aypara", 3: "Köhnə məntəqə" };
const TYPE_NAME: Record<number, string> = { 1: "Torpaq", 2: "Zibil" };
const PROJECT_NAME: Record<number, string> = { 1: "Layihə A", 2: "Layihə B", 3: "Zibil sahəsi" };
const CARDLESS_CARD: Record<number, { id: number; cardNumber: string }> = { 1: { id: 901, cardNumber: "KS-01" }, 2: { id: 902, cardNumber: "KS-02" } };

type CardKey = "c1" | "c2" | "c3" | "c4" | "c5";
const CARD: Record<CardKey, { id: number; cardNo: string; plate: string; driver: string; axle: 1 | 2 }> = {
  c1: { id: 101, cardNo: "C-1001", plate: "99-TS-101", driver: "Sürücü Bir", axle: 1 },
  c2: { id: 102, cardNo: "C-1002", plate: "99-TS-102", driver: "Sürücü İki", axle: 2 },
  c3: { id: 103, cardNo: "C-1003", plate: "99-TS-103", driver: "Sürücü Üç", axle: 1 },
  c4: { id: 104, cardNo: "C-1004", plate: "99-TS-104", driver: "Sürücü Dörd", axle: 2 },
  c5: { id: 105, cardNo: "C-1005", plate: "99-TS-105", driver: "Sürücü Bir", axle: 1 },
};
const AXLE_NAME: Record<1 | 2, string> = { 1: "Tək peredok", 2: "Qoşa peredok" };

const SHIFT_META: Record<number, { number: number; point: number; operator: string; date: string }> = {
  501: { number: 1, point: POINT.ada, operator: "Operator A", date: "2026-03-09" },
  502: { number: 2, point: POINT.aypara, operator: "Operator B", date: "2026-03-09" },
  503: { number: 3, point: POINT.ada, operator: "Operator A", date: "2026-03-10" },
  504: { number: 4, point: POINT.ada, operator: "Operator B", date: "2026-03-10" },
  505: { number: 5, point: POINT.aypara, operator: "Operator A", date: "2026-03-11" },
};

export type Raw = Record<string, unknown>;

export type SourceFixture = {
  points: Raw[];
  units: Raw[];
  transportTypes: Raw[];
  peredoks: Raw[];
  projects: Raw[];
  shifts: Raw[];
  receipts: Raw[];
};

type Who = CardKey | { plate: string; driver: string | null };

function receipt(
  n: number,
  unloadedAt: string,
  shiftId: number,
  who: Who,
  type: number,
  project: number,
  quantity: number,
  tripNumber: number,
  printCount: number,
  createdAt: string = unloadedAt,
): Raw {
  const meta = SHIFT_META[shiftId]!;
  const card = typeof who === "string" ? CARD[who] : null;
  const cardless = card ? null : CARDLESS_CARD[meta.point]!;
  return {
    id: 10_000 + n,
    receiptNumber: `${meta.point}${String(10_000 + n).padStart(6, "0")}`,
    unloadedAt,
    createdAt,
    pointId: meta.point,
    pointName: POINT_NAME[meta.point],
    shiftId,
    shiftNumber: meta.number,
    isCardless: !card,
    cardId: card ? card.id : null,
    cardlessCardId: cardless ? cardless.id : null,
    cardNumber: card ? card.cardNo : cardless!.cardNumber,
    plateNumber: card ? card.plate : (who as { plate: string }).plate,
    driverName: card ? card.driver : (who as { driver: string | null }).driver,
    driverPhone: null,
    axleTypeId: card ? card.axle : null,
    axleType: card ? AXLE_NAME[card.axle] : null,
    projectId: project,
    projectName: PROJECT_NAME[project],
    goodsTypeId: type,
    goodsType: TYPE_NAME[type],
    unit: "m³",
    quantity,
    tripNumber,
    printCount,
    lastPrintedAt: printCount > 0 ? unloadedAt : null,
    note: null,
    operator: meta.operator,
    // Never stored: it carries the address of the source.
    publicUrl: `https://dasinma.test/r/${10_000 + n}`,
  };
}

function shift(id: number, startedAt: string, endedAt: string | null, receiptCount: number, quantity: number): Raw {
  const meta = SHIFT_META[id]!;
  return {
    id,
    number: meta.number,
    date: meta.date,
    title: `Növbə ${meta.number}`,
    status: endedAt ? "closed" : "open",
    startedAt,
    endedAt,
    pointId: meta.point,
    pointName: POINT_NAME[meta.point],
    operator: meta.operator,
    receiptCount,
    totals: [{ unit: "m³", quantity }],
  };
}

/** The same value the way the source sometimes sends it: a number as its text. */
const asText = (row: Raw, ...keys: string[]): Raw => {
  for (const k of keys) if (typeof row[k] === "number") row[k] = String(row[k]);
  return row;
};

/** A fresh copy of the dataset (tests may mutate it between runs). */
export function createSourceFixture(): SourceFixture {
  const cardless010 = { plate: "10-AA-010", driver: "Kartsız Sürücü" };
  const cardless020 = { plate: "10-BB-020", driver: null };
  return {
    points: [
      { id: POINT.ada, name: "Ada", address: "Ada ünvanı", phone: "+994 50 000 00 01", status: "active" },
      { id: String(POINT.aypara), name: "Aypara", address: "Aypara ünvanı", phone: "+994 50 000 00 02", status: "active" },
      { id: POINT.old, name: "Köhnə məntəqə", address: null, phone: null, status: "inactive" },
    ],
    units: [
      { id: 1, name: "m³", status: "active" },
      { id: 2, name: "ton", status: "active" },
    ],
    transportTypes: [
      { id: TYPE.torpaq, name: "Torpaq", unitId: 1, unit: "m³", status: "active", allPoints: true, pointIds: [] },
      { id: TYPE.zibil, name: "Zibil", unitId: "1", unit: "m³", status: "active", allPoints: false, pointIds: [String(POINT.ada)] },
    ],
    peredoks: [
      { id: 1, name: "Tək peredok", quantity: 18, status: "active" },
      { id: 2, name: "Qoşa peredok", quantity: "25", status: "active" },
    ],
    projects: [
      { id: PROJECT.a, name: "Layihə A", goodsTypeId: TYPE.torpaq, status: "active" },
      { id: PROJECT.b, name: "Layihə B", goodsTypeId: String(TYPE.torpaq), status: "active" },
      { id: PROJECT.zibil, name: "Zibil sahəsi", goodsTypeId: TYPE.zibil, status: "active" },
    ],
    shifts: [
      shift(SHIFT.s1, "2026-03-09T08:00:00+04:00", "2026-03-09T20:00:00+04:00", 6, 124),
      asText(shift(SHIFT.s2, "2026-03-09T08:00:00+04:00", "2026-03-09T20:00:00+04:00", 3, 68), "id", "number", "pointId", "receiptCount"),
      shift(SHIFT.s3, "2026-03-10T08:00:00+04:00", "2026-03-10T20:00:00+04:00", 6, 109),
      shift(SHIFT.s4, "2026-03-10T20:00:00+04:00", null, 4, 93),
      shift(SHIFT.s5, "2026-03-11T08:00:00+04:00", "2026-03-11T20:00:00+04:00", 5, 106),
    ],
    receipts: [
      // Registered three days after the unloading — it still belongs to 09.03.
      receipt(1, "2026-03-09T08:15:00+04:00", SHIFT.s1, "c1", TYPE.torpaq, PROJECT.a, 18, 1, 1, "2026-03-12T09:00:00+04:00"),
      receipt(2, "2026-03-09T09:30:00+04:00", SHIFT.s1, "c2", TYPE.torpaq, PROJECT.a, 25, 1, 1),
      receipt(3, "2026-03-09T10:45:00+04:00", SHIFT.s1, "c1", TYPE.torpaq, PROJECT.b, 18, 2, 1),
      receipt(4, "2026-03-09T12:00:00+04:00", SHIFT.s1, "c3", TYPE.zibil, PROJECT.zibil, 18, 1, 1),
      receipt(5, "2026-03-09T14:20:00+04:00", SHIFT.s1, cardless010, TYPE.torpaq, PROJECT.a, 20, 1, 1),
      receipt(6, "2026-03-09T16:05:00+04:00", SHIFT.s1, "c2", TYPE.torpaq, PROJECT.b, 25, 2, 0),
      // Ids and counters as numeric strings: the same point, shift and project as on the other rows.
      asText(receipt(7, "2026-03-09T08:40:00+04:00", SHIFT.s2, "c4", TYPE.torpaq, PROJECT.b, 25, 1, 1), "id", "pointId", "shiftId", "shiftNumber", "projectId", "goodsTypeId", "cardId", "axleTypeId", "quantity", "tripNumber", "printCount"),
      receipt(8, "2026-03-09T11:10:00+04:00", SHIFT.s2, "c5", TYPE.torpaq, PROJECT.a, 18, 1, 1),
      asText(receipt(9, "2026-03-09T15:30:00+04:00", SHIFT.s2, "c4", TYPE.torpaq, PROJECT.b, 25, 2, 1), "pointId", "projectId", "quantity"),
      receipt(10, "2026-03-10T08:05:00+04:00", SHIFT.s3, "c1", TYPE.torpaq, PROJECT.a, 18, 1, 1),
      receipt(11, "2026-03-10T09:00:00+04:00", SHIFT.s3, "c3", TYPE.zibil, PROJECT.zibil, 18, 1, 1),
      receipt(12, "2026-03-10T10:30:00+04:00", SHIFT.s3, "c2", TYPE.torpaq, PROJECT.b, 25, 1, 1),
      receipt(13, "2026-03-10T13:00:00+04:00", SHIFT.s3, "c1", TYPE.torpaq, PROJECT.a, 18, 2, 1),
      receipt(14, "2026-03-10T15:45:00+04:00", SHIFT.s3, "c3", TYPE.zibil, PROJECT.zibil, 18, 2, 1),
      receipt(15, "2026-03-10T18:30:00+04:00", SHIFT.s3, cardless020, TYPE.torpaq, PROJECT.a, 12, 1, 0),
      receipt(16, "2026-03-10T20:10:00+04:00", SHIFT.s4, "c2", TYPE.torpaq, PROJECT.b, 25, 2, 1),
      // Baku midnight boundary: 23:59 belongs to 10.03 (though registered after midnight), 00:00 to 11.03.
      receipt(17, "2026-03-10T23:59:00+04:00", SHIFT.s4, "c4", TYPE.torpaq, PROJECT.b, 25, 1, 1, "2026-03-11T00:02:00+04:00"),
      receipt(18, "2026-03-11T00:00:00+04:00", SHIFT.s4, "c4", TYPE.torpaq, PROJECT.b, 25, 2, 1),
      // A time without an offset is Baku time.
      receipt(19, "2026-03-11T00:30:00", SHIFT.s4, "c1", TYPE.torpaq, PROJECT.a, 18, 3, 1),
      receipt(20, "2026-03-11T08:20:00+04:00", SHIFT.s5, "c4", TYPE.torpaq, PROJECT.b, 25, 1, 1),
      receipt(21, "2026-03-11T09:15:00+04:00", SHIFT.s5, "c5", TYPE.torpaq, PROJECT.a, 18, 1, 1),
      receipt(22, "2026-03-11T11:00:00+04:00", SHIFT.s5, "c3", TYPE.torpaq, PROJECT.a, 18, 1, 1),
      receipt(23, "2026-03-11T13:40:00+04:00", SHIFT.s5, "c2", TYPE.torpaq, PROJECT.b, 25, 1, 1),
      receipt(24, "2026-03-11T17:55:00+04:00", SHIFT.s5, cardless010, TYPE.torpaq, PROJECT.a, 20, 1, 1),
    ],
  };
}

/** A generated shift `n` (1-based) on `day`, for paging tests. */
export function syntheticShift(n: number, day: string): Raw {
  const id = 7_000 + n;
  return {
    id,
    number: id,
    date: day,
    title: `Növbə ${id}`,
    status: "closed",
    startedAt: `${day}T08:00:00+04:00`,
    endedAt: `${day}T20:00:00+04:00`,
    pointId: POINT.ada,
    pointName: "Ada",
    operator: "Operator A",
    receiptCount: 0,
    totals: [],
  };
}
