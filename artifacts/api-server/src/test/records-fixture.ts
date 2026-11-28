/**
 * Fixed weighbridge dataset for `src/lib/records.test.ts`.
 *
 * 25 records: 15 "live" ones created through the real record functions (R1–R15)
 * and the 10 that the real historical import makes from the 12 rows of a
 * workbook of the old bookkeeping (A1–A12; A6 and A8 are set aside as error rows).
 * Every expected value in the test is derived from the tables below by hand —
 * when the logic changes, recompute here, never copy from the test output.
 *
 * Times are Baku local (UTC+4). Plates are typed with dashes and stored
 * normalised ("10-AA-001" → "10AA001").
 *
 * A weight is never a typed number: every Brutto / Tara below is an indicator
 * reading (the stable gross frame showing that many kilograms, see `reading()`).
 * All readings of a record are kept; the last one of each kind is the one
 * calculated with unless somebody chooses another.
 *
 * Live records (actor · type · direction · entry → exit · plate · product · readings)
 *   R1  op_1c  scale    in       16.03 08:10 → 09:05  10AA001  Qum       gross 24500 at entry, tare 9500 at exit → net 15000
 *   R2  op_1c  scale    out      16.03 10:00 → 11:30  10AA002  Çınqıl    tare 11000 at entry, gross 27400 at exit → net 16400
 *   R3  op_1c  scale    in       16.03 23:50 → 17.03 00:20  10AA001  Qum  gross 25000 at entry; at exit tare 9480, read again 9500 → net 15500 (make from the card: KamAZ)
 *   R4  op_1c  scale    internal 17.03 07:45 → (on site) 10AA003  Torpaq  at entry gross 11900 (truck half on the platform), read again 30000, tare 12000 → net 18000;
 *       choosing the first gross reading later is refused (11900 < tare 12000)
 *   R5  op_1c  scale    in       17.03 09:30 → 10:15  10AA002  Qum       gross 26000 / tare 11000 → net 15000; admin edits driver → "Elnur Qasımov" (v3)
 *   R6  op_1c  scale    in       17.03 14:00 → 14:40  10AA004  Sement    gross 31200 + tare 13200 at entry → net 18000, leaves without a new reading; admin cancels "Səhv qeyd" (v3)
 *   R7  op_1c  scale    in       18.03 08:00 → 08:50  10AA003  Torpaq    gross 29000 + tare 12100 at entry (net 16900), tare read again at exit 12000 → net 17000; correction project → "Aypara layihəsi" (v3)
 *   R8  super  scale    in       18.03 09:30 → 10:10  10AA005  Daş       tare 10000 / gross 24000 → net 14000; no history rows (Super Admin leaves no trace)
 *   R9  op_excel invoice  in     16.03 09:00          20BB010  QM-1001   2 lines: Armatur Ø12 2.5 ton, Mismar 20 kisə; document weight 2600
 *   R10 op_excel invoice  in     16.03 15:20          20BB011  QM-1002   Kabel 300 metr
 *   R11 op_excel act      out    exit 17.03 11:00     20BB012  AKT-77    Taxta tullantısı 1, no driver; cancelled "Təkrar" then restored (v3, active)
 *   R12 op_excel machinery in    17.03 13:30          30CC020  Ekskavator  quantity auto 1 ədəd
 *   R13 op_excel customs  in     18.03 10:30          20BB013  GB-2026-55  Keramik plitə 1200 m², document weight 18000
 *   R14 op_excel entry_decl (in forced) 18.03 12:00   20BB014  GD-301    Metal profil 4 ton
 *   R15 op_excel release_act (out forced) exit 18.03 16:45  20BB015  BA-12  Boş taralar 40 ədəd, no make
 *
 * Stored readings: R1 2, R2 2, R3 3, R4 3, R5 2, R6 2, R7 3, R8 2 → 19.
 * Receipt numbers: the weighbridge records take them in creation order, R1 → …-000001 … R8 → …-000008
 * (the two digits in front are the Baku year the test runs in); every other record has none.
 *
 * Live scale Netto: 15000 + 16400 + 15500 + 18000 + 15000 + 18000 + 17000 + 14000 = 128 900 (cancelled R6 included — the export shows it marked)
 * Live Brutto: 24500 + 27400 + 25000 + 30000 + 26000 + 31200 + 29000 + 24000 = 217 100; live Tara: 9500 + 11000 + 9500 + 12000 + 11000 + 13200 + 12000 + 10000 = 88 200
 *
 * Historical workbook (title row, header row = the 22 export columns, then 12 data rows → sheet rows 3–14), February 2026.
 * «Tarix» is the day of the operation, «Giriş vaxtı» / «Çıxış vaxtı» the moments. A record keeps what its row says and
 * nothing else: a time the row does not give stays empty, a name stays as written, no make is read in from the vehicle card.
 *   A1  row 3   scale   in   02.02 08:12 → 09:01  10AA001  Qum     tare 9500 / gross 24300 / net 14800; the cell under «Qəbz №» ("Q-5501") is kept as the receipt number of the source
 *   A2  row 4   scale   out  02.02 10:30 → 11:20  10AA002  Çınqıl  11000 / 27000 / 15000 — Netto ≠ 16000: the Netto of the source is kept, warning netto_mismatch
 *   A3  row 5   invoice in   03.02 09:15          20BB010  QM-0001 Armatur Ø12 2,5 ton, doc weight 2600, received by "Anbardar Məmməd"
 *   A4  row 6   invoice in   03.02 11:00          20BB011  qm-0001 Kabel 300 metr — the № of A3 in another spelling on another vehicle: a record of its own; no make in the row → none
 *   A5  row 7   invoice in   04.02 08:40          20BB016  QM-1002 Boya 15 litr — the № of live R10 on another day and vehicle: a record of its own
 *   A6  row 8   (empty type) 04.02 12:00          40DD040  Müxtəlif — set aside: type_empty, no record
 *   A7  row 9   invoice in   05.02 09:00          20BB017  (no №)  Sement 40 kisə, no driver — a record all the same: nothing is demanded from a historical row
 *   A8  row 10  scale   in   05.02 14:00 → 14:30  10AA004  Sement  1 "qutu", tare 13200, Brutto "abc", net 18000 — set aside: number_unreadable, no record
 *   A9  row 11  act     out  06.02, no entry time → 10:00  20BB012  AKT-5  Taxta, no driver, no make
 *   A10 row 12  machinery internal 06.02 15:00    30CC020  Ekskavator 1 ədəd; make as written (JCB), not the card's (JCB 3CX)
 *   A11 row 13  release_act (out) 07.02, no entry time → 17:05  20BB015  BA-3  Boş taralar 40 ədəd
 *   A12 row 14  entry_decl (in) 08.02, entry time "səhər" — not a time: no entry time, warning entry_time_unreadable; 20BB014  GD-9  Metal profil 4 ton
 *
 * Dry run: 12 rows → 10 records (scale 2, invoice 4, act 1, machinery 1, release_act 1, entry_decl 1), 2 error rows, 2 warnings.
 * Run: 10 records, all `active` with origin `historical_excel`, 10 lines, 10 "import" versions; no readings, no receipt numbers of the panel.
 * Historical Netto: 14800 + 15000 = 29 800; Brutto: 24300 + 27000 = 51 300; Tara: 9500 + 11000 = 20 500.
 *
 * Whole export: 26 data rows (R9 has two lines) after the 5 header rows → 31 rows;
 * Netto 128 900 + 29 800 = 158 700; Brutto 217 100 + 51 300 = 268 400; Tara 88 200 + 20 500 = 108 700;
 * Miqdar: live 2.5 + 20 + 300 + 1 + 1 + 1200 + 4 + 40 = 1568.5, historical 2.5 + 300 + 15 + 40 + 1 + 40 + 4 = 402.5 → 1971.
 * Scope: op_1c sees 8 live + A1 A2 = 10; op_excel sees R9–R15 + A3 A4 A5 A7 A9 A10 A11 A12 = 15; admins 25.
 * On site: R4 only.
 */
import type { ReadingKind, Role } from "@workspace/db";
import { stableGrossHex } from "@workspace/scale/testing";
import type { ReadingInput, RecordInput } from "../lib/records";
import { parseBakuDateTime } from "../lib/time";

export const baku = (s: string): Date => {
  const d = parseBakuDateTime(s);
  if (!d) throw new Error(`Yanlış fixture tarixi: ${s}`);
  return d;
};

/**
 * A reading as the panel sends it: the indicator's stable gross frame showing
 * `kg`, the number the panel decoded from it, the moment it was taken (Baku
 * local) and the key the browser made for it.
 */
export function reading(owner: string, kind: ReadingKind, kg: number, at: string): ReadingInput {
  return { kind, rawHex: stableGrossHex(kg), weightKg: kg, readAt: baku(at), clientKey: `${owner}/${kind}/${kg}/${at}` };
}

/** Receipt number of the n-th weighbridge record created in the test database. */
export function receiptNo(n: number): string {
  const yy = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Baku", year: "2-digit" }).format(new Date());
  return `${yy}-${String(n).padStart(6, "0")}`;
}

export const EXPECTED_READING_COUNT = 19;

export type UserKey = "op1c" | "opx" | "admin" | "super" | "manager";

export const TEST_USERS: { key: UserKey; username: string; fullName: string; role: Role }[] = [
  { key: "op1c", username: "t_op1c", fullName: "Elçin Operator", role: "op_1c" },
  { key: "opx", username: "t_opx", fullName: "Aygün Operator", role: "op_excel" },
  { key: "admin", username: "t_admin", fullName: "Admin İstifadəçi", role: "admin" },
  { key: "super", username: "t_super", fullName: "Super Admin", role: "super_admin" },
  { key: "manager", username: "t_manager", fullName: "Rəhbər Şəxs", role: "manager" },
];

export type LiveKey = `R${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15}`;

export type LiveFixture = {
  key: LiveKey;
  actor: UserKey;
  input: RecordInput;
  /** The way out (scale records): the exit time and whatever was read from the indicator then. */
  exit?: { actor: UserKey; exitAt: Date; readings?: ReadingInput[] };
};

export const LIVE_RECORDS: LiveFixture[] = [
  {
    key: "R1",
    actor: "op1c",
    input: {
      operationType: "scale",
      direction: "in",
      entryAt: baku("16.03.2026 08:10"),
      plateNumber: "10-AA-001",
      vehicleMake: "KamAZ",
      driverName: "Rəşad Əliyev",
      senderCompanyName: "Qum Karxanası MMC",
      projectName: "Ada layihəsi",
      readings: [reading("R1", "gross", 24500, "16.03.2026 08:10")],
      lines: [{ productName: "Qum" }],
    },
    exit: { actor: "op1c", exitAt: baku("16.03.2026 09:05"), readings: [reading("R1", "tare", 9500, "16.03.2026 09:05")] },
  },
  {
    key: "R2",
    actor: "op1c",
    input: {
      operationType: "scale",
      direction: "out",
      entryAt: baku("16.03.2026 10:00"),
      plateNumber: "10-AA-002",
      vehicleMake: "MAN",
      driverName: "Kamran Hüseynov",
      senderCompanyName: "SeaBreeze Anbar",
      projectName: "Aypara layihəsi",
      readings: [reading("R2", "tare", 11000, "16.03.2026 10:00")],
      lines: [{ productName: "Çınqıl" }],
    },
    exit: { actor: "op1c", exitAt: baku("16.03.2026 11:30"), readings: [reading("R2", "gross", 27400, "16.03.2026 11:30")] },
  },
  {
    key: "R3",
    actor: "op1c",
    input: {
      operationType: "scale",
      direction: "in",
      entryAt: baku("16.03.2026 23:50"),
      plateNumber: "10-AA-001",
      driverName: "Rəşad Əliyev",
      senderCompanyName: "Qum Karxanası MMC",
      projectName: "Ada layihəsi",
      readings: [reading("R3", "gross", 25000, "16.03.2026 23:50")],
      lines: [{ productName: "Qum" }],
    },
    exit: {
      actor: "op1c",
      exitAt: baku("17.03.2026 00:20"),
      // read twice on the way out: the second reading is the one calculated with
      readings: [reading("R3", "tare", 9480, "17.03.2026 00:19"), reading("R3", "tare", 9500, "17.03.2026 00:20")],
    },
  },
  {
    key: "R4",
    actor: "op1c",
    input: {
      operationType: "scale",
      direction: "internal",
      entryAt: baku("17.03.2026 07:45"),
      plateNumber: "10-AA-003",
      vehicleMake: "Howo",
      driverName: "Orxan Məmmədov",
      senderCompanyName: "SeaBreeze Anbar",
      projectName: "Ada layihəsi",
      readings: [
        reading("R4", "gross", 11900, "17.03.2026 07:45"), // the truck was not fully on the platform
        reading("R4", "gross", 30000, "17.03.2026 07:46"), // read again: this one is calculated with
        reading("R4", "tare", 12000, "17.03.2026 07:47"),
      ],
      lines: [{ productName: "Torpaq" }],
    },
  },
  {
    key: "R5",
    actor: "op1c",
    input: {
      operationType: "scale",
      direction: "in",
      entryAt: baku("17.03.2026 09:30"),
      plateNumber: "10-AA-002",
      driverName: "Kamran Hüseynov",
      senderCompanyName: "Qum Karxanası MMC",
      projectName: "Aypara layihəsi",
      readings: [reading("R5", "gross", 26000, "17.03.2026 09:30")],
      lines: [{ productName: "Qum" }],
    },
    exit: { actor: "op1c", exitAt: baku("17.03.2026 10:15"), readings: [reading("R5", "tare", 11000, "17.03.2026 10:15")] },
  },
  {
    key: "R6",
    actor: "op1c",
    input: {
      operationType: "scale",
      direction: "in",
      entryAt: baku("17.03.2026 14:00"),
      plateNumber: "10-AA-004",
      vehicleMake: "Shacman",
      driverName: "Tural İsmayılov",
      senderCompanyName: "Beton Zavodu ASC",
      projectName: "Ada layihəsi",
      readings: [reading("R6", "gross", 31200, "17.03.2026 14:00"), reading("R6", "tare", 13200, "17.03.2026 14:01")],
      lines: [{ productName: "Sement" }],
    },
    exit: { actor: "op1c", exitAt: baku("17.03.2026 14:40") },
  },
  {
    key: "R7",
    actor: "op1c",
    input: {
      operationType: "scale",
      direction: "in",
      entryAt: baku("18.03.2026 08:00"),
      plateNumber: "10-AA-003",
      driverName: "Orxan Məmmədov",
      senderCompanyName: "Qum Karxanası MMC",
      projectName: "Ada layihəsi",
      readings: [reading("R7", "gross", 29000, "18.03.2026 08:00"), reading("R7", "tare", 12100, "18.03.2026 08:01")],
      note: "Yük nəm idi",
      lines: [{ productName: "Torpaq" }],
    },
    exit: { actor: "op1c", exitAt: baku("18.03.2026 08:50"), readings: [reading("R7", "tare", 12000, "18.03.2026 08:50")] },
  },
  {
    key: "R8",
    actor: "super",
    input: {
      operationType: "scale",
      direction: "in",
      entryAt: baku("18.03.2026 09:30"),
      plateNumber: "10-AA-005",
      vehicleMake: "Volvo",
      driverName: "Vüqar Nəbiyev",
      senderCompanyName: "SeaBreeze Anbar",
      projectName: "Aypara layihəsi",
      readings: [reading("R8", "tare", 10000, "18.03.2026 09:30")],
      lines: [{ productName: "Daş" }],
    },
    exit: { actor: "super", exitAt: baku("18.03.2026 10:10"), readings: [reading("R8", "gross", 24000, "18.03.2026 10:10")] },
  },
  {
    key: "R9",
    actor: "opx",
    input: {
      operationType: "invoice",
      direction: "in",
      entryAt: baku("16.03.2026 09:00"),
      plateNumber: "20-BB-010",
      vehicleMake: "Ford Transit",
      driverName: "Səbuhi Rzayev",
      senderCompanyName: "Tikinti Təchizat MMC",
      receiverCompanyName: "SeaBreeze Construction",
      projectName: "Ada layihəsi",
      documentNo: "QM-1001",
      documentWeightKg: 2600,
      lines: [
        { productName: "Armatur Ø12", quantity: 2.5, unit: "ton" },
        { productName: "Mismar", quantity: 20, unit: "sack" },
      ],
    },
  },
  {
    key: "R10",
    actor: "opx",
    input: {
      operationType: "invoice",
      direction: "in",
      entryAt: baku("16.03.2026 15:20"),
      plateNumber: "20-BB-011",
      vehicleMake: "Iveco",
      driverName: "Nicat Babayev",
      senderCompanyName: "Elektrik Mağazası",
      receiverCompanyName: "SeaBreeze Construction",
      projectName: "Aypara layihəsi",
      documentNo: "QM-1002",
      lines: [{ productName: "Kabel", quantity: 300, unit: "m" }],
    },
  },
  {
    key: "R11",
    actor: "opx",
    input: {
      operationType: "act",
      direction: "out",
      exitAt: baku("17.03.2026 11:00"),
      plateNumber: "20-BB-012",
      vehicleMake: "Gazel",
      senderCompanyName: "SeaBreeze Construction",
      documentNo: "AKT-77",
      lines: [{ productName: "Taxta tullantısı", quantity: 1 }],
    },
  },
  {
    key: "R12",
    actor: "opx",
    input: {
      operationType: "machinery",
      direction: "in",
      entryAt: baku("17.03.2026 13:30"),
      plateNumber: "30-CC-020",
      vehicleMake: "JCB 3CX",
      driverName: "Fərid Həsənov",
      senderCompanyName: "İcarə Texnika MMC",
      lines: [{ productName: "Ekskavator" }],
    },
  },
  {
    key: "R13",
    actor: "opx",
    input: {
      operationType: "customs",
      direction: "in",
      entryAt: baku("18.03.2026 10:30"),
      plateNumber: "20-BB-013",
      vehicleMake: "DAF",
      driverName: "Ramil Cəfərov",
      senderCompanyName: "Türkiyə Tədarükçü",
      receiverCompanyName: "SeaBreeze Construction",
      projectName: "Ada layihəsi",
      documentNo: "GB-2026-55",
      documentWeightKg: 18000,
      lines: [{ productName: "Keramik plitə", quantity: 1200, unit: "m2" }],
    },
  },
  {
    key: "R14",
    actor: "opx",
    input: {
      operationType: "entry_decl",
      direction: "out", // ignored: a Giriş deklarasiyası is always "in"
      entryAt: baku("18.03.2026 12:00"),
      plateNumber: "20-BB-014",
      vehicleMake: "Scania",
      driverName: "Anar Quliyev",
      senderCompanyName: "Rusiya Metal",
      receiverCompanyName: "SeaBreeze Construction",
      projectName: "Aypara layihəsi",
      documentNo: "GD-301",
      lines: [{ productName: "Metal profil", quantity: 4, unit: "ton" }],
    },
  },
  {
    key: "R15",
    actor: "opx",
    input: {
      operationType: "release_act",
      exitAt: baku("18.03.2026 16:45"),
      plateNumber: "20-BB-015",
      driverName: "Elvin Salmanov",
      senderCompanyName: "SeaBreeze Construction",
      documentNo: "BA-12",
      lines: [{ productName: "Boş taralar", quantity: 40, unit: "pcs" }],
    },
  },
];

// ---------------------------------------------------------------- archive workbook

export const ARCHIVE_FILE_NAME = "arxiv-2026-02.xlsx";
export const ARCHIVE_TITLE_ROW = "SeaBreeze Construction — tərəzi arxivi, fevral 2026";
/** Sheet row of the first data row (1 = title, 2 = headers). */
export const ARCHIVE_FIRST_DATA_ROW = 3;

type ArchiveCell = string | number | Date;

/**
 * Cells in the order of the 22 export columns. The 13th, «Qəbz №», is the
 * receipt number of the old bookkeeping — A1 has one. Mostly text, as in the
 * real archive; A1's weights and A3's quantity are numeric cells and A2's
 * date is a real Excel date so the cell conversion is covered too.
 */
export const ARCHIVE_ROWS: ArchiveCell[][] = [
  // A1
  ["02.02.2026", "08:12", "09:01", "Tərəzi çəkisi", "Giriş", "10-AA-001", "KamAZ", "Rəşad Əliyev", "Qum Karxanası MMC", "", "Ada layihəsi", "", "Q-5501", "Qum", "", "", 9500, 24300, 14800, "", "", ""],
  // A2
  [new Date(Date.UTC(2026, 1, 2)), "10:30", "11:20", "Tərəzi çəkisi", "Çıxış", "10-AA-002", "MAN", "Kamran Hüseynov", "SeaBreeze Anbar", "", "Aypara layihəsi", "", "", "Çınqıl", "", "", "11000", "27000", "15000", "", "", ""],
  // A3
  ["03.02.2026", "09:15", "", "Qaimə", "Giriş", "20-BB-010", "Ford Transit", "Səbuhi Rzayev", "Tikinti Təchizat MMC", "SeaBreeze Construction", "Ada layihəsi", "QM-0001", "", "Armatur Ø12", 2.5, "ton", "", "", "", "2600", "Anbardar Məmməd", ""],
  // A4
  ["03.02.2026", "11:00", "", "Qaimə", "Giriş", "20-BB-011", "", "Nicat Babayev", "Elektrik Mağazası", "SeaBreeze Construction", "Aypara layihəsi", "qm-0001", "", "Kabel", "300", "metr", "", "", "", "", "", ""],
  // A5
  ["04.02.2026", "08:40", "", "Qaimə", "Giriş", "20-BB-016", "Hyundai Porter", "Elşən Vəliyev", "Boya Mərkəzi", "SeaBreeze Construction", "Ada layihəsi", "QM-1002", "", "Boya", "15", "litr", "", "", "", "", "", ""],
  // A6
  ["04.02.2026", "12:00", "", "", "", "40-DD-040", "", "Naməlum Sürücü", "", "", "", "", "", "Müxtəlif", "", "", "", "", "", "", "", ""],
  // A7
  ["05.02.2026", "09:00", "", "Qaimə", "Giriş", "20-BB-017", "", "", "Tikinti Təchizat MMC", "SeaBreeze Construction", "Ada layihəsi", "", "", "Sement", "40", "kisə", "", "", "", "", "", "Sürücü qeyd olunmayıb"],
  // A8
  ["05.02.2026", "14:00", "14:30", "Tərəzi çəkisi", "Giriş", "10-AA-004", "Shacman", "Tural İsmayılov", "Beton Zavodu ASC", "", "Ada layihəsi", "", "", "Sement", "1", "qutu", "13200", "abc", "18000", "", "", ""],
  // A9
  ["06.02.2026", "", "10:00", "Akt", "Çıxış", "20-BB-012", "", "", "SeaBreeze Construction", "", "", "AKT-5", "", "Taxta", "", "", "", "", "", "", "", ""],
  // A10
  ["06.02.2026", "15:00", "", "Texnika", "Daxili", "30-CC-020", "JCB", "Fərid Həsənov", "İcarə Texnika MMC", "", "", "", "", "Ekskavator", "1", "ədəd", "", "", "", "", "", ""],
  // A11
  ["07.02.2026", "", "17:05", "Buraxılış aktı", "", "20-BB-015", "", "Elvin Salmanov", "SeaBreeze Construction", "", "", "BA-3", "", "Boş taralar", "40", "ədəd", "", "", "", "", "", ""],
  // A12
  ["08.02.2026", "səhər", "", "Giriş deklarasiyası", "", "20-BB-014", "", "Anar Quliyev", "Rusiya Metal", "SeaBreeze Construction", "Aypara layihəsi", "GD-9", "", "Metal profil", "4", "ton", "", "", "", "", "", ""],
];

export const ARCHIVE_ROW_COUNT = ARCHIVE_ROWS.length;

/** Sheet row number of archive row Ak (1-based k). */
export const archiveRowNo = (k: number): number => ARCHIVE_FIRST_DATA_ROW + k - 1;

/** The archive rows that become records (1-based k of Ak); A6 and A8 are set aside. */
export const ARCHIVE_RECORD_KEYS = [1, 2, 3, 4, 5, 7, 9, 10, 11, 12] as const;
export const ARCHIVE_RECORD_COUNT = ARCHIVE_RECORD_KEYS.length;

/**
 * A cell as the import keeps it — text, exactly as read: a number as its
 * digits, a date cell as dd.mm.yyyy, an empty cell as nothing.
 */
export function archiveCellText(c: ArchiveCell): string | null {
  if (c === "") return null;
  if (c instanceof Date) {
    const two = (n: number) => String(n).padStart(2, "0");
    return `${two(c.getUTCDate())}.${two(c.getUTCMonth() + 1)}.${c.getUTCFullYear()}`;
  }
  return String(c);
}

/** What the dry run says the 12 rows would become. */
export const EXPECTED_PREVIEW = {
  rows: 12,
  records: 10,
  errors: 2,
  review: 0,
  duplicates: 0,
  totals: 0,
  notes: 0,
  periodTotals: 0,
  byType: { scale: 2, invoice: 4, act: 1, machinery: 1, release_act: 1, entry_decl: 1 },
  // equal counts are listed by the code of the reason
  reasons: [
    { outcome: "error", code: "number_unreadable", count: 1 },
    { outcome: "error", code: "type_empty", count: 1 },
  ],
  warnings: [
    { code: "entry_time_unreadable", count: 1 },
    { code: "netto_mismatch", count: 1 },
  ],
};

/** Rows set aside: sheet row, reason code, the reason as shown. */
export const EXPECTED_ERROR_ROWS: [number, string, string][] = [
  [archiveRowNo(6), "type_empty", "Əməliyyat növü boşdur"],
  [archiveRowNo(8), "number_unreadable", "Brutto: «abc» rəqəm deyil"],
];

/** Rows that became records with a warning: sheet row, its warnings. */
export const EXPECTED_WARNING_ROWS: [number, { code: string; message: string }[]][] = [
  [archiveRowNo(2), [{ code: "netto_mismatch", message: "Netto 15000 ≠ Brutto − Tara (16000)" }]],
  [archiveRowNo(12), [{ code: "entry_time_unreadable", message: "Giriş vaxtı oxunmadı: «səhər»" }]],
];

/** Stands in the summary below for the two cells that carry a moment of the run. */
export const REPORT_TIME = "(vaxt)";

/**
 * The «Xülasə» sheet of the import report, row by row (trailing empty cells
 * left out). Types are listed by count, equal counts in the order the panel
 * lists the types; reasons by count, equal counts by code.
 */
export const EXPECTED_REPORT_SUMMARY: (string | number | null)[][] = [
  ["İdxal hesabatı"],
  ["Fayl", ARCHIVE_FILE_NAME],
  ["Yüklənib", REPORT_TIME],
  ["Vəziyyət", "Emal edilib"],
  ["Orijinal fayl saxlanılıb", "Bəli"],
  ["Hesabat hazırlanıb", REPORT_TIME],
  [],
  ["Vərəq", "İdxala daxil edilib", "Vərəqin növü", "Başlıq sətri", "Sətir", "Qeyd yarandı", "Xətalı sətir", "Yoxlama gözləyir", "Təkrar — əlavə edilmədi", "Cəm sətri", "Qeyd sətri", "Emal edilməyib"],
  ["Arxiv", "Bəli", "Əməliyyat sətirləri", 2, 12, 10, 2, 0, 0, 0, 0, 0],
  ["İdxala daxil edilən vərəqlər üzrə", null, null, null, 12, 10, 2, 0, 0, 0, 0, 0],
  [],
  ["Yaranan qeydlər — əməliyyat növü üzrə", "Say"],
  ["Qaimə", 4],
  ["Tərəzi çəkisi", 2],
  ["Akt", 1],
  ["Texnika", 1],
  ["Giriş deklarasiyası", 1],
  ["Buraxılış aktı", 1],
  [],
  ["Qeyd yaranmayan sətirlər — səbəb üzrə", "Nəticə", "Sətir sayı"],
  ["Rəqəm oxunmadı", "Xətalı sətir", 1],
  ["Əməliyyat növü boşdur", "Xətalı sətir", 1],
  [],
  ["Saxlanılan dövr cəmləri", 0],
];

// ---------------------------------------------------------------- expected export

type ExportCell = string | number | null;

/**
 * The 26 data rows of the full export in the order the file lists them
 * (effective date, then id): the historical records of February first, then
 * the live records of March — R1, R9 (two lines), R2, R10, R3, R4, R5, R11,
 * R12, R6, R7, R8, R13, R14, R15. Empty cells are `null`. A live weighbridge
 * record shows its receipt number of the panel; a historical one — the number
 * its source wrote, when it wrote one.
 *
 * Columns: Tarix | Giriş | Çıxış | Növ | İstiqamət | NV № | Marka | Sürücü | Göndərən | Qəbul edən | Layihə | Sənəd № | Qəbz № | Mal | Miqdar | Vahid | Tara | Brutto | Netto | Sənəd çəki | Təhvil alan | Qeyd
 */
export const EXPECTED_EXPORT_ROWS: ExportCell[][] = [
  // --- historical (A6 and A8 made no record); a scale row of the source carries no unit — only live scale lines default to kq
  ["02.02.2026", "08:12", "09:01", "Tərəzi çəkisi", "Giriş", "10AA001", "KamAZ", "Rəşad Əliyev", "Qum Karxanası MMC", null, "Ada layihəsi", null, "Q-5501", "Qum", null, null, 9500, 24300, 14800, null, null, null], // A1
  ["02.02.2026", "10:30", "11:20", "Tərəzi çəkisi", "Çıxış", "10AA002", "MAN", "Kamran Hüseynov", "SeaBreeze Anbar", null, "Aypara layihəsi", null, null, "Çınqıl", null, null, 11000, 27000, 15000, null, null, null], // A2
  ["03.02.2026", "09:15", null, "Qaimə", "Giriş", "20BB010", "Ford Transit", "Səbuhi Rzayev", "Tikinti Təchizat MMC", "SeaBreeze Construction", "Ada layihəsi", "QM-0001", null, "Armatur Ø12", 2.5, "ton", null, null, null, 2600, "Anbardar Məmməd", null], // A3
  ["03.02.2026", "11:00", null, "Qaimə", "Giriş", "20BB011", null, "Nicat Babayev", "Elektrik Mağazası", "SeaBreeze Construction", "Aypara layihəsi", "qm-0001", null, "Kabel", 300, "metr", null, null, null, null, null, null], // A4
  ["04.02.2026", "08:40", null, "Qaimə", "Giriş", "20BB016", "Hyundai Porter", "Elşən Vəliyev", "Boya Mərkəzi", "SeaBreeze Construction", "Ada layihəsi", "QM-1002", null, "Boya", 15, "litr", null, null, null, null, null, null], // A5
  ["05.02.2026", "09:00", null, "Qaimə", "Giriş", "20BB017", null, null, "Tikinti Təchizat MMC", "SeaBreeze Construction", "Ada layihəsi", null, null, "Sement", 40, "kisə", null, null, null, null, null, "Sürücü qeyd olunmayıb"], // A7
  // A9 / A11 / A12: a time the source does not give stays empty; the row stands at its date all the same
  ["06.02.2026", null, "10:00", "Akt", "Çıxış", "20BB012", null, null, "SeaBreeze Construction", null, null, "AKT-5", null, "Taxta", null, null, null, null, null, null, null, null], // A9
  ["06.02.2026", "15:00", null, "Texnika", "Daxili", "30CC020", "JCB", "Fərid Həsənov", "İcarə Texnika MMC", null, null, null, null, "Ekskavator", 1, "ədəd", null, null, null, null, null, null], // A10
  ["07.02.2026", null, "17:05", "Buraxılış aktı", "Çıxış", "20BB015", null, "Elvin Salmanov", "SeaBreeze Construction", null, null, "BA-3", null, "Boş taralar", 40, "ədəd", null, null, null, null, null, null], // A11
  ["08.02.2026", null, null, "Giriş deklarasiyası", "Giriş", "20BB014", null, "Anar Quliyev", "Rusiya Metal", "SeaBreeze Construction", "Aypara layihəsi", "GD-9", null, "Metal profil", 4, "ton", null, null, null, null, null, null], // A12
  // --- live
  ["16.03.2026", "08:10", "09:05", "Tərəzi çəkisi", "Giriş", "10AA001", "KamAZ", "Rəşad Əliyev", "Qum Karxanası MMC", null, "Ada layihəsi", null, receiptNo(1), "Qum", null, "kq", 9500, 24500, 15000, null, null, null], // R1
  ["16.03.2026", "09:00", null, "Qaimə", "Giriş", "20BB010", "Ford Transit", "Səbuhi Rzayev", "Tikinti Təchizat MMC", "SeaBreeze Construction", "Ada layihəsi", "QM-1001", null, "Armatur Ø12", 2.5, "ton", null, null, null, 2600, null, null], // R9 line 1
  ["16.03.2026", "09:00", null, "Qaimə", "Giriş", "20BB010", "Ford Transit", "Səbuhi Rzayev", "Tikinti Təchizat MMC", "SeaBreeze Construction", "Ada layihəsi", "QM-1001", null, "Mismar", 20, "kisə", null, null, null, null, null, null], // R9 line 2 (the record's document weight stands on its first line only)
  ["16.03.2026", "10:00", "11:30", "Tərəzi çəkisi", "Çıxış", "10AA002", "MAN", "Kamran Hüseynov", "SeaBreeze Anbar", null, "Aypara layihəsi", null, receiptNo(2), "Çınqıl", null, "kq", 11000, 27400, 16400, null, null, null], // R2
  ["16.03.2026", "15:20", null, "Qaimə", "Giriş", "20BB011", "Iveco", "Nicat Babayev", "Elektrik Mağazası", "SeaBreeze Construction", "Aypara layihəsi", "QM-1002", null, "Kabel", 300, "metr", null, null, null, null, null, null], // R10
  ["16.03.2026", "23:50", "00:20", "Tərəzi çəkisi", "Giriş", "10AA001", "KamAZ", "Rəşad Əliyev", "Qum Karxanası MMC", null, "Ada layihəsi", null, receiptNo(3), "Qum", null, "kq", 9500, 25000, 15500, null, null, null], // R3
  ["17.03.2026", "07:45", null, "Tərəzi çəkisi", "Daxili", "10AA003", "Howo", "Orxan Məmmədov", "SeaBreeze Anbar", null, "Ada layihəsi", null, receiptNo(4), "Torpaq", null, "kq", 12000, 30000, 18000, null, null, null], // R4
  ["17.03.2026", "09:30", "10:15", "Tərəzi çəkisi", "Giriş", "10AA002", "MAN", "Elnur Qasımov", "Qum Karxanası MMC", null, "Aypara layihəsi", null, receiptNo(5), "Qum", null, "kq", 11000, 26000, 15000, null, null, null], // R5 (edited driver)
  ["17.03.2026", null, "11:00", "Akt", "Çıxış", "20BB012", "Gazel", null, "SeaBreeze Construction", null, null, "AKT-77", null, "Taxta tullantısı", 1, null, null, null, null, null, null, null], // R11 (restored)
  ["17.03.2026", "13:30", null, "Texnika", "Giriş", "30CC020", "JCB 3CX", "Fərid Həsənov", "İcarə Texnika MMC", null, null, null, null, "Ekskavator", 1, "ədəd", null, null, null, null, null, null], // R12
  ["17.03.2026", "14:00", "14:40", "Tərəzi çəkisi", "Giriş", "10AA004", "Shacman", "Tural İsmayılov", "Beton Zavodu ASC", null, "Ada layihəsi", null, receiptNo(6), "Sement", null, "kq", 13200, 31200, 18000, null, null, "LƏĞV EDİLİB (Səhv qeyd)"], // R6 (cancelled)
  ["18.03.2026", "08:00", "08:50", "Tərəzi çəkisi", "Giriş", "10AA003", "Howo", "Orxan Məmmədov", "Qum Karxanası MMC", null, "Aypara layihəsi", null, receiptNo(7), "Torpaq", null, "kq", 12000, 29000, 17000, null, null, "Yük nəm idi"], // R7 (corrected project)
  ["18.03.2026", "09:30", "10:10", "Tərəzi çəkisi", "Giriş", "10AA005", "Volvo", "Vüqar Nəbiyev", "SeaBreeze Anbar", null, "Aypara layihəsi", null, receiptNo(8), "Daş", null, "kq", 10000, 24000, 14000, null, null, null], // R8
  ["18.03.2026", "10:30", null, "Gömrük bəyannaməsi", "Giriş", "20BB013", "DAF", "Ramil Cəfərov", "Türkiyə Tədarükçü", "SeaBreeze Construction", "Ada layihəsi", "GB-2026-55", null, "Keramik plitə", 1200, "m²", null, null, null, 18000, null, null], // R13
  ["18.03.2026", "12:00", null, "Giriş deklarasiyası", "Giriş", "20BB014", "Scania", "Anar Quliyev", "Rusiya Metal", "SeaBreeze Construction", "Aypara layihəsi", "GD-301", null, "Metal profil", 4, "ton", null, null, null, null, null, null], // R14
  ["18.03.2026", null, "16:45", "Buraxılış aktı", "Çıxış", "20BB015", null, "Elvin Salmanov", "SeaBreeze Construction", null, null, "BA-12", null, "Boş taralar", 40, "ədəd", null, null, null, null, null, null], // R15
];

export const EXPECTED_EXPORT = {
  dataRows: 26,
  headerRows: 5,
  netKg: 158_700,
  grossKg: 268_400,
  tareKg: 108_700,
  quantity: 1_971,
};

export const EXPECTED_SCOPE = { op1c: 10, opx: 15, all: 25, onSiteScale: 1 };
