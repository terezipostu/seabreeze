/**
 * Daşınma — one haul known from three sources is counted once.
 *
 * Part 1 feeds the pure matcher (`./match`) with hand-built buckets.
 * Part 2 goes the whole way in a dedicated test database: receipts stored as
 * the live source gives them, two historical workbooks through the real
 * import, a contractor report through its real import — and after every step
 * the figures the screens show are compared with totals worked out by hand
 * below. Nothing here is taken from the output of the code.
 *
 * The data (March 2026, everything in «m³»):
 *
 *   Receipts          no      day    vehicle     project    point   quantity
 *     L1              Ç-1001  02.03  10-AA-001   Layihə A   Ada     20
 *     L2              Ç-1002  02.03  10-AA-001   Layihə A   Ada     20
 *     L3              Ç-1003  02.03  10-BB-002   Layihə B   Aypara  18
 *     L4              Ç-1010  09.03  10-GG-007   Layihə A   Ada     20
 *     L5              Ç-1011  09.03  10-GG-007   Layihə A   Ada     22
 *     → 5 operations · 5 trips · 100 m³
 *
 *   Workbook 1, sheet «Reyslər»                                            what it becomes
 *     2   02.03  Ç-1001  10 AA 001  Layihə A  Ada     20        same receipt as L1 — adds nothing
 *     3   02.03  —       10-AA-001  Layihə A  Ada     20        same content as L2 (L1 is taken) — adds nothing
 *     4   02.03  Ç-1003  10-BB-002  Layihə B  Aypara  19        number of L3, other quantity — waits
 *     5   02.03  Ç-2001  10-BB-002  Layihə B  Aypara  18        a number no receipt has — its own operation, though L3 reads the same
 *     6   03.03  Ç-1001  10-AA-001  Layihə A  Ada     20        the number of L1 on another day — its own operation
 *     7   04.03  —       10-CC-003  Layihə C  Ada     15        its own operation
 *     8   04.03  —       10-CC-003  Layihə C  Ada     15        the same again in one sheet — a second trip
 *     9   05.03  —       10-DD-004  Layihə C  Ada     45  ×3    its own operation of 3 trips
 *     10  CƏMİ                                        172       total row
 *   sheet «Aylıq cəm»:  «Mart 2026»  300  (sheet unit «m³») — a period total, no trips
 *     → + 5 operations (rows 5, 6, 7, 8, 9) · + 7 trips · + 113 m³  = 10 · 12 · 213 m³; 1 row waits
 *
 *   Contractor report «Demir MMC»                      what it becomes
 *     4   02.03  Layihə A  10-AA-001  2 trips  40      = L1 + L2 (2 · 40) — adds nothing
 *     5   02.03  Layihə B  10-BB-002  2 trips  36      = L3 + row 5 (2 · 36) — adds nothing
 *     6   04.03  Layihə C  10-CC-003  2 trips  31      rows 7 + 8 give 2 · 30 — waits
 *     7   06.03  Layihə D  10-EE-005  3 trips  54      nothing to compare with — its own operation
 *     → + 1 operation · + 3 trips · + 54 m³  = 11 · 15 · 267 m³; 2 rows wait
 *
 *   Decisions: workbook row 4 «same» → still 11 · 15 · 267; contractor line 6 «separate» → 12 · 17 · 298.
 *
 *   Workbook 2 (a period that overlaps workbook 1), sheet «Reyslər»
 *     2   04.03  —  10-CC-003  Layihə C  Ada     15        same content as row 7 of workbook 1 — adds nothing
 *     3   05.03  —  10-DD-004  Layihə C  Ada     45  ×3    same content as row 9 of workbook 1 — adds nothing
 *     4   07.03  —  10-FF-006  Layihə D  Aypara  12        its own operation
 *     5   09.03  —  10-GG-007  Layihə A  Ada     21        L4 has 20, L5 has 22 — waits, with two candidates
 *     → + 1 operation · + 1 trip · + 12 m³  = 13 · 18 · 310 m³; 1 row waits
 *
 *   Workbook 2 withdrawn → 12 · 17 · 298 again.
 *   Workbook 1 withdrawn too → receipts 5 · 5 · 100, contractor line 6 alone (2 · 31) and line 7 (3 · 54)
 *     = 7 · 10 · 185 m³; line 5 now finds only L3 (1 · 18) against its 2 · 36 — waits.
 *   Workbook 1 uploaded again → 12 · 17 · 298 and nothing waits: both decisions are still known.
 *
 * Part 3 — four cases of their own (April 2026, «m³»), after part 2 has left March with
 * receipt L3 at 19 m³, workbook 1, the contractor report and one row waiting (contractor line 5):
 *
 *   Receipts            L6  Ç-3001  06.04  20-AA-100  Layihə A  Ada  20
 *                       L7  Ç-3002  07.04  20-BB-200  Layihə A  Ada  20          → 2 · 2 · 40 m³
 *   «Demir MMC», April  row 4  06.04  Layihə A  20-AA-100  1 trip  20   = L6 — adds nothing
 *   «Polad MMC», April  row 4  06.04  Layihə A  20-AA-100  1 trip  20   the trip «Demir MMC» already reports — waits
 *     answered «same»: the trip is still one operation (2 · 2 · 40) and each contractor finds it under its own name (1 · 1 · 20)
 *     the same holds after a start that finds the trip as an older version stored it: one name as text and no list of
 *     contractors, or a list filled from that one name — only 06.04 is matched again, nothing else changes
 *   Workbook 3          row 2  07.04  —  20-BB-200  Layihə A  Ada  21   L7 has 20 — waits
 *     an answer sent for a comparison that has changed since it was listed (L7 at 200: 2 · 2 · 220) is refused; answered «same»
 *     L7 printed again → the answer holds. L7 becomes 200 → another comparison: the row waits again,
 *     April is 2 · 2 · 220. L7 back at 20 → the answer given for that comparison holds again.
 *   Totals workbook A   «Aprel 2026»  500                 counted
 *   Totals workbook B   «Aprel 2026»  500, «May 2026» 640   April repeats A's line — kept once; May counted
 *     A withdrawn → B's April line is the one counted. A uploaded again → now A's line is the repeat.
 *
 *   The one-time clean start removes the receipts and leaves the Daşınma workbooks as they are:
 *     March: workbook rows 2–9 (8 operations · 10 trips · 172 m³) — contractor line 4 (2 · 40) equals rows 2 + 3,
 *       line 5 (2 · 36) finds rows 4 + 5 (2 · 37) and waits, line 6 (2 · 31) is still «separate» from rows 7 + 8,
 *       line 7 (3 · 54) is its own → 10 · 15 · 257 m³; «Mart 2026» 300 is still there.
 *     April: «Demir MMC» line alone (1 · 20), «Polad MMC» line waits beside it, workbook 3 row 2 alone (1 · 21)
 *       → 2 · 2 · 41 m³; two rows wait in all.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { captureXlsx } from "../../../test/xlsx";
import {
  resolveBucket,
  type BucketInput,
  type ContractorSource,
  type DecisionLookup,
  type ExcelSource,
  type LiveSource,
} from "./match";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "operations" });
process.env["LOG_LEVEL"] ??= "silent";

const { db, pool, usersTable, activityLogTable, haulingReceiptsTable, haulingOperationsTable, haulingOperationSourcesTable, haulingMatchDecisionsTable } =
  await import("@workspace/db");
const { and, asc, count, eq } = await import("drizzle-orm");
const imports = await import("../../imports");
const { HttpError } = await import("../../http-error");
const { HaulingError } = await import("../sync");
const queries = await import("../queries");
const contractors = await import("../contractor-reports");
const resolve = await import("./resolve");
const reviews = await import("./reviews");
const { withdrawHaulingSession } = await import("../history/process");

type User = typeof usersTable.$inferSelect;
let admin: User;
let superAdmin: User;

before(async () => {
  const rows = await db
    .insert(usersTable)
    .values([
      { username: "op-admin", fullName: "Test Admin", role: "admin", passwordHash: "test-only" },
      { username: "op-super", fullName: "Test Super", role: "super_admin", passwordHash: "test-only" },
    ])
    .returning();
  admin = rows[0]!;
  superAdmin = rows[1]!;
});

after(async () => {
  await pool.end();
});

// ================================================================ part 1 — the matcher

const none: DecisionLookup = () => undefined;

const live = (id: number, receiptNo: string | null, quantity: number, over: Partial<LiveSource> = {}): LiveSource => ({
  kind: "live", id, key: `l:${id}`, receiptNo, project: "Layihə A", point: "Ada", quantity, unit: "m³", ...over,
});
const excel = (id: number, sheetId: number, rowNo: number, receiptNo: string | null, quantity: number, over: Partial<ExcelSource> = {}): ExcelSource => ({
  kind: "excel", id, key: `x:${sheetId}:${rowNo}`, sheetId, order: [sheetId, 1, rowNo], receiptNo, project: "Layihə A", point: "Ada", quantity, unit: "m³", trips: 1, ...over,
});
const line = (id: number, fileId: number, contractor: string, trips: number, volume: number, over: Partial<ContractorSource> = {}): ContractorSource => ({
  kind: "contractor", id, key: `c:${fileId}:${id}`, fileId, sheetName: "Hesabat", rowNo: id, contractor, project: "Layihə A", fromPlace: null, toPlace: null, trips, volume, ...over,
});
const bucket = (b: Partial<BucketInput>): BucketInput => ({ plate: "10AA001", live: [], excel: [], contractor: [], ...b });

/** What a bucket became, in a form that is easy to write by hand: operations as lists of source keys, reviews, verdicts. */
function shape(input: BucketInput, decisions: DecisionLookup = none) {
  const r = resolveBucket(input, decisions);
  return {
    operations: r.operations.map((o) => o.sources.map((s) => s.key).join(" + ")).sort(),
    reviews: r.reviews.map((v) => `${v.source.key} ${v.reasonCode} ${v.mode} [${v.candidates.map((c) => c.key).join(", ")}]`).sort(),
    verdicts: Object.fromEntries([...r.verdicts].map(([k, v]) => [k, `${v.outcome}/${v.code}`]).sort()),
  };
}

describe("uyğunlaşdırma qaydaları", () => {
  test("eyni vərəqin iki eyni sətri iki reysdir — bir-biri ilə birləşdirilmir", () => {
    assert.deepEqual(shape(bucket({ excel: [excel(1, 7, 2, null, 15), excel(2, 7, 3, null, 15)] })), {
      operations: ["x:7:2", "x:7:3"],
      reviews: [],
      verdicts: { "x:7:2": "record/own_operation", "x:7:3": "record/own_operation" },
    });
  });

  test("iki vərəqin eyni sətirləri bir-bir cütləşir: artıq qalan sətir ayrıca əməliyyatdır", () => {
    // sheet 7 has two trips of 15, sheet 8 has three: two of them are the same trips, the third is new
    const input = bucket({
      excel: [excel(1, 7, 2, null, 15), excel(2, 7, 3, null, 15), excel(3, 8, 2, null, 15), excel(4, 8, 3, null, 15), excel(5, 8, 4, null, 15)],
    });
    assert.deepEqual(shape(input), {
      operations: ["x:7:2 + x:8:2", "x:7:3 + x:8:3", "x:8:4"],
      reviews: [],
      verdicts: {
        "x:7:2": "record/own_operation",
        "x:7:3": "record/own_operation",
        "x:8:2": "duplicate/same_content",
        "x:8:3": "duplicate/same_content",
        "x:8:4": "record/own_operation",
      },
    });
  });

  test("çek nömrəsi vərəqdə təkrarlanırsa ikinci sətir yoxlamaya düşür", () => {
    const input = bucket({ live: [live(1, "Ç-1", 20)], excel: [excel(1, 7, 2, "Ç-1", 20), excel(2, 7, 3, "ç - 1", 20)] });
    assert.deepEqual(shape(input), {
      operations: ["l:1 + x:7:2"],
      reviews: ["x:7:3 receipt_repeats one_of [l:1]"],
      verdicts: { "x:7:2": "duplicate/same_receipt", "x:7:3": "review/receipt_repeats" },
    });
  });

  test("eyni çek nömrəsini iki əməliyyat daşıyırsa sətir yoxlamaya düşür", () => {
    const input = bucket({ live: [live(1, "Ç-1", 20), live(2, "Ç-1", 20)], excel: [excel(1, 7, 2, "Ç-1", 20)] });
    assert.deepEqual(shape(input), {
      operations: ["l:1", "l:2"],
      reviews: ["x:7:2 receipt_several one_of [l:1, l:2]"],
      verdicts: { "x:7:2": "review/receipt_several" },
    });
  });

  test("maşın nömrəsi olmayan sətir məzmuna görə birləşdirilmir", () => {
    const input = bucket({ plate: "", live: [live(1, null, 20)], excel: [excel(1, 7, 2, null, 20), excel(2, 7, 3, null, 33)] });
    assert.deepEqual(shape(input), {
      operations: ["l:1", "x:7:3"],
      reviews: ["x:7:2 no_plate one_of [l:1]"],
      verdicts: { "x:7:2": "review/no_plate", "x:7:3": "record/own_operation" },
    });
  });

  test("yazılışı fərqli olan layihə adı eyni sayılmır", () => {
    // «Layihə A» and «Layihe A» are two names: the row is not the receipt, so it waits beside it
    const input = bucket({ live: [live(1, null, 20)], excel: [excel(1, 7, 2, null, 20, { project: "Layihe A" })] });
    assert.deepEqual(shape(input), {
      operations: ["l:1"],
      reviews: ["x:7:2 figures_differ one_of [l:1]"],
      verdicts: { "x:7:2": "review/figures_differ" },
    });
  });

  test("podratçı sətirləri: hər sətir öz layihəsinin əməliyyatına bağlanır", () => {
    const input = bucket({
      live: [live(1, "Ç-1", 20), live(2, "Ç-2", 18, { project: "Layihə B" })],
      contractor: [line(1, 3, "Demir MMC", 1, 20), line(2, 3, "Demir MMC", 1, 18, { project: "Layihə B" })],
    });
    assert.deepEqual(shape(input), {
      operations: ["c:3:1 + l:1", "c:3:2 + l:2"],
      reviews: [],
      verdicts: { "c:3:1": "duplicate/within_totals", "c:3:2": "duplicate/within_totals" },
    });
  });

  test("podratçı sətri: vahid kub metr deyilsə həcm tutuşdurulmur", () => {
    const input = bucket({ live: [live(1, "Ç-1", 20, { unit: "ton" })], contractor: [line(1, 3, "Demir MMC", 1, 20)] });
    assert.deepEqual(shape(input), {
      operations: ["l:1"],
      reviews: ["c:3:1 unit_differs all [l:1]"],
      verdicts: { "c:3:1": "review/unit_differs" },
    });
  });

  test("eyni podratçının başqa faylındakı eyni sətir bir dəfə sayılır; başqa podratçı və fərqli rəqəm yoxlamaya düşür", () => {
    const first = line(1, 3, "Demir MMC", 2, 40);
    assert.deepEqual(shape(bucket({ contractor: [first, line(2, 4, "Demir MMC", 2, 40)] })), {
      operations: ["c:3:1 + c:4:2"],
      reviews: [],
      verdicts: { "c:3:1": "record/own_operation", "c:4:2": "duplicate/same_contractor_row" },
    });
    assert.deepEqual(shape(bucket({ contractor: [first, line(2, 4, "Polad MMC", 2, 40)] })).reviews, ["c:4:2 other_contractor one_of [c:3:1]"]);
    assert.deepEqual(shape(bucket({ contractor: [first, line(2, 4, "Demir MMC", 2, 41)] })).reviews, ["c:4:2 contractor_figures_differ one_of [c:3:1]"]);
  });

  test("saxlanmış qərar tətbiq olunur və giriş sırası nəticəni dəyişmir", () => {
    const rows = [live(1, null, 20), live(2, null, 22)];
    const doubtful = excel(1, 7, 2, null, 21);
    const input = bucket({ live: rows, excel: [doubtful] });
    const open = resolveBucket(input, none);
    assert.deepEqual(shape(input).reviews, ["x:7:2 figures_differ one_of [l:1, l:2]"]);
    const hash = open.reviews[0]!.hash;
    const decided = (decision: "same" | "separate", targetKey: string | null): DecisionLookup => (key, h) =>
      key === "x:7:2" && h === hash ? { decision, targetKey } : undefined;

    assert.deepEqual(shape(input, decided("separate", null)), {
      operations: ["l:1", "l:2", "x:7:2"],
      reviews: [],
      verdicts: { "x:7:2": "record/decided_separate" },
    });
    assert.deepEqual(shape(input, decided("same", "l:2")), {
      operations: ["l:1", "l:2 + x:7:2"],
      reviews: [],
      verdicts: { "x:7:2": "duplicate/decided_same" },
    });
    // «same» without saying which of the two: nothing is guessed, the row keeps waiting
    assert.deepEqual(shape(input, decided("same", null)).reviews, ["x:7:2 figures_differ one_of [l:1, l:2]"]);
    // the same sources given in another order
    assert.deepEqual(shape(bucket({ live: [...rows].reverse(), excel: [doubtful] }), decided("same", "l:2")), shape(input, decided("same", "l:2")));
    assert.equal(resolveBucket(bucket({ live: [...rows].reverse(), excel: [doubtful] }), none).reviews[0]!.hash, hash);
  });

  test("iki podratçı bir reysi qərarsız bölüşmür — reys çekdən və ya tarixi sətirdən gəlsə də", () => {
    // one receipt of 1 trip · 20 m³; «Demir MMC» (file 3) and «Polad MMC» (file 4) each report 1 trip · 20 m³ for that vehicle and day
    const demir = line(1, 3, "Demir MMC", 1, 20);
    const polad = line(2, 4, "Polad MMC", 1, 20);
    const input = bucket({ live: [live(1, null, 20)], contractor: [demir, polad] });
    assert.deepEqual(shape(input), {
      operations: ["c:3:1 + l:1"],
      reviews: ["c:4:2 other_contractor all [l:1]"],
      verdicts: { "c:3:1": "duplicate/within_totals", "c:4:2": "review/other_contractor" },
    });
    // the files given in the other order: the answer is the same
    assert.deepEqual(shape(bucket({ live: [live(1, null, 20)], contractor: [polad, demir] })), shape(input));
    // the trip known from a workbook row instead of a receipt
    assert.deepEqual(shape(bucket({ excel: [excel(1, 7, 2, null, 20)], contractor: [demir, polad] })).reviews, ["c:4:2 other_contractor all [x:7:2]"]);
    // the same contractor in a second file is no dispute
    assert.deepEqual(shape(bucket({ live: [live(1, null, 20)], contractor: [demir, line(2, 4, "Demir MMC", 1, 20)] })), {
      operations: ["c:3:1 + c:4:2 + l:1"],
      reviews: [],
      verdicts: { "c:3:1": "duplicate/within_totals", "c:4:2": "duplicate/within_totals" },
    });

    const hash = resolveBucket(input, none).reviews[0]!.hash;
    const decided = (decision: "same" | "separate"): DecisionLookup => (key, h) => (key === "c:4:2" && h === hash ? { decision, targetKey: null } : undefined);
    assert.deepEqual(shape(input, decided("same")), {
      operations: ["c:3:1 + c:4:2 + l:1"],
      reviews: [],
      verdicts: { "c:3:1": "duplicate/within_totals", "c:4:2": "duplicate/decided_same" },
    });
    assert.deepEqual(shape(input, decided("separate")).operations, ["c:3:1 + l:1", "c:4:2"]);
  });

  test("qərar verildiyi müqayisəyə aiddir: iki tərəfdən birinin rəqəmi dəyişəndə sətir yenidən soruşulur", () => {
    const asked = (liveOver: Partial<LiveSource> = {}, excelOver: Partial<ExcelSource> = {}) =>
      bucket({ live: [live(1, null, 20, liveOver)], excel: [excel(1, 7, 2, null, 21, excelOver)] });
    const hashOf = (input: BucketInput) => {
      const r = resolveBucket(input, none);
      assert.deepEqual(r.reviews.map((v) => `${v.source.key} ${v.reasonCode}`), ["x:7:2 figures_differ"]);
      return r.reviews[0]!.hash;
    };
    const hash = hashOf(asked());
    assert.match(hash, /^v2:[0-9a-f]{40}$/);
    assert.equal(hashOf(asked()), hash, "eyni müqayisə — eyni barmaq izi");
    assert.equal(hashOf(asked({ project: "  layihə a " })), hash, "yalnız boşluq və hərf ölçüsü fərqi yeni müqayisə deyil");

    const changed: [string, BucketInput][] = [
      ["çekin miqdarı", asked({ quantity: 200 })],
      ["çekin vahidi", asked({ unit: "ton" })],
      ["çekin məntəqəsi", asked({ point: "Aypara" })],
      ["çekin layihəsi", asked({ project: "Layihə B" })],
      ["çekin nömrəsi", asked({ receiptNo: "Ç-9" })],
      ["sətrin miqdarı", asked({}, { quantity: 23 })],
      ["sətrin reys sayı", asked({}, { trips: 2 })],
    ];
    const answered: DecisionLookup = (key, h) => (key === "x:7:2" && h === hash ? { decision: "same", targetKey: "l:1" } : undefined);
    assert.deepEqual(shape(asked(), answered).verdicts, { "x:7:2": "duplicate/decided_same" });
    for (const [what, input] of changed) {
      assert.notEqual(hashOf(input), hash, what);
      // the answer given for 21 against 20 is not applied to another comparison
      assert.deepEqual(shape(input, answered).verdicts, { "x:7:2": "review/figures_differ" }, what);
    }
  });
});

// ================================================================ part 2 — the three sources in a database

const MARCH = { dateFrom: "2026-03-01", dateTo: "2026-03-31" };
const HEADERS = ["Tarix", "Çek nömrəsi", "Maşının nömrəsi", "Layihə", "Məntəqə", "Miqdar", "Vahid", "Reys sayı"];
type Cell = string | number | null;

const BOOK1: Cell[][] = [
  HEADERS,
  /* 2 */ ["02.03.2026", "Ç-1001", "10 AA 001", "Layihə A", "Ada", 20, "m³", null],
  /* 3 */ ["02.03.2026", null, "10-AA-001", "Layihə A", "Ada", 20, "m³", null],
  /* 4 */ ["02.03.2026", "Ç-1003", "10-BB-002", "Layihə B", "Aypara", 19, "m³", null],
  /* 5 */ ["02.03.2026", "Ç-2001", "10-BB-002", "Layihə B", "Aypara", 18, "m³", null],
  /* 6 */ ["03.03.2026", "Ç-1001", "10-AA-001", "Layihə A", "Ada", 20, "m³", null],
  /* 7 */ ["04.03.2026", null, "10-CC-003", "Layihə C", "Ada", 15, "m³", null],
  /* 8 */ ["04.03.2026", null, "10-CC-003", "Layihə C", "Ada", 15, "m³", null],
  /* 9 */ ["05.03.2026", null, "10-DD-004", "Layihə C", "Ada", 45, "m³", 3],
  /* 10 */ ["CƏMİ", null, null, null, null, 172, null, null],
];
const BOOK1_TOTALS: Cell[][] = [["Dövr", "Cəm"], ["Mart 2026", 300]];
const BOOK2: Cell[][] = [
  HEADERS,
  /* 2 */ ["04.03.2026", null, "10-CC-003", "Layihə C", "Ada", 15, "m³", null],
  /* 3 */ ["05.03.2026", null, "10-DD-004", "Layihə C", "Ada", 45, "m³", 3],
  /* 4 */ ["07.03.2026", null, "10-FF-006", "Layihə D", "Aypara", 12, "m³", null],
  /* 5 */ ["09.03.2026", null, "10-GG-007", "Layihə A", "Ada", 21, "m³", null],
];
const BOOK1_NAME = "Daşınma mart 2026.xlsx";
const BOOK2_NAME = "Daşınma 04-09 mart.xlsx";
const CONTRACTOR_FILE = "Demir_Daşıntı_mart.xlsx";

async function workbook(sheets: { name: string; rows: Cell[][] }[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date("2026-04-01T08:00:00Z");
  wb.modified = new Date("2026-04-01T08:00:00Z");
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    for (const cells of s.rows) ws.addRow(cells);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function contractorWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date("2026-04-01T08:00:00Z");
  wb.modified = new Date("2026-04-01T08:00:00Z");
  const ws = wb.addWorksheet("Hesabat");
  ws.getCell("B1").value = "Demir MMC — daşıntı hesabatı, mart 2026";
  ws.getRow(3).values = ["№", "TARİX", "ŞİRKƏT", "LAYİHƏ", "MAŞININ NÖMRƏSİ", "REYS", "KUB"];
  ws.getRow(4).values = [1, "02.03.2026", "Demir", "Layihə A", "10-AA-001", 2, 40];
  ws.getRow(5).values = [2, "02.03.2026", "Demir", "Layihə B", "10-BB-002", 2, 36];
  ws.getRow(6).values = [3, "04.03.2026", "Demir", "Layihə C", "10-CC-003", 2, 31];
  ws.getRow(7).values = [4, "06.03.2026", "Demir", "Layihə D", "10-EE-005", 3, 54];
  ws.getRow(8).values = [null, "CƏMİ", null, null, null, 9, 161];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** A receipt as a read of the live source stores it. `at` is Baku time. */
const receipt = (no: string, at: string, plate: string, project: string, point: string, quantity: number) => ({
  extId: `r-${no}`,
  receiptNo: `Ç-${no}`,
  unloadedAt: new Date(`${at}:00+04:00`),
  plateNumber: plate,
  projectName: project,
  pointName: point,
  quantity,
  unitName: "m³",
});

const files = {} as { book1: Buffer; book2: Buffer; contractor: Buffer; book3: Buffer; totalsA: Buffer; totalsB: Buffer };
let contractorFileId = 0;

/** Uploads a historical workbook, sets the unit of its period-totals sheet, checks and processes it. */
async function importBook(buffer: Buffer, name: string): Promise<number> {
  const session = await imports.createSession(buffer, name, admin, "hauling");
  for (const s of await imports.loadSheets(session.id)) {
    if (s.kind !== "period_totals") continue;
    const { selected, kind, headerRowNo, mapping, typeMapping, defaultType, weightUnit } = s;
    await imports.updateSheet(session, s.id, { selected, kind, headerRowNo, mapping, typeMapping, defaultType, weightUnit, totalUnit: "m³" });
  }
  await imports.validateSession(session.id);
  await imports.startRun(session.id, admin, false);
  await imports.whenIdle();
  const done = await imports.loadSession(session.id);
  assert.deepEqual([done?.status, done?.error], ["done", null]);
  return session.id;
}

/** `[row number, outcome, reason code]` of every row of a sheet, in sheet order. */
async function outcomes(sessionId: number, sheetName: string): Promise<[number, string | null, string | null][]> {
  const sheet = (await imports.loadSheets(sessionId)).find((s) => s.name === sheetName);
  assert.ok(sheet, `«${sheetName}» vərəqi tapılmadı`);
  const list = await imports.listRows({ sessionId, sheetId: sheet.id, page: 1, pageSize: 200 });
  return list.items.sort((a, b) => a.rowNo - b.rowNo).map((r) => [r.rowNo, r.outcome, r.reasonCode]);
}

/** Operations · trips · quantity of March, and how many rows wait on «Yoxlama». */
async function figures(filter: Partial<Parameters<typeof queries.listReceipts>[0]> = {}) {
  const list = await queries.listReceipts({ ...MARCH, ...filter }, 1, 200);
  return { operations: list.total, trips: list.trips, totals: list.totals, waiting: await reviews.countMatchReviews() };
}
const M3 = (operations: number, trips: number, quantity: number, waiting: number) => ({
  operations,
  trips,
  totals: operations ? [{ unit: "m³", quantity, trips }] : [],
  waiting,
});

/** The sources of the operation that carries a receipt number, as `kind` list (the primary first). */
async function sourcesOf(receiptNo: string, day: string): Promise<string[]> {
  const list = await queries.listReceipts({ dateFrom: day, dateTo: day, q: receiptNo }, 1, 10);
  assert.equal(list.items.length, 1, `${receiptNo} üzrə bir əməliyyat gözlənilir`);
  const detail = await reviews.getOperation(list.items[0]!.id);
  return detail.sources.map((s) => (s.primary ? `${s.kind}*` : s.kind));
}

/** The rows an answer is about, each with the comparison it was listed with — what the «Yoxlama» screen sends. */
const on = (...rows: { id: number; token: string }[]) => rows.map((r) => ({ id: r.id, token: r.token }));

async function rejects(p: Promise<unknown>, type: typeof HttpError | typeof HaulingError, status: number, fragment: RegExp) {
  await assert.rejects(p, (err: unknown) => {
    assert.ok(err instanceof type, `gözlənilən xəta növü deyil: ${String(err)}`);
    assert.equal((err as { status: number }).status, status);
    assert.match((err as Error).message, fragment);
    return true;
  });
}

async function snapshot() {
  const ops = await db.select().from(haulingOperationsTable).orderBy(asc(haulingOperationsTable.id));
  // a link carries nothing but which source stands behind which operation
  const links = await db
    .select({ operationId: haulingOperationSourcesTable.operationId, kind: haulingOperationSourcesTable.kind, sourceId: haulingOperationSourcesTable.sourceId })
    .from(haulingOperationSourcesTable)
    .orderBy(asc(haulingOperationSourcesTable.operationId), asc(haulingOperationSourcesTable.kind), asc(haulingOperationSourcesTable.sourceId));
  return { ops, links };
}

describe("üç mənbə — bir əməliyyat", () => {
  let book1 = 0;
  let book2 = 0;

  before(async () => {
    files.book1 = await workbook([{ name: "Reyslər", rows: BOOK1 }, { name: "Aylıq cəm", rows: BOOK1_TOTALS }]);
    files.book2 = await workbook([{ name: "Reyslər", rows: BOOK2 }]);
    files.contractor = await contractorWorkbook();
  });

  test("çeklər: hər çek bir əməliyyatdır", async () => {
    await db.insert(haulingReceiptsTable).values([
      receipt("1001", "2026-03-02T09:15", "10-AA-001", "Layihə A", "Ada", 20),
      receipt("1002", "2026-03-02T11:40", "10-AA-001", "Layihə A", "Ada", 20),
      receipt("1003", "2026-03-02T10:00", "10-BB-002", "Layihə B", "Aypara", 18),
      receipt("1010", "2026-03-09T08:30", "10-GG-007", "Layihə A", "Ada", 20),
      receipt("1011", "2026-03-09T12:05", "10-GG-007", "Layihə A", "Ada", 22),
    ]);
    assert.equal(await resolve.refreshLiveChanges(), 2, "iki günün çekləri dəyişib");
    assert.deepEqual(await figures(), M3(5, 5, 100, 0));
    assert.equal(await resolve.refreshLiveChanges(), 0, "dəyişməyən gün yenidən hesablanmır");
  });

  test("tarixi Excel: sütunlar tanınır, artıq məlum olan reys ikinci dəfə sayılmır", async () => {
    const session = await imports.createSession(files.book1, BOOK1_NAME, admin, "hauling");
    const sheets = await imports.loadSheets(session.id);
    assert.deepEqual(
      sheets.map((s) => [s.name, s.kind, s.selected]),
      [["Reyslər", "detail", true], ["Aylıq cəm", "period_totals", true]],
    );
    assert.deepEqual(sheets[0]!.mapping, {
      Tarix: "day",
      "Çek nömrəsi": "receiptNo",
      "Maşının nömrəsi": "plate",
      Layihə: "project",
      Məntəqə: "point",
      Miqdar: "quantity",
      Vahid: "unit",
      "Reys sayı": "trips",
    });
    // uploaded but not processed: nothing is counted yet
    assert.deepEqual(await figures(), M3(5, 5, 100, 0));
    const { selected, kind, headerRowNo, mapping, typeMapping, defaultType, weightUnit } = sheets[1]!;
    await imports.updateSheet(session, sheets[1]!.id, { selected, kind, headerRowNo, mapping, typeMapping, defaultType, weightUnit, totalUnit: "m³" });
    await imports.validateSession(session.id);
    assert.deepEqual(await figures(), M3(5, 5, 100, 0), "yoxlama heç nə yazmır");
    await imports.startRun(session.id, admin, false);
    await imports.whenIdle();
    book1 = session.id;
    const done = await imports.loadSession(book1);
    // rows 5–9 made operations; rows 2, 3, 4, 10 and the period total did not
    assert.deepEqual([done?.status, done?.progress, done?.error, done?.result?.importedRows, done?.result?.skippedRows], ["done", 100, null, 5, 5]);
    assert.deepEqual(await imports.sessionCounts(book1), { rows: 10, pending: 0, records: 5, errors: 0, review: 1, duplicates: 2, totals: 2, notes: 0 });

    assert.deepEqual(await outcomes(book1, "Reyslər"), [
      [2, "duplicate", "same_receipt"],
      [3, "duplicate", "same_content"],
      [4, "review", "receipt_figures_differ"],
      [5, "record", "own_operation"],
      [6, "record", "own_operation"],
      [7, "record", "own_operation"],
      [8, "record", "own_operation"],
      [9, "record", "own_operation"],
      [10, "total", "total_row"],
    ]);
    assert.deepEqual(await outcomes(book1, "Aylıq cəm"), [[2, "total", "period_total"]]);
    assert.deepEqual(await figures(), M3(10, 12, 213, 1));
    assert.deepEqual(await sourcesOf("Ç-1001", "2026-03-02"), ["live*", "excel"]);
    assert.deepEqual(await sourcesOf("Ç-1002", "2026-03-02"), ["live*", "excel"]);
    assert.deepEqual(await sourcesOf("Ç-1003", "2026-03-02"), ["live*"], "yoxlamada gözləyən sətir mənbə sayılmır");
    // the number of receipt L1 on another day is another haul
    assert.deepEqual(await sourcesOf("Ç-1001", "2026-03-03"), ["excel*"]);
  });

  test("eyni tarixi fayl ikinci dəfə qəbul edilmir", async () => {
    await rejects(imports.createSession(files.book1, "başqa ad.xlsx", admin, "hauling"), HttpError, 409, /artıq/);
  });

  test("podratçı hesabatı: cəmlənmiş sətir uyğun reyslərin üstünə əlavə olunmur", async () => {
    const file = await contractors.importContractorReport({ buffer: files.contractor, fileName: CONTRACTOR_FILE, contractorName: "Demir MMC", sheets: ["Hesabat"], user: admin });
    contractorFileId = file.id;
    assert.deepEqual(await figures(), M3(11, 15, 267, 2));
    // one haul, three sources, counted once
    assert.deepEqual(await sourcesOf("Ç-1001", "2026-03-02"), ["live*", "excel", "contractor"]);
    assert.deepEqual(await sourcesOf("Ç-1002", "2026-03-02"), ["live*", "excel", "contractor"]);
    assert.deepEqual(await sourcesOf("Ç-1003", "2026-03-02"), ["live*", "contractor"]);
    assert.deepEqual(await sourcesOf("Ç-2001", "2026-03-02"), ["excel*", "contractor"]);
    // by source: receipts L1–L5; workbook rows behind L1, L2 and the five own; contractor lines behind L1, L2, L3, row 5 and line 7
    assert.deepEqual(await figures({ source: "live" }), M3(5, 5, 100, 2));
    assert.deepEqual(await figures({ source: "excel" }), M3(7, 9, 153, 2));
    assert.deepEqual(await figures({ source: "contractor" }), M3(5, 7, 130, 2));
    assert.deepEqual(await figures({ contractor: "Demir MMC" }), M3(5, 7, 130, 2));
    assert.deepEqual(await figures({ contractor: "Demir" }), M3(0, 0, 0, 2), "ad tam yazıldığı kimi müqayisə olunur");
    // operations written before one could carry several contractors have the name only as text: the list is filled from it once
    await db.update(haulingOperationsTable).set({ contractorNames: [] });
    assert.deepEqual(await figures({ contractor: "Demir MMC" }), M3(0, 0, 0, 2));
    assert.equal(await resolve.fillContractorNames(), 5, "podratçısı olan beş əməliyyat");
    assert.deepEqual(await figures({ contractor: "Demir MMC" }), M3(5, 7, 130, 2));
    assert.equal(await resolve.fillContractorNames(), 0);
    // a vehicle is found however its number is typed: L1, L2 and row 6
    assert.deepEqual(await figures({ plate: "10aa001" }), M3(3, 3, 60, 2));
    assert.deepEqual(await figures({ project: "Layihə C" }), M3(3, 5, 75, 2));
  });

  test("eyni podratçı faylı ikinci dəfə qəbul edilmir", async () => {
    await rejects(
      contractors.importContractorReport({ buffer: files.contractor, fileName: "surət.xlsx", contractorName: "Demir MMC", sheets: ["Hesabat"], user: admin }),
      HaulingError,
      409,
      /artıq idxal edilib/,
    );
    assert.deepEqual(await figures(), M3(11, 15, 267, 2));
  });

  test("«Yoxlama» siyahısı hər sətri və namizədlərini mənbədə yazıldığı kimi göstərir", async () => {
    const list = await reviews.listMatchReviews(1, 20);
    assert.equal(list.total, 2);
    const brief = list.items.map((r) => ({
      day: r.day,
      reason: r.reason,
      mode: r.mode,
      source: [r.source.kind, r.source.fileName, r.source.sheetName, r.source.rowNo, r.source.plateNumber, r.source.quantity, r.source.trips],
      candidates: r.candidates.map((c) => [c.kind, c.receiptNo, c.rowNo, c.quantity, c.trips]),
    }));
    assert.deepEqual(brief, [
      {
        day: "2026-03-02",
        reason: "Eyni çek nömrəsi ilə fərqli miqdarlı əməliyyat var",
        mode: "one_of",
        source: ["excel", BOOK1_NAME, "Reyslər", 4, "10-BB-002", 19, 1],
        candidates: [["live", "Ç-1003", null, 18, 1]],
      },
      {
        day: "2026-03-04",
        reason: "Reys sayı və ya həcm mövcud əməliyyatlardan fərqlidir",
        mode: "all",
        source: ["contractor", CONTRACTOR_FILE, "Hesabat", 6, "10-CC-003", 31, 2],
        candidates: [["excel", null, 7, 15, 1], ["excel", null, 8, 15, 1]],
      },
    ]);
    assert.ok(list.items.every((r) => r.candidates.every((c) => typeof c.operationId === "number")), "hər namizədin əməliyyatı açıla bilir");
  });

  test("qərar «eyni əməliyyat»: sətir mənbə olur, rəqəmlər dəyişmir; jurnala yazılır", async () => {
    const logged = async () => Number((await db.select({ n: count() }).from(activityLogTable).where(eq(activityLogTable.action, "hauling.match.decide")))[0]!.n);
    const before = await logged();
    const [row4] = (await reviews.listMatchReviews(1, 20)).items;
    assert.deepEqual(await reviews.decideMatchReviews({ rows: on(row4!), decision: "same" }, admin), { decided: 1, remaining: 1 });
    assert.deepEqual(await figures(), M3(11, 15, 267, 1));
    assert.deepEqual(await sourcesOf("Ç-1003", "2026-03-02"), ["live*", "excel", "contractor"]);
    assert.deepEqual((await outcomes(book1, "Reyslər"))[2], [4, "duplicate", "decided_same"]);
    assert.equal(await logged(), before + 1);
    // the row is no longer on the list: deciding it again is refused
    await rejects(reviews.decideMatchReviews({ rows: on(row4!), decision: "separate" }, admin), HaulingError, 409, /artıq bu siyahıda deyil/);
  });

  test("qərar «ayrı əməliyyat»: sətir sayılmağa başlayır; Super Admin jurnala düşmür", async () => {
    const logged = async () => Number((await db.select({ n: count() }).from(activityLogTable))[0]!.n);
    const before = await logged();
    const [line6] = (await reviews.listMatchReviews(1, 20)).items;
    assert.deepEqual(await reviews.decideMatchReviews({ rows: on(line6!), decision: "separate" }, superAdmin), { decided: 1, remaining: 0 });
    assert.equal(await logged(), before);
    const [kept] = await db.select().from(haulingMatchDecisionsTable).where(eq(haulingMatchDecisionsTable.decision, "separate"));
    assert.equal(kept?.decidedById, null);
    // + line 6 on its own: 2 trips, 31 m³
    assert.deepEqual(await figures(), M3(12, 17, 298, 0));
    assert.deepEqual(await figures({ source: "contractor" }), M3(6, 9, 161, 0));
    assert.deepEqual(await figures({ project: "Layihə C" }), M3(4, 7, 106, 0));
  });

  test("icmal: gün üzrə reys və miqdar, dövr cəmi yanında detal rəqəmi", async () => {
    const o = await queries.overview(MARCH);
    assert.deepEqual(
      [o.trips, o.vehicles, o.totals, o.pendingReviews],
      // vehicles: 10-AA-001, 10-BB-002, 10-CC-003, 10-DD-004, 10-EE-005, 10-GG-007
      [17, 6, [{ unit: "m³", quantity: 298, trips: 17 }], 0],
    );
    assert.deepEqual(
      o.byDay.map((d) => [d.date, d.trips, d.totals[0]?.quantity]),
      [
        ["2026-03-02", 4, 76], // L1, L2, L3, row 5
        ["2026-03-03", 1, 20], // row 6
        ["2026-03-04", 4, 61], // rows 7, 8 and contractor line 6
        ["2026-03-05", 3, 45], // row 9
        ["2026-03-06", 3, 54], // contractor line 7
        ["2026-03-09", 2, 42], // L4, L5
      ],
    );
    assert.deepEqual(
      o.periodTotals.map((t) => [t.fileName, t.periodLabel, t.periodFrom, t.periodTo, t.value, t.unitText, t.detailTrips, t.detailQuantity]),
      [[BOOK1_NAME, "Mart 2026", "2026-03-01", "2026-03-31", 300, "m³", 17, 298]],
    );
    // the period total itself makes no trips: a week inside March shows it beside that week's detail only
    const week = await queries.overview({ dateFrom: "2026-03-02", dateTo: "2026-03-03" });
    assert.deepEqual([week.trips, week.totals], [5, [{ unit: "m³", quantity: 96, trips: 5 }]]);
  });

  test("yenidən hesablama heç nəyi dəyişmir", async () => {
    const first = await snapshot();
    assert.equal(first.ops.length, 12);
    // 12 primaries + workbook rows 2, 3, 4 + contractor line 4 twice (L1, L2) and line 5 twice (L3, row 5)
    assert.equal(first.links.length, 19);
    assert.equal(await resolve.refreshAll(), 6, "mart ayının altı günü");
    assert.deepEqual(await snapshot(), first);
    assert.deepEqual(await resolve.unsettledDays(), []);
  });

  test("üst-üstə düşən dövrün ikinci faylı: məlum reyslər təkrarlanmır, yalnız yenisi əlavə olunur", async () => {
    book2 = await importBook(files.book2, BOOK2_NAME);
    assert.deepEqual(await outcomes(book2, "Reyslər"), [
      [2, "duplicate", "same_content"],
      [3, "duplicate", "same_content"],
      [4, "record", "own_operation"],
      [5, "review", "figures_differ"],
    ]);
    assert.deepEqual(await figures(), M3(13, 18, 310, 1));
    // contractor line 6 is still its own operation: what it was compared with has not changed
    assert.deepEqual(await figures({ project: "Layihə C" }), M3(4, 7, 106, 1));
  });

  test("bir neçə namizədi olan sətir: hansı əməliyyat olduğu göstərilməlidir", async () => {
    const [row5] = (await reviews.listMatchReviews(1, 20)).items;
    assert.deepEqual([row5!.mode, row5!.candidates.map((c) => c.receiptNo)], ["one_of", ["Ç-1010", "Ç-1011"]]);
    await rejects(reviews.decideMatchReviews({ rows: on(row5!), decision: "same" }, admin), HaulingError, 409, /hansı əməliyyatla eyni olduğu seçilməlidir/);
    assert.deepEqual(await figures(), M3(13, 18, 310, 1), "rədd edilən qərar heç nə dəyişmir");
    const target = row5!.candidates.find((c) => c.receiptNo === "Ç-1011")!.operationId!;
    assert.deepEqual(await reviews.decideMatchReviews({ rows: on(row5!), decision: "same", targetOperationId: target }, admin), { decided: 1, remaining: 0 });
    assert.deepEqual(await figures(), M3(13, 18, 310, 0));
    assert.deepEqual(await sourcesOf("Ç-1011", "2026-03-09"), ["live*", "excel"]);
    assert.deepEqual(await sourcesOf("Ç-1010", "2026-03-09"), ["live*"]);
  });

  test("faylın geri çəkilməsi: onun reysləri gedir, qalan mənbələr yenidən tutuşdurulur", async () => {
    await withdrawHaulingSession((await imports.loadSession(book2))!, admin);
    assert.deepEqual(await figures(), M3(12, 17, 298, 0));
    assert.deepEqual(await sourcesOf("Ç-1011", "2026-03-09"), ["live*"]);

    await withdrawHaulingSession((await imports.loadSession(book1))!, admin);
    // receipts 5 · 5 · 100, contractor line 6 alone (2 · 31), line 7 (3 · 54); line 5 finds only L3 and waits
    assert.deepEqual(await figures(), M3(7, 10, 185, 1));
    assert.deepEqual(await sourcesOf("Ç-1001", "2026-03-02"), ["live*", "contractor"]);
    assert.deepEqual(await sourcesOf("Ç-1003", "2026-03-02"), ["live*"]);
    const [waiting] = (await reviews.listMatchReviews(1, 20)).items;
    assert.deepEqual(
      [waiting!.source.kind, waiting!.source.rowNo, waiting!.reasonCode, waiting!.mode, waiting!.candidates.map((c) => c.receiptNo)],
      ["contractor", 5, "totals_differ", "all", ["Ç-1003"]],
    );
    assert.deepEqual((await queries.overview(MARCH)).periodTotals, [], "dövr cəmi də faylla birlikdə gedir");
    assert.deepEqual(await resolve.unsettledDays(), []);
  });

  test("fayl yenidən yüklənəndə əvvəl verilmiş qərarlar ikinci dəfə soruşulmur", async () => {
    book1 = await importBook(files.book1, BOOK1_NAME);
    assert.deepEqual(await outcomes(book1, "Reyslər"), [
      [2, "duplicate", "same_receipt"],
      [3, "duplicate", "same_content"],
      [4, "duplicate", "decided_same"],
      [5, "record", "own_operation"],
      [6, "record", "own_operation"],
      [7, "record", "own_operation"],
      [8, "record", "own_operation"],
      [9, "record", "own_operation"],
      [10, "total", "total_row"],
    ]);
    assert.deepEqual(await figures(), M3(12, 17, 298, 0));
    assert.deepEqual(await sourcesOf("Ç-1003", "2026-03-02"), ["live*", "excel", "contractor"]);
  });

  test("podratçı faylı silinəndə onun sətirləri sayılmır; yenidən idxalda qərar yerindədir", async () => {
    await contractors.deleteFile(contractorFileId);
    // without lines 6 (2 · 31) and 7 (3 · 54)
    assert.deepEqual(await figures(), M3(10, 12, 213, 0));
    assert.deepEqual(await figures({ source: "contractor" }), M3(0, 0, 0, 0));
    assert.deepEqual(await sourcesOf("Ç-1001", "2026-03-02"), ["live*", "excel"]);

    await contractors.importContractorReport({ buffer: files.contractor, fileName: CONTRACTOR_FILE, contractorName: "Demir MMC", sheets: ["Hesabat"], user: admin });
    assert.deepEqual(await figures(), M3(12, 17, 298, 0));
    assert.deepEqual(await resolve.unsettledDays(), []);
  });

  test("çek mənbədə dəyişəndə yalnız onun günü yenidən hesablanır", async () => {
    // L3 becomes 19 m³: workbook row 4 (19) now agrees with it by itself, contractor line 5 (2 · 36) no longer does (19 + 18 = 37)
    await db.update(haulingReceiptsTable).set({ quantity: 19 }).where(eq(haulingReceiptsTable.extId, "r-1003"));
    assert.deepEqual(await resolve.liveChangedDays(), ["2026-03-02"]);
    assert.equal(await resolve.refreshLiveChanges(), 1);
    assert.deepEqual((await outcomes(book1, "Reyslər"))[2], [4, "duplicate", "same_receipt"]);
    // contractor line 5 waits and is not counted; the operations are L1–L5 (101 m³), rows 5–9 (113), lines 6 and 7 (85)
    assert.deepEqual(await figures(), M3(12, 17, 299, 1));
    assert.deepEqual(await sourcesOf("Ç-1003", "2026-03-02"), ["live*", "excel"]);
  });
});

// ================================================================ part 3 — disputes, answers that outlive their comparison, totals of periods, the clean start

const APRIL = { dateFrom: "2026-04-01", dateTo: "2026-04-30" };
const TOTALS_A = "Daşınma aprel cəmi.xlsx";
const TOTALS_B = "Daşınma aprel-may cəmi.xlsx";
const BOOK3_NAME = "Daşınma aprel.xlsx";

/** A contractor report of one line: 06.04, «Layihə A», 20-AA-100, 1 trip, 20 m³. */
async function aprilReport(title: string, company: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date("2026-05-01T08:00:00Z");
  wb.modified = new Date("2026-05-01T08:00:00Z");
  const ws = wb.addWorksheet("Hesabat");
  ws.getCell("B1").value = title;
  ws.getRow(3).values = ["№", "TARİX", "ŞİRKƏT", "LAYİHƏ", "MAŞININ NÖMRƏSİ", "REYS", "KUB"];
  ws.getRow(4).values = [1, "06.04.2026", company, "Layihə A", "20-AA-100", 1, 20];
  ws.getRow(5).values = [null, "CƏMİ", null, null, null, 1, 20];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("mübahisəli reys, dəyişən müqayisə, dövr cəmləri və ilkin sıfırlama", () => {
  let book3 = 0;
  let totalsA = 0;
  let totalsB = 0;
  const april = (filter: Partial<Parameters<typeof queries.listReceipts>[0]> = {}) => figures({ ...APRIL, ...filter });
  const aprilTotals = async () =>
    (await queries.overview(APRIL)).periodTotals.map((t) => [t.fileName, t.periodLabel, t.periodFrom, t.periodTo, t.value, t.unitText, t.detailTrips, t.detailQuantity]);
  const waitingRow = async (reasonCode: string) => {
    const found = (await reviews.listMatchReviews(1, 50)).items.filter((r) => r.reasonCode === reasonCode);
    assert.equal(found.length, 1, `«${reasonCode}» səbəbi ilə bir sətir gözlənilir`);
    return found[0]!;
  };

  test("başlanğıc: aprelin iki çeki, martdan bir sətir gözləyir", async () => {
    await db.insert(haulingReceiptsTable).values([
      receipt("3001", "2026-04-06T09:00", "20-AA-100", "Layihə A", "Ada", 20),
      receipt("3002", "2026-04-07T09:00", "20-BB-200", "Layihə A", "Ada", 20),
    ]);
    assert.deepEqual(await resolve.liveChangedDays(), ["2026-04-06", "2026-04-07"]);
    await resolve.refreshLiveChanges();
    assert.deepEqual(await april(), M3(2, 2, 40, 1));
  });

  test("ikinci podratçı artıq başqasının hesabatında olan çeki bildirəndə sətri «Yoxlama»ya düşür", async () => {
    await contractors.importContractorReport({
      buffer: await aprilReport("Demir MMC — daşıntı hesabatı, aprel 2026", "Demir"),
      fileName: "Demir_Daşıntı_aprel.xlsx",
      contractorName: "Demir MMC",
      sheets: ["Hesabat"],
      user: admin,
    });
    assert.deepEqual(await april(), M3(2, 2, 40, 1));
    assert.deepEqual(await sourcesOf("Ç-3001", "2026-04-06"), ["live*", "contractor"]);

    await contractors.importContractorReport({
      buffer: await aprilReport("Polad MMC — daşıntı hesabatı, aprel 2026", "Polad"),
      fileName: "Polad_Daşıntı_aprel.xlsx",
      contractorName: "Polad MMC",
      sheets: ["Hesabat"],
      user: admin,
    });
    // nothing is added and nothing is joined silently
    assert.deepEqual(await april(), M3(2, 2, 40, 2));
    assert.deepEqual(await sourcesOf("Ç-3001", "2026-04-06"), ["live*", "contractor"]);
    assert.deepEqual(await april({ contractor: "Demir MMC" }), M3(1, 1, 20, 2));
    assert.deepEqual(await april({ contractor: "Polad MMC" }), M3(0, 0, 0, 2));
    assert.deepEqual((await reviews.listFilterNames(APRIL)).contractors, ["Demir MMC"]);
    const row = await waitingRow("other_contractor");
    assert.deepEqual(
      [row.source.kind, row.source.fileName, row.source.rowNo, row.mode, row.candidates.map((c) => c.receiptNo)],
      ["contractor", "Polad_Daşıntı_aprel.xlsx", 4, "all", ["Ç-3001"]],
    );

    // Admin: it is the same trip — the line becomes one more source, the figures stay
    assert.deepEqual(await reviews.decideMatchReviews({ rows: on(row), decision: "same" }, admin), { decided: 1, remaining: 1 });
    assert.deepEqual(await april(), M3(2, 2, 40, 1));
    assert.deepEqual(await sourcesOf("Ç-3001", "2026-04-06"), ["live*", "contractor", "contractor"]);
    // the haul is now counted for both contractors: each finds it under its own name, and it is still one operation
    assert.deepEqual(await april({ contractor: "Demir MMC" }), M3(1, 1, 20, 1));
    assert.deepEqual(await april({ contractor: "Polad MMC" }), M3(1, 1, 20, 1));
    assert.deepEqual(await april({ source: "contractor" }), M3(1, 1, 20, 1));
    assert.deepEqual((await reviews.listFilterNames(APRIL)).contractors, ["Demir MMC", "Polad MMC"]);
    const shared = (await queries.listReceipts({ ...APRIL, q: "Ç-3001" }, 1, 10)).items[0]!;
    assert.equal(shared.contractorName, "Demir MMC, Polad MMC", "ekranda hər iki ad göstərilir");
    assert.deepEqual(await april({ contractor: "Demir MMC, Polad MMC" }), M3(0, 0, 0, 1), "iki ad birlikdə ayrıca podratçı deyil");
  });

  test("təkmilləşdirmədən sonrakı işə düşmə: iki podratçının bölüşdüyü köhnə reys yenə hər iki adla tapılır və bir dəfə sayılır", async () => {
    const O = haulingOperationsTable;
    const sharedHaul = and(eq(O.primaryKind, "live"), eq(O.receiptNo, "Ç-3001"));
    const lone = and(eq(O.primaryKind, "live"), eq(O.receiptNo, "Ç-3002"));
    const foundUnderBoth = async (what: string) => {
      assert.deepEqual(await april({ contractor: "Demir MMC" }), M3(1, 1, 20, 1), what);
      assert.deepEqual(await april({ contractor: "Polad MMC" }), M3(1, 1, 20, 1), what);
      assert.deepEqual((await reviews.listFilterNames(APRIL)).contractors, ["Demir MMC", "Polad MMC"], what);
      // still one haul: the month has L6 and L7, and only L6 is in a contractor's report
      assert.deepEqual(await april(), M3(2, 2, 40, 1), what);
      assert.deepEqual(await april({ source: "contractor" }), M3(1, 1, 20, 1), what);
    };
    assert.deepEqual(await resolve.unsettledDays(), []);
    const settled = await snapshot();

    // (1) The database as the version before the list left it: no operation has a list, and the haul the two contractors
    //     share shows one name — the contractor of its first line. Nothing is found under either name.
    await db.update(O).set({ contractorNames: [] });
    await db.update(O).set({ contractorName: "Demir MMC" }).where(sharedHaul);
    assert.deepEqual(await april({ contractor: "Demir MMC" }), M3(0, 0, 0, 1));
    assert.deepEqual(await april({ contractor: "Polad MMC" }), M3(0, 0, 0, 1));
    assert.deepEqual((await reviews.listFilterNames(APRIL)).contractors, []);
    await resolve.startHaulingOperations();
    await foundUnderBoth("siyahısı olmayan köhnə əməliyyat");
    assert.deepEqual(await snapshot(), settled, "bütün əməliyyatlar və mənbələri qərardan sonrakı vəziyyətdədir");

    // (2) The same haul as a start that filled the list from that one name left it: the list is not empty, so filling
    //     passes it by — it is found because the list is not the one its two lines give. Only its day is matched again.
    await db.update(O).set({ contractorName: "Demir MMC", contractorNames: ["Demir MMC"] }).where(sharedHaul);
    assert.equal(await resolve.fillContractorNames(), 0);
    assert.deepEqual(await april({ contractor: "Polad MMC" }), M3(0, 0, 0, 1));
    assert.deepEqual((await reviews.listFilterNames(APRIL)).contractors, ["Demir MMC"]);
    assert.deepEqual(await resolve.unsettledDays(), ["2026-04-06"]);
    await resolve.startHaulingOperations();
    await foundUnderBoth("yalnız bir addan doldurulmuş siyahı");
    assert.deepEqual(await snapshot(), settled);

    // (3) The list is compared as a whole: a name none of the lines gives is put right as well, and so is a list on a
    //     haul no contractor reports (L7).
    await db.update(O).set({ contractorNames: ["Demir MMC", "Polad MMC", "Qum MMC"] }).where(sharedHaul);
    await db.update(O).set({ contractorNames: ["Demir MMC"] }).where(lone);
    assert.deepEqual(await april({ contractor: "Demir MMC" }), M3(2, 2, 40, 1));
    assert.deepEqual(await resolve.unsettledDays(), ["2026-04-06", "2026-04-07"]);
    await resolve.startHaulingOperations();
    await foundUnderBoth("artıq adı olan siyahı");
    assert.deepEqual(await snapshot(), settled);

    // (4) The name the screens show is the list, joined: a complete list beside one name is put right too.
    await db.update(O).set({ contractorName: "Demir MMC" }).where(sharedHaul);
    assert.deepEqual(await resolve.unsettledDays(), ["2026-04-06"]);
    await resolve.startHaulingOperations();
    const shown = (await queries.listReceipts({ ...APRIL, q: "Ç-3001" }, 1, 10)).items[0]!;
    assert.equal(shown.contractorName, "Demir MMC, Polad MMC");
    assert.deepEqual(await snapshot(), settled);

    // a start that finds nothing to put right changes nothing
    assert.equal(await resolve.fillContractorNames(), 0);
    assert.deepEqual(await resolve.unsettledDays(), []);
    await resolve.startHaulingOperations();
    assert.deepEqual(await snapshot(), settled);
  });

  test("verilmiş qərar çek yenidən çap olunanda qalır, miqdarı dəyişəndə isə sətir yenidən soruşulur", async () => {
    files.book3 = await workbook([{ name: "Reyslər", rows: [HEADERS, ["07.04.2026", null, "20-BB-200", "Layihə A", "Ada", 21, "m³", null]] }]);
    book3 = await importBook(files.book3, BOOK3_NAME);
    assert.deepEqual(await outcomes(book3, "Reyslər"), [[2, "review", "figures_differ"]]);
    assert.deepEqual(await april(), M3(2, 2, 40, 2));
    const row = await waitingRow("figures_differ");
    assert.deepEqual(row.candidates.map((c) => c.receiptNo), ["Ç-3002"]);

    const l7 = eq(haulingReceiptsTable.extId, "r-3002");
    const answersKept = async () => Number((await db.select({ n: count() }).from(haulingMatchDecisionsTable))[0]!.n);
    const answers = await answersKept();
    // The screen shows «21 beside the receipt of 20». Before it is confirmed the receipt becomes 200 and its day is matched
    // again: the answer would be for a comparison nobody saw — it is refused and nothing is saved.
    await db.update(haulingReceiptsTable).set({ quantity: 200 }).where(l7);
    await resolve.refreshLiveChanges();
    await rejects(reviews.decideMatchReviews({ rows: on(row), decision: "same" }, admin), HaulingError, 409, /dəyişib/);
    assert.equal(await answersKept(), answers);
    assert.deepEqual(await outcomes(book3, "Reyslər"), [[2, "review", "figures_differ"]]);
    assert.deepEqual(await april(), M3(2, 2, 220, 2));
    const shown = await waitingRow("figures_differ");
    assert.equal(shown.id, row.id, "siyahıdakı sətir eyni sətirdir — yalnız müqayisəsi başqadır");
    assert.notEqual(shown.token, row.token);
    // The receipt changes once more, and this time its day has not been matched yet — the list still carries the comparison
    // with 200. The day is matched before an answer is taken: refused as well, and the list is brought level.
    await db.update(haulingReceiptsTable).set({ quantity: 20 }).where(l7);
    await rejects(reviews.decideMatchReviews({ rows: on(shown), decision: "separate" }, admin), HaulingError, 409, /dəyişib/);
    assert.equal(await answersKept(), answers);
    assert.deepEqual(await april(), M3(2, 2, 40, 2));
    assert.equal((await waitingRow("figures_differ")).token, row.token, "çek əvvəlki rəqəmindədir: müqayisə ilk göstərilən müqayisədir");

    // «21 beside the receipt of 20», as first shown: the answer is taken
    assert.deepEqual(await reviews.decideMatchReviews({ rows: on(row), decision: "same" }, admin), { decided: 1, remaining: 1 });
    assert.equal(await answersKept(), answers + 1);
    assert.deepEqual(await outcomes(book3, "Reyslər"), [[2, "duplicate", "decided_same"]]);
    assert.deepEqual(await april(), M3(2, 2, 40, 1));

    // printed once more: the day is matched again, the comparison is the one that was answered
    await db.update(haulingReceiptsTable).set({ printCount: 2, lastPrintedAt: new Date("2026-04-07T10:00:00+04:00") }).where(l7);
    assert.deepEqual(await resolve.liveChangedDays(), ["2026-04-07"]);
    await resolve.refreshLiveChanges();
    assert.deepEqual(await outcomes(book3, "Reyslər"), [[2, "duplicate", "decided_same"]]);
    assert.deepEqual(await april(), M3(2, 2, 40, 1));

    // 20 → 200 m³: «21 is the receipt of 20» was answered, «21 is the receipt of 200» never was
    await db.update(haulingReceiptsTable).set({ quantity: 200 }).where(l7);
    await resolve.refreshLiveChanges();
    assert.deepEqual(await outcomes(book3, "Reyslər"), [[2, "review", "figures_differ"]]);
    assert.deepEqual(await april(), M3(2, 2, 220, 2));
    assert.deepEqual(await sourcesOf("Ç-3002", "2026-04-07"), ["live*"]);

    // back at 20: the answer given for that comparison is found again
    await db.update(haulingReceiptsTable).set({ quantity: 20 }).where(l7);
    await resolve.refreshLiveChanges();
    assert.deepEqual(await outcomes(book3, "Reyslər"), [[2, "duplicate", "decided_same"]]);
    assert.deepEqual(await april(), M3(2, 2, 40, 1));
    assert.deepEqual(await resolve.unsettledDays(), []);
  });

  test("iki faylın verdiyi eyni dövr cəmi bir dəfə sayılır; sayılan fayl geri çəkiləndə cəm o biri fayldan sayılır", async () => {
    files.totalsA = await workbook([{ name: "Aylıq cəm", rows: [["Dövr", "Cəm"], ["Aprel 2026", 500]] }]);
    files.totalsB = await workbook([{ name: "Aylıq cəm", rows: [["Dövr", "Cəm"], ["Aprel 2026", 500], ["May 2026", 640]] }]);
    totalsA = await importBook(files.totalsA, TOTALS_A);
    totalsB = await importBook(files.totalsB, TOTALS_B);
    assert.deepEqual(await outcomes(totalsA, "Aylıq cəm"), [[2, "total", "period_total"]]);
    assert.deepEqual(await outcomes(totalsB, "Aylıq cəm"), [
      [2, "duplicate", "same_total"],
      [3, "total", "period_total"],
    ]);
    assert.deepEqual(await aprilTotals(), [[TOTALS_A, "Aprel 2026", "2026-04-01", "2026-04-30", 500, "m³", 2, 40]]);
    // Both distinct period ranges must retain their own detail, including a
    // range with no operations. Selected filters must not narrow these totals.
    const both = await queries.overview({ dateFrom: "2026-04-01", dateTo: "2026-05-31", point: "unlisted point" });
    assert.equal(both.trips, 0);
    assert.deepEqual(both.periodTotals.map((t) => [t.periodFrom, t.periodTo, t.detailTrips, t.detailQuantity]), [
      ["2026-04-01", "2026-04-30", 2, 40],
      ["2026-05-01", "2026-05-31", 0, null],
    ]);

    await withdrawHaulingSession((await imports.loadSession(totalsA))!, admin);
    assert.deepEqual(await outcomes(totalsB, "Aylıq cəm"), [
      [2, "total", "period_total"],
      [3, "total", "period_total"],
    ]);
    assert.deepEqual(await aprilTotals(), [[TOTALS_B, "Aprel 2026", "2026-04-01", "2026-04-30", 500, "m³", 2, 40]]);

    // the withdrawn file uploaded again: now its line is the one that repeats
    totalsA = await importBook(files.totalsA, TOTALS_A);
    assert.deepEqual(await outcomes(totalsA, "Aylıq cəm"), [[2, "duplicate", "same_total"]]);
    assert.deepEqual(await aprilTotals(), [[TOTALS_B, "Aprel 2026", "2026-04-01", "2026-04-30", 500, "m³", 2, 40]]);
    // trips are untouched by any of it
    assert.deepEqual(await april(), M3(2, 2, 40, 1));
  });

  test("live change scan includes a new, moved and removed receipt across Baku midnight", async () => {
    const ext = eq(haulingReceiptsTable.extId, "r-9001");
    await db.insert(haulingReceiptsTable).values(
      receipt("9001", "2026-07-01T23:59", "99-ZZ-901", "Test", "Ada", 12),
    );
    try {
      assert.deepEqual(await resolve.liveChangedDays(), ["2026-07-01"]);
      await resolve.refreshLiveChanges();
      assert.deepEqual(await resolve.liveChangedDays(), []);
      await db.update(haulingReceiptsTable).set({
        unloadedAt: new Date("2026-07-01T20:00:00.001Z"),
      }).where(ext);
      assert.deepEqual(await resolve.liveChangedDays(), ["2026-07-01", "2026-07-02"]);
      await resolve.refreshLiveChanges();
      await db.delete(haulingReceiptsTable).where(ext);
      assert.deepEqual(await resolve.liveChangedDays(), ["2026-07-02"]);
      await resolve.refreshLiveChanges();
      assert.deepEqual(await resolve.liveChangedDays(), []);
    } finally {
      await db.delete(haulingReceiptsTable).where(ext);
      await resolve.refreshLiveChanges();
    }
  });

  test("ilkin sıfırlama çekləri silir, Daşınmanın tarixi fayllarına isə toxunmur", async () => {
    const reset = await import("../../initial-reset");
    const book1 = (await imports.listSessions("hauling")).find((x) => x.fileName === BOOK1_NAME)!.id;
    await captureXlsx(reset.downloadResetExport);
    await reset.runInitialReset({ phrase: reset.RESET_PHRASE, restorePointConfirmed: true });
    await imports.whenIdle();

    assert.equal(Number((await db.select({ n: count() }).from(haulingReceiptsTable))[0]!.n), 0);
    // every workbook is still processed and none is started again
    assert.deepEqual(
      (await imports.listSessions("hauling")).map((x) => [x.fileName, x.status]).sort(),
      [[BOOK1_NAME, "done"], [BOOK3_NAME, "done"], [TOTALS_A, "done"], [TOTALS_B, "done"]].sort(),
    );
    // rows that are no trips keep what they were; trips are matched again without the receipts
    assert.deepEqual(await outcomes(book1, "Reyslər"), [
      [2, "record", "own_operation"],
      [3, "record", "own_operation"],
      [4, "record", "own_operation"],
      [5, "record", "own_operation"],
      [6, "record", "own_operation"],
      [7, "record", "own_operation"],
      [8, "record", "own_operation"],
      [9, "record", "own_operation"],
      [10, "total", "total_row"],
    ]);
    assert.deepEqual(await outcomes(book1, "Aylıq cəm"), [[2, "total", "period_total"]]);
    assert.deepEqual(await outcomes(book3, "Reyslər"), [[2, "record", "own_operation"]]);
    assert.deepEqual(await outcomes(totalsB, "Aylıq cəm"), [
      [2, "total", "period_total"],
      [3, "total", "period_total"],
    ]);
    assert.deepEqual(await outcomes(totalsA, "Aylıq cəm"), [[2, "duplicate", "same_total"]]);

    // March: rows 2–9 (8 · 10 · 172) + contractor line 6 (2 · 31) + line 7 (3 · 54); line 5 waits. April: one contractor line (1 · 20) + workbook row (1 · 21); the other contractor's line waits.
    assert.deepEqual(await figures(), M3(10, 15, 257, 2));
    assert.deepEqual(await april(), M3(2, 2, 41, 2));
    assert.deepEqual(
      (await queries.overview(MARCH)).periodTotals.map((t) => [t.fileName, t.periodLabel, t.value, t.unitText, t.detailTrips, t.detailQuantity]),
      [[BOOK1_NAME, "Mart 2026", 300, "m³", 15, 257]],
    );
    assert.deepEqual(await aprilTotals(), [[TOTALS_B, "Aprel 2026", "2026-04-01", "2026-04-30", 500, "m³", 2, 41]]);
    assert.deepEqual(await resolve.unsettledDays(), []);
  });
});
