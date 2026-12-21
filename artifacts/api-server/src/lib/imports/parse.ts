import { POST_REGISTER_FLAG, registerType } from "./post-register";
/**
 * Reading one row of a historical Excel sheet: which column is what, whether
 * the row is an operation at all, and — when it is — the values a record is
 * made from. Nothing here touches the database, and nothing is assumed for a
 * value the source does not give: an empty cell stays empty, an unreadable
 * weight sets the row aside instead of becoming a guess.
 */
import { createHash } from "node:crypto";
import type { Direction, ImportSheetKind, ImportWeightUnit, OperationType, Unit } from "@workspace/db";
import {
  IMPORT_TARGET_LABELS,
  IMPORT_TOTAL_TARGET_LABELS,
  OPERATION_TYPE_LABELS,
  UNIT_LABELS,
  type ImportTarget,
  type ImportTotalTarget,
} from "../meta";
import { bakuDayStart, parseTimeOnly } from "../time";
import { cleanName, normalizePlate } from "../text";
import { parseNumberCell } from "../xlsx-cells";

// ---------------------------------------------------------------- types

/** The types a historical row can become; «Təyin edilməyib» is never one of them. */
export const IMPORT_TYPES = ["scale", "invoice", "act", "machinery", "customs", "entry_decl", "release_act"] as const;
export type ImportOperationType = (typeof IMPORT_TYPES)[number];

export function isImportType(v: unknown): v is ImportOperationType {
  return typeof v === "string" && (IMPORT_TYPES as readonly string[]).includes(v);
}

export type SheetSettings = {
  kind: ImportSheetKind;
  headers: string[];
  /** column header → target key, "" — not used */
  mapping: Record<string, string>;
  /** type cell as written → operation type, "" — not decided */
  typeMapping: Record<string, string>;
  defaultType: OperationType | null;
  weightUnit: ImportWeightUnit;
  totalUnit: string | null;
};

export type RowWarning = { code: string; message: string };

export type ParsedOperation = {
  operationType: OperationType;
  direction: Direction | null;
  /** The day of the operation, Baku midnight. */
  operationDate: Date;
  entryAt: Date | null;
  exitAt: Date | null;
  /** Normalised; empty when the source has no plate. */
  plateNumber: string;
  vehicleMake: string | null;
  driverName: string | null;
  driverPhone: string | null;
  senderCompany: string | null;
  receiverCompany: string | null;
  project: string | null;
  documentNo: string | null;
  originalReceiptNo: string | null;
  order1cNo: string | null;
  productName: string | null;
  quantity: number | null;
  unit: Unit | null;
  unitText: string | null;
  tareKg: number | null;
  grossKg: number | null;
  netKg: number | null;
  documentWeightKg: number | null;
  receivedBy: string | null;
  note: string | null;
};

export type ParsedPeriodTotal = {
  periodLabel: string;
  /** YYYY-MM-DD, when the period can be read as dates */
  periodFrom: string | null;
  periodTo: string | null;
  label: string | null;
  value: number;
  unitText: string | null;
};

/**
 * What one source row is on its own, before it is compared with what the
 * system already holds. `record` here means "an operation that can be made";
 * whether it repeats an existing one is decided by the caller.
 */
export type RowResult = {
  outcome: "record" | "error" | "total" | "note";
  /** Empty for `record`. */
  code: string | null;
  reason: string | null;
  warnings: RowWarning[];
  op: ParsedOperation | null;
  /** Filled for a row of a period-totals sheet (`total` / `period_total`). */
  totals: ParsedPeriodTotal[];
  signature: string | null;
  identityKey: string | null;
};

/** The person who kept the bookkeeping stays at the front of the note — the panel has no such field. */
export const REGISTRAR_NOTE_PREFIX = "Qeydiyyatı aparan: ";

// ---------------------------------------------------------------- labels

/** Why a row got its result — shown in the summary, the lists and the report. */
export const REASON_LABELS: Record<string, string> = {
  type_empty: "Əməliyyat növü boşdur",
  type_unknown: "Əməliyyat növü təyin edilməyib",
  date_missing: "Tarix yoxdur",
  date_unreadable: "Tarix oxunmadı",
  number_unreadable: "Rəqəm oxunmadı",
  weight_negative: "Çəki mənfidir",
  quantity_negative: "Miqdar mənfidir",
  scale_no_weight: "Tərəzi çəkisində Tara, Brutto və Netto yoxdur",
  period_missing: "Dövr göstərilməyib",
  failed: "Emal zamanı xəta",
  total_row: "Cəm sətri",
  total_unlabelled: "Adsız cəm sətri (yalnız rəqəmlər)",
  period_total: "Dövr cəmi",
  header_repeat: "Təkrarlanan başlıq sətri",
  note_row: "Qeyd sətri (əməliyyat deyil)",
  same_values: "Eyni əməliyyat artıq sistemdədir",
  same_values_extra: "Eyni dəyərli əməliyyat artıq sistemdədir — bu vərəqdə ondan çox dəfə təkrarlanır",
  same_total: "Eyni dövr cəmi artıq saxlanılıb",
  decided_same: "Yoxlamada eyni əməliyyat sayıldı",
  same_identity: "Eyni tarix, NV və sənəd üzrə fərqli dəyərli əməliyyat var",
  panel_record: "Paneldə eyni tarix, NV və sənəd üzrə qeyd var",
};

export const WARNING_LABELS: Record<string, string> = {
  netto_mismatch: "Netto ≠ Brutto − Tara",
  netto_computed: "Netto mənbədə yoxdur — Brutto − Tara kimi hesablanıb",
  entry_time_unreadable: "Giriş vaxtı oxunmadı",
  exit_time_unreadable: "Çıxış vaxtı oxunmadı",
  entry_date_only: "Giriş üçün saat yoxdur",
  exit_date_only: "Çıxış üçün saat yoxdur",
  exit_before_entry: "Çıxış vaxtı giriş vaxtından əvvəldir",
  direction_unrecognised: "İstiqamət tanınmadı",
  quantity_without_product: "Miqdar var, malın adı yoxdur",
};

export function reasonLabel(code: string | null | undefined): string {
  return code ? (REASON_LABELS[code] ?? code) : "";
}

export function warningLabel(code: string): string {
  return WARNING_LABELS[code] ?? code;
}

// ---------------------------------------------------------------- text helpers

/** Lower-cases Azerbaijani text; the dotted capital İ must not become "i" + a combining dot. */
export function lower(s: string): string {
  return s.replace(/İ/g, "i").toLowerCase();
}

function clean(s: string | null | undefined): string {
  return cleanName(s) ?? "";
}

/** A value as compared between rows: case and spacing do not make two rows different. */
function norm(s: string | null | undefined): string {
  return lower(clean(s));
}

/** The same comparison form for values that come from records instead of source rows. */
export function normText(s: string | null | undefined): string {
  return norm(s);
}

export function normHeader(h: string): string {
  return lower(h)
    .replace(/№/g, " no ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sha(parts: unknown[]): string {
  return createHash("sha1").update(JSON.stringify(parts)).digest("hex");
}

function fmtNum(n: number | null): string {
  return n === null ? "" : String(Math.round(n * 1000) / 1000);
}

// ---------------------------------------------------------------- targets

export const DETAIL_TARGETS = Object.keys(IMPORT_TARGET_LABELS) as ImportTarget[];
export const TOTAL_TARGETS = Object.keys(IMPORT_TOTAL_TARGET_LABELS) as ImportTotalTarget[];

export function isTarget(kind: ImportSheetKind, key: string): boolean {
  return kind === "detail"
    ? (DETAIL_TARGETS as string[]).includes(key)
    : (TOTAL_TARGETS as string[]).includes(key);
}

export function targetLabel(kind: ImportSheetKind, key: string): string {
  const labels: Record<string, string> = kind === "detail" ? IMPORT_TARGET_LABELS : IMPORT_TOTAL_TARGET_LABELS;
  return labels[key] ?? key;
}

/** How many columns may carry one target: a date and a time column for entry / exit, any number of notes and totals. */
export function targetLimit(kind: ImportSheetKind, key: string): number {
  if (kind === "detail") {
    if (key === "entryAt" || key === "exitAt") return 2;
    if (key === "note") return Number.POSITIVE_INFINITY;
    return 1;
  }
  return key === "totalValue" ? Number.POSITIVE_INFINITY : 1;
}

/** First reason the column mapping cannot be used, or null. */
export function mappingProblem(kind: ImportSheetKind, headers: string[], mapping: Record<string, string>): string | null {
  const used = new Map<string, number>();
  for (const [header, key] of Object.entries(mapping)) {
    if (!key) continue;
    if (!headers.includes(header)) return `«${header}» adlı sütun bu vərəqdə yoxdur`;
    if (!isTarget(kind, key)) return `«${header}» sütunu üçün seçim tanınmadı`;
    used.set(key, (used.get(key) ?? 0) + 1);
  }
  for (const [key, n] of used) {
    const limit = targetLimit(kind, key);
    if (n > limit)
      return limit === 1
        ? `«${targetLabel(kind, key)}» yalnız bir sütuna təyin edilə bilər`
        : `«${targetLabel(kind, key)}» ən çox ${limit} sütuna təyin edilə bilər`;
  }
  return null;
}

/** What a sheet still lacks before its rows can be processed, or null. */
export function sheetProblem(sheet: SheetSettings): string | null {
  const keys = new Set(Object.values(sheet.mapping).filter(Boolean));
  if (sheet.kind === "detail") {
    if (!keys.has("operationDate") && !keys.has("entryAt") && !keys.has("exitAt")) return "tarix sütunu seçilməyib";
    if (!keys.has("operationTypeLabel") && !sheet.defaultType)
      return "əməliyyat növü sütunu və ya bütün vərəq üçün növ seçilməyib";
    return null;
  }
  if (!keys.has("totalValue")) return "cəm sütunu seçilməyib";
  if (!keys.has("periodLabel") && !keys.has("periodFrom")) return "dövr sütunu seçilməyib";
  return null;
}

// ---------------------------------------------------------------- mapping suggestion

const DETAIL_SUGGESTIONS: [RegExp, ImportTarget][] = [
  [/^(tarix|date|g[üu]n)$/, "operationDate"],
  [/giri[sş] (vaxt|tarix|saat)/, "entryAt"],
  [/[cç][ıi]x[ıi][sş] (vaxt|tarix|saat)/, "exitAt"],
  [/[əe]m[əe]liyyat(([ıi]n)? ad|[ıi]? n[öo]v)|n[öo]v[üu]?$|s[əe]n[əe]d n[öo]v|tip/, "operationTypeLabel"],
  [/istiqam[əe]t/, "direction"],
  // «Qeydiyyatı aparanın adı» is the registrar, not a plate — test it first
  [/qeydiyyat[ıi]n?[ıi]? aparan|qeyd[əe] alan|operator/, "registrarName"],
  [/(nv|n[əe]qliyyat( vasit[əe]si(nin)?)?|ma[sş][ıi]n([ıi]n)?|d[öo]vl[əe]t) ?(no|n[öo]mr)|^n[öo]mr[əe]$|qeydiyyat/, "plateNumber"],
  [/marka/, "vehicleMake"],
  [/s[üu]r[üu]c[üu](n[üu]n)? (tel|telefon)|telefon/, "driverPhone"],
  [/s[üu]r[üu]c[üu]/, "driverName"],
  [/g[öo]nd[əe]r[əe]n/, "senderCompany"],
  [/q[əe]bul ed[əe]n|al[ıi]c[ıi]/, "receiverCompany"],
  [/layih[əe]|obyekt/, "project"],
  [/sifari[sş]/, "order1cNo"],
  [/q[əe]bz (no|n[öo]mr)|^q[əe]bz$/, "originalReceiptNo"],
  [/s[əe]n[əe]d (no|n[öo]mr)|qaim[əe] (no|n[öo]mr)|^s[əe]n[əe]d$|^qaim[əe]$/, "documentNo"],
  [/mal[ıi]n ad|^mal$|material|m[əe]hsul/, "productName"],
  [/miqdar|say/, "quantity"],
  [/vahid/, "unit"],
  [/^tara/, "tareKg"],
  [/brutto|^br[üu]t/, "grossKg"],
  [/^netto|^net$/, "netKg"],
  [/s[əe]n[əe]d [üu]zr[əe]|s[əe]n[əe]d [çc][əe]ki/, "documentWeightKg"],
  [/t[əe]hvil alan/, "receivedBy"],
  [/qeyd|comment|izah/, "note"],
];

const TOTAL_SUGGESTIONS: [RegExp, ImportTotalTarget][] = [
  [/ba[sş]lan[ğg][ıi]c|^(tarixd[əe]n|from)$/, "periodFrom"],
  [/^son( tarix)?$|bitm[əe]|^(tarix[əe]d[əe]k|to)$/, "periodTo"],
  [/d[öo]vr|^ay$|^il$|period|^tarix$/, "periodLabel"],
  [/vahid/, "totalUnit"],
  [/c[əe]m|yekun|netto|tonnaj|ton$|miqdar|h[əe]cm|total/, "totalValue"],
  [/material|mal[ıi]n ad|^mal$|n[öo]v|ad[ıi]?$/, "totalLabel"],
];

/**
 * Suggested target for every column. A choice remembered from an earlier
 * upload wins over the name of the column; a target that takes one column
 * only is offered once.
 */
export function suggestMapping(
  kind: ImportSheetKind,
  headers: string[],
  defaults: Record<string, string> = {},
): Record<string, string> {
  const mapping: Record<string, string> = {};
  const used = new Map<string, number>();
  const take = (key: string): boolean => {
    const n = used.get(key) ?? 0;
    if (n >= targetLimit(kind, key)) return false;
    used.set(key, n + 1);
    return true;
  };
  const table: [RegExp, string][] = kind === "detail" ? DETAIL_SUGGESTIONS : TOTAL_SUGGESTIONS;
  for (const h of headers) {
    const saved = defaults[h];
    if (saved !== undefined && (saved === "" || (isTarget(kind, saved) && take(saved)))) {
      mapping[h] = saved;
      continue;
    }
    const n = normHeader(h);
    const hit = table.find(([re]) => re.test(n));
    mapping[h] = hit && take(hit[1]) ? hit[1] : "";
  }
  return mapping;
}

/** A sheet that names periods and totals but neither a vehicle nor a day of an operation only gives totals of periods. */
export function suggestKind(headers: string[]): ImportSheetKind {
  const detail = new Set(Object.values(suggestMapping("detail", headers)));
  if (detail.has("plateNumber") || detail.has("entryAt") || detail.has("exitAt") || detail.has("operationTypeLabel")) return "detail";
  const totals = new Set(Object.values(suggestMapping("period_totals", headers)));
  const period = totals.has("periodLabel") || totals.has("periodFrom");
  return period && totals.has("totalValue") && !detail.has("driverName") ? "period_totals" : "detail";
}

/**
 * The operation type a type cell most likely means, or null when it names
 * none of them — or more than one («Akt(Texnika)»): such a cell is decided
 * by a person, not by the order of the checks.
 */
export function suggestType(label: string): ImportOperationType | null {
  const l = lower(label).trim();
  if (!l) return null;
  const hits = new Set<ImportOperationType>();
  if (l.includes("buraxılış") || l.includes("buraxilis")) hits.add("release_act");
  if (l.includes("deklarasiya")) hits.add("entry_decl");
  if (l.includes("gömrük") || l.includes("gomruk") || l.includes("bəyannam")) hits.add("customs");
  if (l.includes("texnika")) hits.add("machinery");
  if (l.includes("qaim") || l.includes("qayim") || l.includes("invoice")) hits.add("invoice");
  if (l.includes("tərəzi") || l.includes("terezi")) hits.add("scale");
  if (!hits.has("release_act") && l.includes("akt")) hits.add("act");
  return hits.size === 1 ? [...hits][0]! : null;
}

// ---------------------------------------------------------------- value readers

const UNIT_ALIASES: Record<string, Unit> = {
  kq: "kg",
  kg: "kg",
  кг: "kg",
  ton: "ton",
  t: "ton",
  tn: "ton",
  т: "ton",
  m3: "m3",
  "m³": "m3",
  kub: "m3",
  "kub.m": "m3",
  "kub metr": "m3",
  kubmetr: "m3",
  ədəd: "pcs",
  eded: "pcs",
  əd: "pcs",
  ed: "pcs",
  шт: "pcs",
  palet: "pallet",
  pallet: "pallet",
  paddon: "pallet",
  poddon: "pallet",
  kisə: "sack",
  kise: "sack",
  m: "m",
  metr: "m",
  mt: "m",
  mtr: "m",
  m2: "m2",
  "m²": "m2",
  "kv/m": "m2",
  kvm: "m2",
  "kv.m": "m2",
  "kv m": "m2",
  kv: "m2",
  "k/m": "m2", // square metres in the archive
  "kvadrat metr": "m2",
  l: "l",
  litr: "l",
  lt: "l",
  ltr: "l",
  dəst: "set",
  dest: "set",
  rulon: "roll",
  paçka: "pack",
  packa: "pack",
};

/**
 * The panel's own unit a source spelling stands for, when it is one of the
 * known spellings. Anything else is not guessed: the record keeps the text
 * as written and no unit of the panel.
 */
export function parseUnit(label: string): Unit | null {
  const l = lower(label)
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[`'´.]+$/, "");
  if (!l) return null;
  const own = (Object.keys(UNIT_LABELS) as Unit[]).find((k) => k === l || lower(UNIT_LABELS[k]) === l);
  return own ?? UNIT_ALIASES[l] ?? null;
}

export function parseDirection(label: string): Direction | null {
  const l = lower(label).trim();
  if (!l) return null;
  if (l.startsWith("gir") || l === "in") return "in";
  if (l.startsWith("çıx") || l.startsWith("cix") || l.startsWith("çix") || l === "out") return "out";
  if (l.startsWith("dax") || l === "internal") return "internal";
  return null;
}

/** Excel serials of 01.01.2000 and 01.01.2100 — a bare number outside is not a date of the bookkeeping. */
const FIRST_SERIAL = 36526;
const LAST_SERIAL = 73051;
const FIRST_YEAR = 2000;
const LAST_YEAR = 2099;

/**
 * Time-of-day as operators actually typed it into the archive: "20:17",
 * "2:42", "16;41", "23.26", "5?17", "16::11", "`12:59" (another key instead of
 * the colon, a doubled one, a stray mark), "1218" (12:18 without the colon)
 * and "0.5347222" / "1.368056" (the fraction of a day Excel keeps for a time,
 * the second with a stray day in front). Returns minutes since midnight, or
 * null when it is not one of these — "21;3", "19625" or "25" are not guessed.
 */
export function parseLenientTime(raw: string): number | null {
  const s = raw.replace(/[`'´\s\u00a0]/g, "");
  if (!s) return null;
  let m = s.match(/^(\d{1,5})[.,](\d{3,})$/);
  if (m) return +m[1]! < FIRST_SERIAL ? Math.round(Number(`0.${m[2]}`) * 1440) % 1440 : null;
  m = s.match(/^(\d{1,2})[^\d\p{L}]{1,2}(\d{2})(?:[^\d\p{L}](\d{2}))?$/u);
  if (m) {
    const h = +m[1]!;
    const mi = +m[2]!;
    return h < 24 && mi < 60 ? h * 60 + mi : null;
  }
  m = s.match(/^(\d{1,2})(\d{2})$/);
  if (m && s.length >= 3) {
    const h = +m[1]!;
    const mi = +m[2]!;
    return h < 24 && mi < 60 ? h * 60 + mi : null;
  }
  return null;
}

const pad = (n: number) => String(n).padStart(2, "0");

function validDate(y: number, m: number, d: number): string | null {
  if (y < FIRST_YEAR || y > LAST_YEAR || m < 1 || m > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= last ? `${y}-${pad(m)}-${pad(d)}` : null;
}

function serialToDate(serial: number): string {
  return new Date(Math.round((serial - 25569) * 86400000)).toISOString().slice(0, 10);
}

export type When = {
  /** YYYY-MM-DD, a Baku calendar day */
  date: string | null;
  /** minutes since midnight (≥ 1440 for "24:10", as operators write just after midnight) */
  minutes: number | null;
};

/**
 * One date / time cell: a time, a date, or both. Only the spellings below are
 * read — a text is never handed to a general-purpose date parser, which would
 * find a date in almost anything. Null — the cell is not a date or a time.
 */
export function readWhen(raw: string): When | null {
  const s = raw.replace(/[`'´]/g, "").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const time = parseTimeOnly(s) ?? parseLenientTime(s);
  if (time !== null) return { date: null, minutes: time };
  let m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:[ T](\d{1,2})[:.](\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const date = validDate(+m[3]!, +m[2]!, +m[1]!);
    if (!date) return null;
    if (m[4] === undefined) return { date, minutes: null };
    const h = +m[4];
    const mi = +m[5]!;
    return h < 24 && mi < 60 ? { date, minutes: h * 60 + mi } : null;
  }
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/);
  if (m) {
    const date = validDate(+m[1]!, +m[2]!, +m[3]!);
    if (!date) return null;
    if (m[4] === undefined) return { date, minutes: null };
    const h = +m[4];
    const mi = +m[5]!;
    return h < 24 && mi < 60 ? { date, minutes: h * 60 + mi } : null;
  }
  m = s.match(/^(\d{5})(?:[.,](\d+))?$/);
  if (m) {
    const serial = +m[1]!;
    if (serial < FIRST_SERIAL || serial >= LAST_SERIAL) return null;
    return {
      date: serialToDate(serial),
      minutes: m[2] === undefined ? null : Math.round(Number(`0.${m[2]}`) * 1440) % 1440,
    };
  }
  return null;
}

function instant(date: string, minutes: number): Date {
  return new Date(bakuDayStart(date).getTime() + minutes * 60000);
}

const MONTHS: [RegExp, number][] = [
  [/^(yanvar|январ|jan)/, 1],
  [/^(fevral|феврал|feb)/, 2],
  [/^(mart|март|mar)/, 3],
  [/^(aprel|апрел|apr)/, 4],
  [/^(may|май|мая)/, 5],
  [/^(iyun|июн|jun)/, 6],
  [/^(iyul|июл|jul)/, 7],
  [/^(avqust|август|aug)/, 8],
  [/^(sentyabr|сентябр|sep)/, 9],
  [/^(oktyabr|октябр|oct)/, 10],
  [/^(noyabr|ноябр|nov)/, 11],
  [/^(dekabr|декабр|dec)/, 12],
];

function monthRange(y: number, m: number): { from: string; to: string } | null {
  const from = validDate(y, m, 1);
  if (!from) return null;
  return { from, to: `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}` };
}

/**
 * First and last day of a period written as text: two dates, one date, a
 * month («Yanvar 2026», «01.2026», «2026-01») or a year. Null when the text
 * is not one of these — the period is then kept by its label only.
 */
export function parsePeriodLabel(raw: string): { from: string; to: string } | null {
  const s = lower(raw).replace(/\s+/g, " ").trim();
  if (!s) return null;
  const two = s.match(/^(\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{1,2}-\d{1,2})\s*(?:[-–—]|to|—)\s*(\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{1,2}-\d{1,2})$/);
  if (two) {
    const a = readWhen(two[1]!)?.date;
    const b = readWhen(two[2]!)?.date;
    return a && b && a <= b ? { from: a, to: b } : null;
  }
  const one = readWhen(s);
  if (one?.date) return { from: one.date, to: one.date };
  let m = s.match(/^(\d{1,2})[./-](\d{4})$/);
  if (m) return monthRange(+m[2]!, +m[1]!);
  m = s.match(/^(\d{4})[./-](\d{1,2})$/);
  if (m) return monthRange(+m[1]!, +m[2]!);
  m = s.match(/^(\p{L}+)[\s,.-]*(\d{4})(?:[\s-]*c[iıuü] il)?$/u);
  if (m) {
    const hit = MONTHS.find(([re]) => re.test(m![1]!));
    return hit ? monthRange(+m[2]!, hit[1]) : null;
  }
  m = s.match(/^(\d{4})(?:[\s-]*c[iıuü] il| il)?$/);
  if (m) {
    const y = +m[1]!;
    return y >= FIRST_YEAR && y <= LAST_YEAR ? { from: `${y}-01-01`, to: `${y}-12-31` } : null;
  }
  return null;
}

// ---------------------------------------------------------------- column plan

export type ColumnPlan = {
  kind: ImportSheetKind;
  headers: string[];
  normHeaders: string[];
  /** target → positions of its columns (from 0), in sheet order */
  columns: Map<string, number[]>;
  typeMapping: Record<string, string>;
  defaultType: ImportOperationType | null;
  /** Weights of the sheet × this = kilograms. */
  weightFactor: number;
  totalUnit: string | null;
};

export function buildPlan(sheet: SheetSettings): ColumnPlan {
  const columns = new Map<string, number[]>();
  sheet.headers.forEach((h, i) => {
    const key = sheet.mapping[h];
    if (!key || !isTarget(sheet.kind, key)) return;
    const arr = columns.get(key) ?? [];
    arr.push(i);
    columns.set(key, arr);
  });
  return {
    kind: sheet.kind,
    headers: sheet.headers,
    normHeaders: sheet.headers.map(normHeader),
    columns,
    typeMapping: sheet.typeMapping,
    defaultType: isImportType(sheet.defaultType) ? sheet.defaultType : null,
    weightFactor: sheet.weightUnit === "ton" ? 1000 : 1,
    totalUnit: cleanName(sheet.totalUnit),
  };
}

/** The value used for a column: the correction made on «Xətalı sətirlər», else the cell as read. */
export function cellAt(cells: string[], fixes: Record<string, string> | null | undefined, pos: number): string {
  const fixed = fixes?.[String(pos)];
  return fixed !== undefined ? fixed : (cells[pos] ?? "");
}

/** The type cell of a row as it is looked up in the type mapping. */
export function typeLabelOf(plan: ColumnPlan, cells: string[], fixes?: Record<string, string> | null): string {
  const pos = plan.columns.get("operationTypeLabel")?.[0];
  return pos === undefined ? "" : clean(cellAt(cells, fixes, pos));
}

/**
 * A cell that only says "total" («Cəmi», «Yekun:», «Ümumi cəm») or starts with
 * such a word and a colon («Cəmi: 1 250»). A name that merely begins with one
 * of the words («Ümumi təyinatlı …») is not a total.
 */
const TOTAL_WORD =
  /^(cəmi|cəm|yekun|yekun cəm|ümumi|ümumi cəm|ümumi yekun|ara cəm|toplam|итого|всего|total|subtotal|grand total)\s*([.\-–—]?$|:)/;

export function isTotalWord(text: string): boolean {
  return TOTAL_WORD.test(lower(text).replace(/\s+/g, " ").trim());
}

export function isNumberText(text: string): boolean {
  const n = parseNumberCell(text);
  return typeof n === "number";
}

// ---------------------------------------------------------------- classification

function result(
  outcome: RowResult["outcome"],
  code: string | null,
  reason: string | null,
  warnings: RowWarning[] = [],
): RowResult {
  return { outcome, code, reason, warnings, op: null, totals: [], signature: null, identityKey: null };
}

/** Resolves the type of a row: the sheet's type mapping first, then a cell that spells one of the panel's own type names. */
function resolveType(plan: ColumnPlan, label: string): { type: ImportOperationType } | { code: string; reason: string } {
  if (!plan.columns.has("operationTypeLabel") || label === "") {
    if (plan.defaultType) return { type: plan.defaultType };
    return { code: "type_empty", reason: REASON_LABELS["type_empty"]! };
  }
  const mapped = plan.typeMapping[label];
  if (isImportType(mapped)) return { type: mapped };
  if (mapped === undefined) {
    const l = lower(label);
    const own = IMPORT_TYPES.find((t) => lower(OPERATION_TYPE_LABELS[t]) === l);
    if (own) return { type: own };
  }
  return { code: "type_unknown", reason: `Əməliyyat növü təyin edilməyib: «${label}»` };
}

/**
 * Classifies one row. `cells` are the stored cells by column position;
 * `fixes` the corrections made for it.
 */
export function classifyRow(
  plan: ColumnPlan,
  cells: string[],
  fixes?: Record<string, string> | null,
): RowResult {
  const width = Math.max(cells.length, plan.headers.length);
  const filled: { pos: number; text: string }[] = [];
  for (let i = 0; i < width; i++) {
    const text = clean(cellAt(cells, fixes, i));
    if (text) filled.push({ pos: i, text });
  }
  if (!filled.length) return result("note", "note_row", REASON_LABELS["note_row"]!);

  const repeats = filled.filter((c) => plan.normHeaders[c.pos] !== undefined && normHeader(c.text) === plan.normHeaders[c.pos]).length;
  if (repeats >= 3 && repeats >= filled.length * 0.6) return result("note", "header_repeat", REASON_LABELS["header_repeat"]!);

  return plan.kind === "detail" ? classifyDetail(plan, cells, fixes, filled) : classifyPeriodTotals(plan, cells, fixes, filled);
}

function classifyDetail(
  plan: ColumnPlan,
  cells: string[],
  fixes: Record<string, string> | null | undefined,
  filled: { pos: number; text: string }[],
): RowResult {
  const values = (key: string): string[] =>
    (plan.columns.get(key) ?? []).map((pos) => clean(cellAt(cells, fixes, pos))).filter(Boolean);
  const text = (key: string, joiner = " "): string | null => cleanName(values(key).join(joiner));
  const warnings: RowWarning[] = [];
  const warn = (code: string, message: string) => warnings.push({ code, message });

  // ---- when
  const collect = (key: string, dateOnly = false): When & { bad: string | null } => {
    const out: When & { bad: string | null } = { date: null, minutes: null, bad: null };
    for (const v of values(key)) {
      const w = readWhen(v);
      if (!w || (dateOnly && !w.date)) {
        out.bad = v;
        continue;
      }
      if (w.date) out.date = w.date;
      if (w.minutes !== null) out.minutes = w.minutes;
    }
    return out;
  };
  const dayCell = collect("operationDate", true);
  const entry = collect("entryAt");
  const exit = collect("exitAt");
  const day = dayCell.date ?? entry.date ?? exit.date;

  const plate = normalizePlate(text("plateNumber") ?? "");

  // ---- rows that carry no operation
  if (filled.some((c) => isTotalWord(c.text)) && !(day && plate))
    return result("total", "total_row", REASON_LABELS["total_row"]!);
  const typeLabel = typeLabelOf(plan, cells, fixes);
  if (!day) {
    if (filled.every((c) => isNumberText(c.text))) return result("total", "total_unlabelled", REASON_LABELS["total_unlabelled"]!);
    if (!typeLabel && filled.length <= 3) return result("note", "note_row", REASON_LABELS["note_row"]!);
  }

  // ---- type
  const archive = plan.typeMapping[POST_REGISTER_FLAG] === "v1" &&
    process.env.PUBLIC_APP_URL === "https://test.sbconstruction.az";
  const resolved = archive ? {type: registerType(typeLabel)} : resolveType(plan, typeLabel);
  if ("code" in resolved) return result("error", resolved.code, resolved.reason);
  const type = resolved.type;
  if (archive && type === "unassigned") warn("source_type", "Mənbədə növ boşdur və ya dəqiq uyğunluğu yoxdur");
  if (archive && !plate) warn("source_plate","Mənbədə nəqliyyat vasitəsinin nömrəsi yoxdur");

  // ---- day
  if (!day) {
    const bad = dayCell.bad ?? entry.bad ?? exit.bad;
    if (bad) return result("error", "date_unreadable", `Tarix oxunmadı: «${bad}»`);
    return result("error", "date_missing", REASON_LABELS["date_missing"]!);
  }
  // A day was found elsewhere, but the date column itself holds something else: the day is not certain.
  if (dayCell.bad) return result("error", "date_unreadable", `Tarix oxunmadı: «${dayCell.bad}»`);

  // ---- numbers
  const unreadable: string[] = [];
  const num = (key: string, factor = 1): number | null => {
    const raw = text(key);
    if (raw === null) return null;
    if (archive && /\d\s*[\n\r]\s*\d/.test(values(key)[0] ?? "")) {
      warn("source_number", `${targetLabel("detail", key)} — bir neçə dəyər, yoxlayın`);
      return null;
    }
    const n = parseNumberCell(raw);
    if (archive && (n === "bad" || (typeof n === "number" && (!Number.isFinite(n) || n < 0)))) {
      warn("source_number", `${targetLabel("detail", key)} — mənbədə şübhəli dəyər, yoxlayın`);
      return null;
    }
    if (n === "bad") {
      unreadable.push(`${targetLabel("detail", key)}: «${raw}» rəqəm deyil`);
      return null;
    }
    return n === null ? null : Math.round(n * factor * 1000) / 1000;
  };
  const tareKg = num("tareKg", plan.weightFactor);
  const grossKg = num("grossKg", plan.weightFactor);
  const sourceNet = num("netKg", plan.weightFactor);
  const documentWeightKg = num("documentWeightKg", plan.weightFactor);
  const quantity = num("quantity");
  if (unreadable.length) return result("error", "number_unreadable", unreadable[0]!);
  if ([tareKg, grossKg, sourceNet, documentWeightKg].some((v) => v !== null && v < 0))
    return result("error", "weight_negative", REASON_LABELS["weight_negative"]!);
  if (quantity !== null && quantity < 0) return result("error", "quantity_negative", REASON_LABELS["quantity_negative"]!);
  if (type === "scale" && tareKg === null && grossKg === null && sourceNet === null) {
    if (!archive) return result("error", "scale_no_weight", REASON_LABELS["scale_no_weight"]!);
    warn("scale_no_weight", REASON_LABELS["scale_no_weight"]!);
  }

  let netKg = sourceNet;
  if (!archive && netKg === null && type === "scale" && tareKg !== null && grossKg !== null) {
    netKg = Math.round((grossKg - tareKg) * 1000) / 1000;
    if (netKg < 0) return result("error", "weight_negative", "Brutto Taradan kiçikdir");
    warn("netto_computed", WARNING_LABELS["netto_computed"]!);
  } else if (tareKg !== null && grossKg !== null && sourceNet !== null && Math.abs(grossKg - tareKg - sourceNet) > 0.5) {
    warn("netto_mismatch", `Netto ${fmtNum(sourceNet)} ≠ Brutto − Tara (${fmtNum(grossKg - tareKg)})`);
  }

  // ---- entry / exit
  if (entry.bad) warn("entry_time_unreadable", `Giriş vaxtı oxunmadı: «${entry.bad}»`);
  if (exit.bad) warn("exit_time_unreadable", `Çıxış vaxtı oxunmadı: «${exit.bad}»`);
  const entryAt = entry.minutes !== null ? instant(entry.date ?? day, entry.minutes) : null;
  let exitAt = exit.minutes !== null ? instant(exit.date ?? day, exit.minutes) : null;
  // A date without a time is not a moment: it is used as the day when nothing else gives one, and is not stored otherwise.
  if (entry.minutes === null && entry.date && entry.date !== day) warn("entry_date_only", WARNING_LABELS["entry_date_only"]!);
  if (exit.minutes === null && exit.date && exit.date !== day) warn("exit_date_only", WARNING_LABELS["exit_date_only"]!);
  if (entryAt && exitAt && exitAt < entryAt) {
    // a time-only exit earlier than the entry is the next day (a truck that left after midnight)
    if (!exit.date) exitAt = new Date(exitAt.getTime() + 86400000);
    else warn("exit_before_entry", WARNING_LABELS["exit_before_entry"]!);
  }

  // ---- direction: only what the source or the type itself says
  let direction: Direction | null = type === "entry_decl" ? "in" : type === "release_act" ? "out" : null;
  const directionText = text("direction");
  if (direction === null && directionText) {
    direction = parseDirection(directionText);
    if (!direction) warn("direction_unrecognised", `İstiqamət tanınmadı: «${directionText}»`);
  }

  // ---- goods
  const productName = text("productName");
  const unitText = text("unit");
  if (!productName && (quantity !== null || unitText)) warn("quantity_without_product", WARNING_LABELS["quantity_without_product"]!);

  const registrar = text("registrarName");
  const noteText = [text("note", "; "),archive && typeLabel && type === "unassigned" ? "Növ: " + typeLabel : null].filter(Boolean).join("; ") || null;
  const op: ParsedOperation = {
    operationType: type,
    direction,
    operationDate: instant(day, 0),
    entryAt,
    exitAt,
    plateNumber: plate,
    vehicleMake: text("vehicleMake"),
    driverName: text("driverName"),
    driverPhone: text("driverPhone"),
    senderCompany: text("senderCompany"),
    receiverCompany: text("receiverCompany"),
    project: text("project"),
    documentNo: text("documentNo"),
    originalReceiptNo: text("originalReceiptNo"),
    order1cNo: text("order1cNo"),
    productName,
    quantity: productName ? quantity : null,
    unit: productName && unitText ? parseUnit(unitText) : null,
    unitText: productName ? unitText : null,
    tareKg,
    grossKg,
    netKg,
    documentWeightKg: archive && type === "scale_receipt" ? sourceNet : documentWeightKg,
    receivedBy: text("receivedBy"),
    note: registrar ? `${REGISTRAR_NOTE_PREFIX}${registrar}${noteText ? `; ${noteText}` : ""}` : noteText,
  };

  const out = result("record", null, null, warnings);
  out.op = op;
  out.signature = operationSignature(op, day);
  out.identityKey = operationIdentity(op, day);
  return out;
}

/** Every value of the operation, normalised: two rows with the same one are the same line of bookkeeping. */
function operationSignature(op: ParsedOperation, day: string): string {
  return sha([
    "op",
    op.operationType,
    day,
    op.entryAt?.toISOString() ?? "",
    op.exitAt?.toISOString() ?? "",
    op.direction ?? "",
    op.plateNumber,
    norm(op.vehicleMake),
    norm(op.driverName),
    norm(op.driverPhone),
    norm(op.senderCompany),
    norm(op.receiverCompany),
    norm(op.project),
    norm(op.documentNo),
    norm(op.originalReceiptNo),
    norm(op.order1cNo),
    norm(op.productName),
    fmtNum(op.quantity),
    norm(op.unitText),
    fmtNum(op.tareKg),
    fmtNum(op.grossKg),
    fmtNum(op.netKg),
    fmtNum(op.documentWeightKg),
    norm(op.receivedBy),
    norm(op.note),
  ]);
}

/**
 * What tells an operation apart when two sources give it different values:
 * type, day and vehicle together with the document (or receipt) number, or —
 * without a number — with the entry time. A number alone, or a row without a
 * vehicle, identifies nothing.
 */
function operationIdentity(op: ParsedOperation, day: string): string | null {
  if (!op.plateNumber) return null;
  const doc = norm(op.documentNo);
  const receipt = norm(op.originalReceiptNo);
  if (doc || receipt) return `d|${op.operationType}|${day}|${op.plateNumber}|${doc}|${receipt}`;
  if (op.entryAt) return `t|${op.operationType}|${day}|${op.plateNumber}|${op.entryAt.toISOString()}`;
  return null;
}

function classifyPeriodTotals(
  plan: ColumnPlan,
  cells: string[],
  fixes: Record<string, string> | null | undefined,
  filled: { pos: number; text: string }[],
): RowResult {
  const one = (key: string): string | null => {
    const pos = plan.columns.get(key)?.[0];
    return pos === undefined ? null : cleanName(cellAt(cells, fixes, pos));
  };
  const valueColumns = plan.columns.get("totalValue") ?? [];
  const valuePositions = new Set(valueColumns);

  const labelText = one("periodLabel");
  const fromText = one("periodFrom");
  const toText = one("periodTo");
  const from = fromText ? (readWhen(fromText)?.date ?? null) : null;
  const to = toText ? (readWhen(toText)?.date ?? null) : null;
  const range: { from: string | null; to: string | null } | null =
    from || to ? { from, to } : labelText ? parsePeriodLabel(labelText) : null;

  // A grand total over the periods is not a period.
  if (!range && filled.some((c) => !valuePositions.has(c.pos) && isTotalWord(c.text)))
    return result("total", "total_row", REASON_LABELS["total_row"]!);

  const values: { pos: number; value: number }[] = [];
  for (const pos of valueColumns) {
    const raw = clean(cellAt(cells, fixes, pos));
    if (!raw) continue;
    const n = parseNumberCell(raw);
    if (n === "bad") return result("error", "number_unreadable", `${plan.headers[pos] ?? "Cəm"}: «${raw}» rəqəm deyil`);
    if (n !== null) values.push({ pos, value: n });
  }
  if (!values.length) return result("note", "note_row", REASON_LABELS["note_row"]!);

  const dates = (d: string | null) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : "");
  const periodLabel =
    labelText ?? (range ? (range.from === range.to ? dates(range.from) : `${dates(range.from)} – ${dates(range.to)}`.trim()) : null);
  if (!periodLabel) return result("error", "period_missing", REASON_LABELS["period_missing"]!);

  const what = one("totalLabel");
  const unitText = one("totalUnit") ?? plan.totalUnit;
  const totals: ParsedPeriodTotal[] = values.map(({ pos, value }) => ({
    periodLabel,
    periodFrom: range?.from ?? null,
    periodTo: range?.to ?? null,
    // several total columns are told apart by their headers
    label: valueColumns.length > 1 ? [what, plan.headers[pos]].filter(Boolean).join(" — ") || null : what,
    value,
    unitText,
  }));

  const out = result("total", "period_total", REASON_LABELS["period_total"]!);
  out.totals = totals;
  out.signature = sha([
    "period",
    ...totals.map((t) => [norm(t.periodLabel), t.periodFrom ?? "", t.periodTo ?? "", norm(t.label), fmtNum(t.value), norm(t.unitText)]),
  ]);
  return out;
}
