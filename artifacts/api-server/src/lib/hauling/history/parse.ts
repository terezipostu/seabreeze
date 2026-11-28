/**
 * Daşınma — reading one row of a historical workbook: which column is what,
 * whether the row is a trip at all, and the values it carries. Nothing here
 * touches the database and nothing is assumed for a value the source does not
 * give. Names are kept exactly as written.
 *
 * A sheet that only gives totals of periods is read with the same rules as in
 * the weighbridge import (`../../imports/parse`).
 */
import type { ImportSheetKind } from "@workspace/db";
import { bakuDayStart } from "../../time";
import { cleanName, normalizePlate } from "../../text";
import { parseNumberCell } from "../../xlsx-cells";
import {
  REASON_LABELS,
  cellAt,
  isNumberText,
  isTarget,
  isTotalWord,
  mappingProblem,
  normHeader,
  readWhen,
  reasonLabel,
  sheetProblem,
  suggestMapping,
  targetLabel,
  warningLabel,
  type RowWarning,
  type SheetSettings,
} from "../../imports/parse";

// ---------------------------------------------------------------- targets

/** What a column of a detail sheet can be. */
export const HAULING_TARGET_LABELS = {
  day: "Tarix",
  time: "Saat",
  shift: "Növbə",
  project: "Layihə",
  point: "Məntəqə",
  plate: "Maşının nömrəsi",
  driver: "Sürücü",
  transportType: "Daşıma növü",
  contractor: "Podratçı",
  quantity: "Miqdar",
  unit: "Vahid",
  receiptNo: "Çek nömrəsi",
  trips: "Reys sayı",
  operator: "Operator",
  note: "Qeyd",
} as const;
export type HaulingTarget = keyof typeof HAULING_TARGET_LABELS;
export const HAULING_TARGETS = Object.keys(HAULING_TARGET_LABELS) as HaulingTarget[];

export function isHaulingTarget(kind: ImportSheetKind, key: string): boolean {
  return kind === "detail" ? (HAULING_TARGETS as string[]).includes(key) : isTarget(kind, key);
}

export function haulingTargetLabel(kind: ImportSheetKind, key: string): string {
  if (kind !== "detail") return targetLabel(kind, key);
  return (HAULING_TARGET_LABELS as Record<string, string>)[key] ?? key;
}

/** Any number of note columns; every other target takes one column. */
function targetLimit(key: string): number {
  return key === "note" ? Number.POSITIVE_INFINITY : 1;
}

/** First reason the column mapping cannot be used, or null. */
export function haulingMappingProblem(kind: ImportSheetKind, headers: string[], mapping: Record<string, string>): string | null {
  if (kind !== "detail") return mappingProblem(kind, headers, mapping);
  const used = new Map<string, number>();
  for (const [header, key] of Object.entries(mapping)) {
    if (!key) continue;
    if (!headers.includes(header)) return `«${header}» adlı sütun bu vərəqdə yoxdur`;
    if (!isHaulingTarget(kind, key)) return `«${header}» sütunu üçün seçim tanınmadı`;
    used.set(key, (used.get(key) ?? 0) + 1);
  }
  for (const [key, n] of used) {
    if (n > targetLimit(key)) return `«${haulingTargetLabel(kind, key)}» yalnız bir sütuna təyin edilə bilər`;
  }
  return null;
}

export type HaulingSheetSettings = Pick<SheetSettings, "kind" | "headers" | "mapping" | "totalUnit">;

/** What a sheet still lacks before its rows can be processed, or null. */
export function haulingSheetProblem(sheet: HaulingSheetSettings): string | null {
  if (sheet.kind !== "detail") return sheetProblem(asScaleSettings(sheet));
  const keys = new Set(Object.values(sheet.mapping).filter(Boolean));
  if (!keys.has("day")) return "tarix sütunu seçilməyib";
  return null;
}

/** The settings of a period-totals sheet in the shape the shared reader takes. */
export function asScaleSettings(sheet: HaulingSheetSettings): SheetSettings {
  return { ...sheet, typeMapping: {}, defaultType: null, weightUnit: "kg" };
}

// ---------------------------------------------------------------- mapping suggestion

/** Checked in this order: the more specific name first («Maşının növü» before «Maşın», «Çek nömrəsi» before «Nömrə»). */
const SUGGESTIONS: [RegExp, HaulingTarget][] = [
  [/^(saat|vaxt|zaman|time)$|saat[ıi]$/, "time"],
  [/tarix|^g[üu]n$|date/, "day"],
  [/n[öo]vb[əe]|smen|shift/, "shift"],
  [/reys|s[əe]f[əe]r|trip/, "trips"],
  [/n[əe]qliyyat(([ıi]n)|( vasit[əe]sinin))? n[öo]v|texnika(n[ıi]n)? n[öo]v|ma[sş][ıi]n[ıi]n n[öo]v|^n[öo]v[üu]?$|^tip$/, "transportType"],
  [/[cç]ek|qaim[əe]|s[əe]n[əe]d|receipt/, "receiptNo"],
  [/layih[əe]|obyekt|project/, "project"],
  [/m[əe]nt[əe]q[əe]|haraya|bo[sş]altma|[üu]nvan|point/, "point"],
  [/s[üu]r[üu]c[üu]|driver/, "driver"],
  [/podrat[cç][ıi]|[sş]irk[əe]t|firma|contractor/, "contractor"],
  [/^(nv|dqn|n[öo]mr[əe]|n[öo]mr[əe]si|d[öo]vl[əe]t n[öo]mr[əe]( ni[sş]an[ıi])?|d[öo]vl[əe]t n[öo]mr[əe]si)$|ma[sş][ıi]n|plate/, "plate"],
  [/vahid|[öo]l[cç][üu]/, "unit"],
  [/miqdar|h[əe]cm|kub|ton|[cç][əe]ki|netto/, "quantity"],
  [/operator/, "operator"],
  [/qeyd|[sş][əe]rh|note/, "note"],
];

/** Suggested target for every column of a sheet; a target that takes one column only is offered once. */
export function suggestHaulingMapping(kind: ImportSheetKind, headers: string[]): Record<string, string> {
  if (kind !== "detail") return suggestMapping(kind, headers);
  const mapping: Record<string, string> = {};
  const used = new Map<string, number>();
  for (const h of headers) {
    const n = normHeader(h);
    const hit = SUGGESTIONS.find(([re]) => re.test(n))?.[1];
    if (hit && (used.get(hit) ?? 0) < targetLimit(hit)) {
      used.set(hit, (used.get(hit) ?? 0) + 1);
      mapping[h] = hit;
    } else mapping[h] = "";
  }
  return mapping;
}

/** A sheet that names periods and totals but neither a vehicle, a receipt nor a driver only gives totals of periods. */
export function suggestHaulingKind(headers: string[]): ImportSheetKind {
  const detail = new Set(Object.values(suggestHaulingMapping("detail", headers)));
  if (detail.has("plate") || detail.has("receiptNo") || detail.has("driver")) return "detail";
  const totals = new Set(Object.values(suggestMapping("period_totals", headers)));
  const period = totals.has("periodLabel") || totals.has("periodFrom");
  return period && totals.has("totalValue") ? "period_totals" : "detail";
}

// ---------------------------------------------------------------- labels

const HAULING_REASON_LABELS: Record<string, string> = {
  trips_unreadable: "Reys sayı oxunmadı",
  no_trip_data: "Maşın nömrəsi, miqdar və çek nömrəsi boşdur",
  // set by the resolver
  own_operation: "Ayrıca əməliyyat",
  same_receipt: "Eyni çek nömrəli əməliyyat artıq sistemdədir",
  same_content: "Eyni tarix, maşın və miqdar üzrə əməliyyat artıq sistemdədir",
  same_contractor_row: "Eyni sətir həmin podratçının başqa faylında artıq var",
  within_totals: "Reys sayı və həcmi mövcud əməliyyatlarla üst-üstə düşür",
  decided_same: "Yoxlamada eyni əməliyyat sayıldı",
  decided_separate: "Yoxlamada ayrı əməliyyat sayıldı",
  receipt_figures_differ: "Eyni çek nömrəsi ilə fərqli miqdarlı əməliyyat var",
  receipt_several: "Eyni çek nömrəsi ilə bir neçə əməliyyat var",
  receipt_repeats: "Çek nömrəsi bu vərəqdə təkrarlanır",
  figures_differ: "Eyni tarix və maşın üzrə fərqli dəyərli əməliyyat var",
  no_plate: "Maşın nömrəsi yoxdur — eyni tarix və miqdar üzrə əməliyyat var",
  totals_differ: "Reys sayı və ya həcm mövcud əməliyyatlardan fərqlidir",
  unit_differs: "Mövcud əməliyyatların vahidi kub metr deyil — həcm tutuşdurula bilmir",
  other_contractor: "Bu maşının həmin günkü reysləri başqa podratçının hesabatında da var",
  contractor_figures_differ: "Həmin podratçının başqa faylında reys sayı və ya həcm fərqlidir",
};

const HAULING_WARNING_LABELS: Record<string, string> = {
  time_unreadable: "Saat oxunmadı",
  plate_missing: "Maşın nömrəsi yoxdur",
  quantity_missing: "Miqdar yoxdur",
};

export function haulingReasonLabel(code: string | null | undefined): string {
  return code ? (HAULING_REASON_LABELS[code] ?? reasonLabel(code)) : "";
}

export function haulingWarningLabel(code: string): string {
  return HAULING_WARNING_LABELS[code] ?? warningLabel(code);
}

// ---------------------------------------------------------------- column plan

export type HaulingPlan = {
  headers: string[];
  normHeaders: string[];
  /** target → positions of its columns (from 0), in sheet order */
  columns: Map<string, number[]>;
  /** The unit of every row when the sheet has no unit column (or the cell is empty) — as typed, never guessed. */
  sheetUnit: string | null;
};

export function buildHaulingPlan(sheet: HaulingSheetSettings): HaulingPlan {
  const columns = new Map<string, number[]>();
  sheet.headers.forEach((h, i) => {
    const key = sheet.mapping[h];
    if (!key || !isHaulingTarget("detail", key)) return;
    const arr = columns.get(key) ?? [];
    arr.push(i);
    columns.set(key, arr);
  });
  return { headers: sheet.headers, normHeaders: sheet.headers.map(normHeader), columns, sheetUnit: cleanName(sheet.totalUnit) };
}

// ---------------------------------------------------------------- classification

export type ParsedHaulingRow = {
  /** YYYY-MM-DD, a Baku calendar day */
  day: string;
  unloadedAt: Date | null;
  shiftLabel: string | null;
  projectName: string | null;
  pointName: string | null;
  plateNumber: string | null;
  plateNormalized: string;
  driverName: string | null;
  transportTypeName: string | null;
  contractorName: string | null;
  quantity: number | null;
  unitName: string | null;
  receiptNo: string | null;
  trips: number;
  operatorName: string | null;
  note: string | null;
};

/**
 * What one source row is on its own. `record` — a trip can be made from it;
 * whether it repeats one that is already counted is decided by the resolver.
 */
export type HaulingRowResult = {
  outcome: "record" | "error" | "total" | "note";
  /** Empty for `record`. */
  code: string | null;
  reason: string | null;
  warnings: RowWarning[];
  row: ParsedHaulingRow | null;
};

function result(outcome: HaulingRowResult["outcome"], code: string | null, reason: string | null, warnings: RowWarning[] = []): HaulingRowResult {
  return { outcome, code, reason, warnings, row: null };
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Classifies one row of a detail sheet. `cells` are the stored cells by position; `fixes` the corrections made for it. */
export function classifyHaulingRow(plan: HaulingPlan, cells: string[], fixes?: Record<string, string> | null): HaulingRowResult {
  const width = Math.max(cells.length, plan.headers.length);
  const filled: { pos: number; text: string }[] = [];
  for (let i = 0; i < width; i++) {
    const text = cleanName(cellAt(cells, fixes, i));
    if (text) filled.push({ pos: i, text });
  }
  if (!filled.length) return result("note", "note_row", REASON_LABELS["note_row"]!);

  const repeats = filled.filter((c) => plan.normHeaders[c.pos] !== undefined && normHeader(c.text) === plan.normHeaders[c.pos]).length;
  if (repeats >= 3 && repeats >= filled.length * 0.6) return result("note", "header_repeat", REASON_LABELS["header_repeat"]!);

  const values = (key: HaulingTarget): string[] =>
    (plan.columns.get(key) ?? []).map((pos) => cleanName(cellAt(cells, fixes, pos)) ?? "").filter(Boolean);
  const text = (key: HaulingTarget, joiner = " "): string | null => cleanName(values(key).join(joiner));
  const warnings: RowWarning[] = [];
  const warn = (code: string, message: string) => warnings.push({ code, message });

  // ---- when
  let day: string | null = null;
  let minutes: number | null = null;
  let badDay: string | null = null;
  let badTime: string | null = null;
  for (const v of values("day")) {
    const w = readWhen(v);
    if (!w || !w.date) {
      badDay = v;
      continue;
    }
    day = w.date;
    if (w.minutes !== null) minutes = w.minutes;
  }
  for (const v of values("time")) {
    const w = readWhen(v);
    if (!w || w.minutes === null) {
      badTime = v;
      continue;
    }
    minutes = w.minutes;
  }

  const plateNumber = text("plate");
  const plateNormalized = normalizePlate(plateNumber ?? "");

  // ---- rows that carry no trip
  if (filled.some((c) => isTotalWord(c.text)) && !(day && plateNormalized)) return result("total", "total_row", REASON_LABELS["total_row"]!);
  if (!day) {
    if (filled.every((c) => isNumberText(c.text))) return result("total", "total_unlabelled", REASON_LABELS["total_unlabelled"]!);
    if (filled.length <= 2) return result("note", "note_row", REASON_LABELS["note_row"]!);
    if (badDay) return result("error", "date_unreadable", `Tarix oxunmadı: «${badDay}»`);
    return result("error", "date_missing", REASON_LABELS["date_missing"]!);
  }

  // ---- numbers
  let quantity: number | null = null;
  const quantityText = text("quantity");
  if (quantityText !== null) {
    const n = parseNumberCell(quantityText);
    if (n === "bad") return result("error", "number_unreadable", `Miqdar: «${quantityText}» rəqəm deyil`);
    quantity = n === null ? null : round3(n);
  }
  if (quantity !== null && quantity < 0) return result("error", "quantity_negative", REASON_LABELS["quantity_negative"]!);

  let trips = 1;
  const tripsText = text("trips");
  if (tripsText !== null) {
    const n = parseNumberCell(tripsText);
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 10_000)
      return result("error", "trips_unreadable", `Reys sayı: «${tripsText}» müsbət tam ədəd deyil`);
    trips = n;
  }

  const receiptNo = text("receiptNo");
  if (!plateNormalized && quantity === null && receiptNo === null)
    return result("error", "no_trip_data", HAULING_REASON_LABELS["no_trip_data"]!);

  if (badTime) warn("time_unreadable", `Saat oxunmadı: «${badTime}»`);
  if (!plateNormalized) warn("plate_missing", HAULING_WARNING_LABELS["plate_missing"]!);
  if (quantity === null) warn("quantity_missing", HAULING_WARNING_LABELS["quantity_missing"]!);

  const out = result("record", null, null, warnings);
  out.row = {
    day,
    unloadedAt: minutes === null ? null : new Date(bakuDayStart(day).getTime() + minutes * 60_000),
    shiftLabel: text("shift"),
    projectName: text("project"),
    pointName: text("point"),
    plateNumber,
    plateNormalized,
    driverName: text("driver"),
    transportTypeName: text("transportType"),
    contractorName: text("contractor"),
    quantity,
    unitName: text("unit") ?? plan.sheetUnit,
    receiptNo,
    trips,
    operatorName: text("operator"),
    note: text("note", "; "),
  };
  return out;
}
