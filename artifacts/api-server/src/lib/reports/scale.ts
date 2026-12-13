/**
 * The weighbridge reports («Hesabatlar»).
 *
 * Every figure is counted by the rules of `record-measures` — the ones the
 * dashboard uses — and narrowed by the filters of `record-filters` — the ones
 * the records list uses. So a period gives the same numbers here and on the
 * dashboard, and each row carries the parameters of the records list that
 * show exactly the records the row counts.
 *
 *  - A record is counted once, on the day of its effective time.
 *  - Cancelled records are outside every figure and have a column of their own.
 *  - The three kinds of weight stay in three columns, in kilograms as stored.
 *  - A quantity is added up only within one unit.
 *  - A name is taken as the record writes it; a record without one goes to
 *    the row «Göstərilməyib», so the rows always add up to the period.
 *  - Totals are computed by the database, never by adding rounded rows.
 *
 * Nothing here writes.
 */
import { sharedRead } from "../shared-read";
import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  db,
  recordsTable,
  recordLinesTable,
  usersTable,
  companiesTable,
  projectsTable,
  productsTable,
  OPERATION_TYPES,
  type Direction,
  type OperationType,
  type RecordRow,
  type Unit,
  type User,
} from "@workspace/db";
import { buildRecordConditions, LINE_UNIT_KEY, writtenName, type RecordFilters, type WithoutKey } from "../record-filters";
import {
  RECORD_KG_SUBTOTALS,
  RECORD_MEASURES,
  bakuDayOf,
  bucketFigures,
  figuresBetween,
  historical,
  historicalWeight,
  notCancelled,
  periodOf,
  placedBetween,
  round3,
  weighedInPanel,
  weightByDocument,
  type Bucket,
} from "../record-measures";
import { effectiveAt, onSiteCondition, recordScope } from "../records";
import {
  DIRECTION_LABELS,
  FIELD_RULES,
  OPERATION_TYPE_LABELS,
  ORIGIN_LABELS,
  RECORD_FIELD_LABELS,
  UNIT_LABELS,
  type RecordFieldKey,
} from "../meta";
import { addDays, bakuDateString, bakuDayEnd, bakuDayStart, formatBakuDateTime } from "../time";

const T = recordsTable;
const L = recordLinesTable;
const M = RECORD_MEASURES;

// ---------------------------------------------------------------- shape

export const SCALE_REPORT_KINDS = ["period", "company", "project", "material", "operator", "duplicate_invoices", "discrepancies"] as const;
export type ScaleReportKind = (typeof SCALE_REPORT_KINDS)[number];

export const SCALE_REPORT_TITLES: Record<ScaleReportKind, string> = {
  period: "Dövr üzrə icmal",
  company: "Şirkət üzrə",
  project: "Layihə üzrə",
  material: "Material üzrə tonnaj",
  operator: "Operator üzrə",
  duplicate_invoices: "Təkrarlanan qaimə nömrələri",
  discrepancies: "Uyğunsuzluqlar",
};

export const REPORT_ISSUES = ["open_entry", "net_mismatch", "missing_field"] as const;
export type ReportIssue = (typeof REPORT_ISSUES)[number];

export const REPORT_ISSUE_LABELS: Record<ReportIssue, string> = {
  open_entry: "Çıxışı qeyd edilməyib",
  net_mismatch: "Netto fərqi",
  missing_field: "Məcburi sahə boşdur",
};

export type ReportCell = string | number | null;
export type ReportColumnType = "text" | "int" | "kg" | "qty" | "date" | "datetime";
export type ReportColumn = { key: string; label: string; type: ReportColumnType };
export type ReportRow = {
  cells: Record<string, ReportCell>;
  /** Parameters of the records list that show the records the row counts. */
  filter: Record<string, string> | null;
  /** The same for the row's cancelled records. */
  cancelledFilter: Record<string, string> | null;
  /** A row that is one record. */
  recordId: number | null;
};
export type ReportIssueCount = { key: ReportIssue; label: string; count: number };
export type ReportUnitTotal = { unit: string; quantity: number };

export type ScaleReport = {
  kind: ScaleReportKind;
  title: string;
  dateFrom: string;
  dateTo: string;
  groupBy: Bucket | null;
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: Record<string, ReportCell>;
  total: number;
  page: number;
  pageSize: number;
  notes: string[];
  issues: ReportIssueCount[];
  unitTotals: ReportUnitTotal[];
};

export type ScaleReportParams = {
  kind: ScaleReportKind;
  dateFrom?: string;
  dateTo?: string;
  groupBy?: Bucket;
  issue?: ReportIssue;
  operationType?: OperationType;
  direction?: Direction;
  companyId?: number;
  projectId?: number;
  productId?: number;
  plate?: string;
};

/** What a report is before it is cut into pages. */
type Built = {
  groupBy?: Bucket;
  columns: ReportColumn[];
  totals: Record<string, ReportCell>;
  notes: string[];
  issues?: ReportIssueCount[];
  unitTotals?: ReportUnitTotal[];
  /** Rows in the whole report. */
  total: number;
  /** Rows from `offset` on, at most `limit` of them; `limit` null — all. */
  rows: (offset: number, limit: number | null) => Promise<ReportRow[]>;
  /** Every row in order, for the export; without it the export reads `rows` in chunks. */
  each?: (emit: (row: ReportRow) => void) => Promise<void>;
};

type Context = {
  params: ScaleReportParams;
  dateFrom: string;
  dateTo: string;
  start: Date;
  end: Date;
  /** What narrows the records besides the period: the filters of the request and what the user may see. */
  conds: SQL[];
  /** The same filters as parameters of the records list. */
  base: Record<string, string>;
};

// ---------------------------------------------------------------- wording

const NOT_GIVEN = "Göstərilməyib";
const TOTAL_UNIT_NOT_GIVEN = "vahid göstərilməyib";
const MONTHS = ["Yanvar", "Fevral", "Mart", "Aprel", "May", "İyun", "İyul", "Avqust", "Sentyabr", "Oktyabr", "Noyabr", "Dekabr"];
const BUCKET_HEADINGS: Record<Bucket, string> = { day: "Gün", week: "Həftə", month: "Ay" };

const NOTE = {
  weights:
    "Çəkilər kiloqramladır və mənbəyinə görə ayrı sütunlardadır: tərəzi çəkisi indikatordan alınıb, sənəd üzrə çəki paneldə sənəddən yazılıb, tarixi Excel çəkisi əvvəlki uçotdan götürülüb. Bu üç çəki bir-biri ilə cəmlənmir.",
  cancelled: "Ləğv edilmiş qeydlər heç bir saya və cəmə daxil deyil; onların sayı ayrıca sütundadır.",
  exits:
    "«Çıxış» sütunu çıxış vaxtı sətrin dövrünə düşən qeydləri sayır. Qeydin özü giriş vaxtına görə yerləşdirilir: gecəyarısından əvvəl girib sonra çıxan maşın əvvəlki günün girişi, növbəti günün çıxışıdır.",
  names: "Ad qeyddə yazıldığı kimi götürülür: fərqli yazılışlar ayrı sətirlərdir.",
  operators: "«Tarixi Excel idxalı» sətri əvvəlki uçotdan götürülmüş qeydlərdir; onlar heç bir operatorun adına yazılmır.",
  materialRows: "Bir qeyddə bir neçə mal olduqda qeyd hər malın sətrində sayılır; «Cəmi» sətrində hər qeyd bir dəfə sayılıb.",
  materialQuantity: "Miqdar yalnız eyni ölçü vahidi daxilində cəmlənir; vahidlər üzrə cəm cədvəlin altındadır.",
  duplicateRule: "Qaimə nömrələri hərf böyüklüyü nəzərə alınmadan müqayisə olunur; ləğv edilmiş qeydlər sayılmır.",
  duplicateScope: "«Bütün dövrlərdə» sütunu həmin nömrənin bütün qeydlərini sayır; sətri açanda da onların hamısı göstərilir.",
  duplicateSenders:
    "«Fərqli göndərən» sütunu həmin qeydlərdə neçə fərqli göndərən şirkət adı yazıldığını göstərir (ad yazıldığı kimi götürülür). 1 olduqda eyni göndərənin eyni nömrəsi təkrarlanıb.",
  openEntry: "«Çıxışı qeyd edilməyib» — paneldə açılmış və çıxışı hələ yazılmamış tərəzi girişi.",
  netMismatch: "«Netto fərqi» — Brutto, Tara və Netto yazılıb, amma Brutto − Tara ilə Netto arasında 0,5 kq-dan çox fərq var.",
  missingField:
    "«Məcburi sahə boşdur» — tarixi Excel sətrində həmin qeyd növü üçün məcburi olan sahə boşdur. İstiqamət yoxlanmır: əvvəlki uçotda o, demək olar ki, heç bir sətirdə göstərilməyib.",
  issuesLive: "Ləğv edilmiş qeydlər yoxlanmır.",
};

/** A number as it is written in a sentence: thousands apart, a decimal comma, at most three decimals. */
export function numberText(n: number): string {
  const [whole = "0", fraction] = Math.abs(round3(n)).toString().split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${n < 0 && round3(n) !== 0 ? "−" : ""}${grouped}${fraction ? `,${fraction}` : ""}`;
}

/** YYYY-MM-DD as dd.MM.yyyy. */
export function dayText(day: string): string {
  const [y, m, d] = day.split("-");
  return `${d}.${m}.${y}`;
}

export function periodText(dateFrom: string, dateTo: string): string {
  return dateFrom === dateTo ? dayText(dateFrom) : `${dayText(dateFrom)} — ${dayText(dateTo)}`;
}

// ---------------------------------------------------------------- columns

const C = {
  records: { key: "records", label: "Qeyd", type: "int" },
  entries: { key: "entries", label: "Giriş", type: "int" },
  exits: { key: "exits", label: "Çıxış", type: "int" },
  scaleKg: { key: "scaleKg", label: "Tərəzi çəkisi (kq)", type: "kg" },
  documentKg: { key: "documentKg", label: "Sənəd üzrə çəki (kq)", type: "kg" },
  historicalKg: { key: "historicalKg", label: "Tarixi Excel çəkisi (kq)", type: "kg" },
  cancelled: { key: "cancelled", label: "Ləğv edilib", type: "int" },
} satisfies Record<string, ReportColumn>;
const WEIGHTS: ReportColumn[] = [C.scaleKg, C.documentKg, C.historicalKg];

type Weights = { scaleKg: number; documentKg: number; historicalKg: number };
const weightsOf = (w: Weights): Weights => ({ scaleKg: w.scaleKg, documentKg: w.documentKg, historicalKg: w.historicalKg });

// ---------------------------------------------------------------- context

function contextOf(params: ScaleReportParams, user: Pick<User, "role">, now: Date): Context {
  const { dateFrom, dateTo } = periodOf({ dateFrom: params.dateFrom, dateTo: params.dateTo }, now);
  const filters: RecordFilters = {
    // the duplicate report is about invoice numbers, whatever type is asked for
    operationType: params.kind === "duplicate_invoices" ? "invoice" : params.operationType,
    direction: params.direction,
    companyId: params.companyId,
    projectId: params.projectId,
    productId: params.productId,
    plate: params.plate?.trim() || undefined,
  };
  const conds = buildRecordConditions(filters);
  const scope = recordScope(user);
  if (scope) conds.push(scope);
  const base: Record<string, string> = {};
  for (const [key, value] of Object.entries(filters)) if (value !== undefined && value !== "") base[key] = String(value);
  return { params, dateFrom, dateTo, start: bakuDayStart(dateFrom), end: bakuDayEnd(dateTo), conds, base };
}

/** The records of the period under the request's filters. */
const inScope = (c: Context): SQL => and(placedBetween(c.start, c.end), ...c.conds)!;
const periodScope = (c: Context): Record<string, string> => ({ ...c.base, dateFrom: c.dateFrom, dateTo: c.dateTo });
/** What a row counts is never a cancelled record; those open from the cell of their own. */
const live = (scope: Record<string, string>): Record<string, string> => ({ ...scope, excludeCancelled: "true" });
const cancelledOnly = (scope: Record<string, string>): Record<string, string> => ({ ...scope, status: "cancelled" });

function inMemory(rows: ReportRow[]): Pick<Built, "total" | "rows"> {
  return { total: rows.length, rows: async (offset, limit) => rows.slice(offset, limit === null ? undefined : offset + limit) };
}

const byName = (a: string, b: string): number => a.localeCompare(b, "az") || (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------- period

function bucketEnd(start: string, bucket: Bucket): string {
  if (bucket === "day") return start;
  if (bucket === "week") return addDays(start, 6);
  const [y, m] = start.split("-").map(Number) as [number, number];
  return `${start.slice(0, 8)}${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

function bucketLabel(bucket: Bucket, start: string, from: string, to: string): string {
  if (bucket === "day") return start;
  if (bucket === "week") return `${dayText(from)} – ${dayText(to)}`;
  const [y, m] = start.split("-").map(Number) as [number, number];
  const whole = from === start && to === bucketEnd(start, "month");
  return `${MONTHS[m - 1]} ${y}${whole ? "" : ` (${dayText(from).slice(0, 5)} – ${dayText(to).slice(0, 5)})`}`;
}

async function periodReport(c: Context): Promise<Built> {
  const groupBy: Bucket = c.params.groupBy ?? "day";
  const [buckets, totals] = await Promise.all([
    bucketFigures(c.dateFrom, c.dateTo, c.conds, groupBy),
    figuresBetween(c.start, c.end, c.conds),
  ]);
  const rows = [...buckets.values()]
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
    .map((b): ReportRow => {
      // a week or a month that reaches past the period is shown with its days inside it
      const from = b.start < c.dateFrom ? c.dateFrom : b.start;
      const last = bucketEnd(b.start, groupBy);
      const to = last > c.dateTo ? c.dateTo : last;
      const scope = { ...c.base, dateFrom: from, dateTo: to };
      return {
        cells: { bucket: bucketLabel(groupBy, b.start, from, to), records: b.records, entries: b.entries, exits: b.exits, ...weightsOf(b), cancelled: b.cancelled },
        filter: live(scope),
        cancelledFilter: b.cancelled > 0 ? cancelledOnly(scope) : null,
        recordId: null,
      };
    });
  return {
    groupBy,
    columns: [{ key: "bucket", label: BUCKET_HEADINGS[groupBy], type: groupBy === "day" ? "date" : "text" }, C.records, C.entries, C.exits, ...WEIGHTS, C.cancelled],
    totals: { records: totals.records, entries: totals.entries, exits: totals.exits, ...weightsOf(totals), cancelled: totals.cancelled },
    notes: [NOTE.exits, NOTE.weights, NOTE.cancelled],
    ...inMemory(rows),
  };
}

// ---------------------------------------------------------------- by a name the record writes

type Group = Weights & { records: number; cancelled: number };
const GROUP_COLUMNS: ReportColumn[] = [C.records, ...WEIGHTS, C.cancelled];

const groupCells = (g: Group): Record<string, ReportCell> => ({ records: g.records, ...weightsOf(g), cancelled: g.cancelled });

/** Most records first, then by name. */
const busiestFirst = <G extends Group & { label: string }>(a: G, b: G): number => b.records - a.records || b.cancelled - a.cancelled || byName(a.label, b.label);

async function nameReport(c: Context, column: AnyPgColumn, heading: string, by: { name: "senderCompanyName" | "projectName"; without: WithoutKey }): Promise<Built> {
  // Aggregate once per name. Compute the grand total over the much smaller
  // set of exact decimal subtotals, preserving the real "unnamed" group.
  const grouped = db.select({
    name: writtenName(column).as("name"),
    records: M.records.as("records"), cancelled: M.cancelled.as("cancelled"),
    scaleKg: RECORD_KG_SUBTOTALS.scaleKg.as("scale_kg"),
    documentKg: RECORD_KG_SUBTOTALS.documentKg.as("document_kg"),
    historicalKg: RECORD_KG_SUBTOTALS.historicalKg.as("historical_kg"),
  }).from(T).where(inScope(c)).groupBy(sql`1`).as("by_name");
  const sum = (value: SQL.Aliased) => sql<number>`coalesce(sum(${value}), 0)::float`;
  const result = await db.select({
    name: grouped.name, grand: sql<number>`grouping(${grouped.name})`,
    records: sum(grouped.records), cancelled: sum(grouped.cancelled),
    scaleKg: sum(grouped.scaleKg), documentKg: sum(grouped.documentKg), historicalKg: sum(grouped.historicalKg),
  }).from(grouped).groupBy(sql`grouping sets ((1), ())`);
  const groups = result.filter(g => !g.grand);
  const totals = groupCells(result.find(g => g.grand)!);
  const scope = periodScope(c);
  const named = groups.filter((g) => g.name !== null).map((g) => ({ ...g, label: g.name! }));
  const rows = [...named.sort(busiestFirst), ...groups.filter((g) => g.name === null).map((g) => ({ ...g, label: NOT_GIVEN }))].map((g): ReportRow => {
    const own = g.name === null ? { ...scope, without: by.without } : { ...scope, [by.name]: g.name };
    return { cells: { name: g.label, ...groupCells(g) }, filter: live(own), cancelledFilter: g.cancelled > 0 ? cancelledOnly(own) : null, recordId: null };
  });
  return {
    columns: [{ key: "name", label: heading, type: "text" }, ...GROUP_COLUMNS],
    totals,
    notes: [NOTE.names, NOTE.weights, NOTE.cancelled],
    ...inMemory(rows),
  };
}

// ---------------------------------------------------------------- operator

async function operatorReport(c: Context): Promise<Built> {
  // a historical row was made by an import, whoever ran it — all of them are one row
  const creator = sql<number | null>`case when ${historical} then null else ${T.createdById} end`;
  // Resolve names only for the grouped creators, not every source record.
  const perCreator = db.select({
    origin: T.origin, creator: creator.as("creator"), grand: sql<number>`grouping(${T.origin})`.as("grand"),
    records: M.records.as("records"), scaleKg: M.scaleKg.as("scale_kg"),
    documentKg: M.documentKg.as("document_kg"), historicalKg: M.historicalKg.as("historical_kg"),
    cancelled: M.cancelled.as("cancelled"),
  }).from(T).where(inScope(c)).groupBy(sql`grouping sets ((1, 2), ())`).as("per_creator");
  const result = await db.select({
    origin: perCreator.origin, creator: perCreator.creator, grand: perCreator.grand,
    records: perCreator.records, scaleKg: perCreator.scaleKg, documentKg: perCreator.documentKg,
    historicalKg: perCreator.historicalKg, cancelled: perCreator.cancelled, fullName: usersTable.fullName,
  }).from(perCreator).leftJoin(usersTable, eq(usersTable.id, perCreator.creator));
  const groups = result.filter(g => !g.grand);
  const totals = groupCells(result.find(g => g.grand)!);
  const scope = periodScope(c);

  const people = groups
    .filter((g) => g.origin === "panel" && g.creator !== null)
    .map((g) => ({ ...g, label: g.fullName ?? NOT_GIVEN, own: { ...scope, origin: "panel", createdById: String(g.creator) } }))
    .sort(busiestFirst);
  const unnamed = groups.filter((g) => g.origin === "panel" && g.creator === null).map((g) => ({ ...g, label: NOT_GIVEN, own: { ...scope, origin: "panel", without: "creator" } }));
  const imported = groups.filter((g) => g.origin !== "panel").map((g) => ({ ...g, label: ORIGIN_LABELS[g.origin], own: { ...scope, origin: g.origin } }));

  const rows = [...people, ...unnamed, ...imported].map(
    (g): ReportRow => ({ cells: { name: g.label, ...groupCells(g) }, filter: live(g.own), cancelledFilter: g.cancelled > 0 ? cancelledOnly(g.own) : null, recordId: null }),
  );
  return {
    columns: [{ key: "name", label: "Operator", type: "text" }, ...GROUP_COLUMNS],
    totals,
    notes: [NOTE.operators, NOTE.weights, NOTE.cancelled],
    ...inMemory(rows),
  };
}

// ---------------------------------------------------------------- material

/** A unit as a row shows it; nothing when the line names none. */
function unitText(key: string | null): string | null {
  if (key === null || key === "none") return null;
  if (key.startsWith("text:")) return key.slice(5);
  return UNIT_LABELS[key as Unit] ?? key;
}

/**
 * Every goods line of the period's records beside what its record weighs. A
 * record without lines is one row without a product, so its weight is not
 * lost. `lines` — how many lines the record has.
 */
function materialLines(c: Context): SQL {
  return sql`
    select
      ${T.id} as record_id,
      (${notCancelled}) as live,
      ${L.productName} as name,
      ${L.productId} as product_id,
      ${LINE_UNIT_KEY} as unit_key,
      ${L.quantity} as quantity,
      ${L.documentWeightKg} as line_kg,
      row_number() over (partition by ${T.id} ${c.params.productId ? sql`, ${L.productId}` : sql``}) as line_number,
      count(*) over w as lines,
      count(${L.documentWeightKg}) over w as weighed_lines,
      sum(${L.documentWeightKg}::numeric) over w as lines_kg,
      case when ${weighedInPanel} then ${T.netKg} end as scale_kg,
      case when ${weightByDocument} then ${T.documentWeightKg} end as document_kg,
      case when ${historical} then ${historicalWeight} end as historical_kg,
      (${historical} and ${T.netKg} is null) as historical_by_document
    from ${T} left join ${L} on ${L.recordId} = ${T.id}
    where ${inScope(c)}
    window w as (partition by ${T.id})`;
}

/**
 * The part of its record's weight a goods line carries.
 *
 * A record with one line (or none) gives its whole weight. A record with
 * several lines is never split by guess: a document weight goes to the lines
 * only when each of them states its own and together they make the record's
 * (within half a kilogram); a weight taken on the weighbridge — one figure for
 * the whole truck — goes to no line.
 */
const SCALE_SHARE = sql`case when lines = 1 then scale_kg end`;
const DOCUMENT_SHARE = sql`case when lines = 1 then document_kg when weighed_lines = lines and abs(lines_kg - document_kg::numeric) <= 0.5 then line_kg end`;
const HISTORICAL_SHARE = sql`case when lines = 1 then historical_kg when historical_by_document and weighed_lines = lines and abs(lines_kg - historical_kg::numeric) <= 0.5 then line_kg end`;
const shareSum = (share: SQL): SQL => sql`coalesce(sum((${share})::numeric) filter (where live), 0)::float`;

type MaterialRow = {
  name: string | null;
  unit_key: string | null;
  /** 0 — a material row, 2 — the total of a unit, 3 — the total of the report. */
  level: number;
  records: number;
  cancelled: number;
  quantity: number | null;
  scale_kg: number;
  document_kg: number;
  historical_kg: number;
  whole_scale: number;
  whole_document: number;
  whole_historical: number;
};

async function materialReport(c: Context): Promise<Built> {
  // the product filter picks lines here: a record's other goods are not rows of the report
  const lineFilter = c.params.productId ? sql`where product_id = ${c.params.productId}` : sql``;
  // Count each record's whole weight once, even for repeated lines of
  // the selected product. Line shares still use ALL lines of the record.
  const whole = (kg: SQL) => sql`coalesce(sum(${kg}::numeric) filter (where live and line_number = 1), 0)::float`;
  const found = (
    await db.execute<MaterialRow>(sql`
      with x as (${materialLines(c)})
      select
        name,
        unit_key,
        grouping(name, unit_key)::int as level,
        (count(distinct record_id) filter (where live))::int as records,
        (count(distinct record_id) filter (where not live))::int as cancelled,
        (sum(quantity::numeric) filter (where live))::float as quantity,
        ${shareSum(SCALE_SHARE)} as scale_kg,
        ${shareSum(DOCUMENT_SHARE)} as document_kg,
        ${shareSum(HISTORICAL_SHARE)} as historical_kg,
        ${whole(sql`scale_kg`)} as whole_scale,
        ${whole(sql`document_kg`)} as whole_document,
        ${whole(sql`historical_kg`)} as whole_historical
      from x ${lineFilter}
      group by grouping sets ((name, unit_key), (unit_key), ())`)
  ).rows;
  const total = found.find((r) => r.level === 3)!;
  const scope = periodScope(c);
  const materials = found
    .filter((r) => r.level === 0)
    .map((r) => ({ ...r, label: r.name ?? NOT_GIVEN, unit: unitText(r.unit_key) }))
    .sort(
      (a, b) =>
        Number(a.name === null) - Number(b.name === null) || b.records - a.records || b.cancelled - a.cancelled || byName(a.label, b.label) || byName(a.unit ?? "", b.unit ?? ""),
    );
  const rows = materials.map((r): ReportRow => {
    const own = r.name === null ? { ...scope, without: "product" } : { ...scope, productName: r.name, lineUnit: r.unit_key ?? "none" };
    return {
      cells: { name: r.label, unit: r.unit, records: r.records, quantity: r.quantity, scaleKg: r.scale_kg, documentKg: r.document_kg, historicalKg: r.historical_kg, cancelled: r.cancelled },
      filter: live(own),
      cancelledFilter: r.cancelled > 0 ? cancelledOnly(own) : null,
      recordId: null,
    };
  });

  const unitTotals = found
    .filter((r) => r.level === 2 && r.quantity !== null)
    .map((r) => ({ unit: unitText(r.unit_key) ?? TOTAL_UNIT_NOT_GIVEN, quantity: r.quantity!, named: unitText(r.unit_key) !== null }))
    .sort((a, b) => Number(b.named) - Number(a.named) || byName(a.unit, b.unit))
    .map(({ unit, quantity }) => ({ unit, quantity }));

  const left = [
    { label: "tərəzi çəkisindən", kg: round3(total.whole_scale - total.scale_kg) },
    { label: "sənəd üzrə çəkidən", kg: round3(total.whole_document - total.document_kg) },
    { label: "tarixi Excel çəkisindən", kg: round3(total.whole_historical - total.historical_kg) },
  ].filter((w) => w.kg > 0);
  const notes = [NOTE.weights];
  if (left.length)
    notes.push(
      `Bir neçə malı olan qeydin çəkisi mallar arasında təxminlə bölünmür. Buna görə ${left.map((w) => `${w.label} ${numberText(w.kg)} kq`).join(", ")} heç bir sətrə yazılmayıb.`,
    );
  if (materials.reduce((n, r) => n + r.records, 0) > total.records) notes.push(NOTE.materialRows);
  if (unitTotals.length) notes.push(NOTE.materialQuantity);
  notes.push(NOTE.cancelled);

  return {
    columns: [
      { key: "name", label: "Material", type: "text" },
      { key: "unit", label: "Vahid", type: "text" },
      C.records,
      { key: "quantity", label: "Miqdar", type: "qty" },
      ...WEIGHTS,
      C.cancelled,
    ],
    totals: { records: total.records, scaleKg: total.scale_kg, documentKg: total.document_kg, historicalKg: total.historical_kg, cancelled: total.cancelled },
    notes,
    unitTotals,
    ...inMemory(rows),
  };
}

// ---------------------------------------------------------------- duplicate invoice numbers

type DuplicateRow = { number: string; spellings: string; overall: number; in_period: number; senders: number; first_day: string; last_day: string };

async function duplicateInvoiceReport(c: Context): Promise<Built> {
  const inPeriod = placedBetween(c.start, c.end);
  const day = bakuDayOf(effectiveAt);
  // A number is looked for among all the records, not only the period's: the second use of a number may be years apart.
  const numbers = sql`
    select
      lower(${T.documentNo}) as number,
      string_agg(distinct ${T.documentNo}, ' / ' order by ${T.documentNo}) as spellings,
      count(*)::int as overall,
      (count(*) filter (where ${inPeriod}))::int as in_period,
      (count(distinct ${writtenName(T.senderCompanyName)}))::int as senders,
      min(${day}) as first_day,
      max(${day}) as last_day
    from ${T}
    where ${and(notCancelled, sql`nullif(btrim(${T.documentNo}), '') is not null`, ...c.conds)}
    group by 1
    having count(*) >= 2 and count(*) filter (where ${inPeriod}) >= 1`;
  const whole = (
    await db.execute<{ numbers: number; overall: number; in_period: number }>(
      sql`select count(*)::int as numbers, coalesce(sum(overall), 0)::int as overall, coalesce(sum(in_period), 0)::int as in_period from (${numbers}) n`,
    )
  ).rows[0]!;
  return {
    columns: [
      { key: "number", label: "Qaimə №", type: "text" },
      { key: "inPeriod", label: "Dövrdə", type: "int" },
      { key: "overall", label: "Bütün dövrlərdə", type: "int" },
      { key: "senders", label: "Fərqli göndərən", type: "int" },
      { key: "firstDay", label: "İlk tarix", type: "date" },
      { key: "lastDay", label: "Son tarix", type: "date" },
    ],
    totals: { inPeriod: whole.in_period, overall: whole.overall },
    notes: [NOTE.duplicateRule, NOTE.duplicateScope, NOTE.duplicateSenders],
    total: whole.numbers,
    rows: async (offset, limit) => {
      const page = (await db.execute<DuplicateRow>(sql`${numbers} order by overall desc, number ${limit === null ? sql`` : sql`limit ${limit}`} offset ${offset}`)).rows;
      return page.map((r) => ({
        cells: { number: r.spellings, inPeriod: r.in_period, overall: r.overall, senders: r.senders, firstDay: r.first_day, lastDay: r.last_day },
        // every record of the number, whenever it was made — the same ones `overall` counts
        filter: live({ ...c.base, documentNo: r.number }),
        cancelledFilter: null,
        recordId: null,
      }));
    },
  };
}

// ---------------------------------------------------------------- discrepancies

const blank = (column: AnyPgColumn): SQL => sql`nullif(btrim(${column}), '') is null`;

/**
 * The fields a historical row is checked for, each with what "empty" means
 * for it. The direction is not among them: the Excel bookkeeping kept before
 * the system leaves it out on nearly every row, so a row without it is the
 * rule there, not a discrepancy.
 */
const CHECKED_FIELDS: Array<{ key: RecordFieldKey; empty: SQL }> = [
  { key: "entryAt", empty: sql`${T.entryAt} is null` },
  { key: "exitAt", empty: sql`${T.exitAt} is null` },
  { key: "plateNumber", empty: blank(T.plateNumber) },
  { key: "driverName", empty: blank(T.driverName) },
  { key: "senderCompany", empty: blank(T.senderCompanyName) },
  { key: "receiverCompany", empty: blank(T.receiverCompanyName) },
  { key: "project", empty: blank(T.projectName) },
  { key: "documentNo", empty: blank(T.documentNo) },
  { key: "productName", empty: sql`not exists (select 1 from ${L} where ${L.recordId} = ${T.id})` },
];

/** For each checked field: "the record's type requires it and it is empty" — by the same matrix the forms obey. */
const MISSING: Array<{ key: RecordFieldKey; label: string; missing: SQL }> = CHECKED_FIELDS.flatMap(({ key, empty }) => {
  const types = OPERATION_TYPES.filter((type) => FIELD_RULES[type][key] === "required");
  if (!types.length) return [];
  const requiring = sql.join(
    types.map((type) => sql`${type}`),
    sql`, `,
  );
  return [{ key, label: RECORD_FIELD_LABELS[key], missing: sql`(${T.operationType} in (${requiring}) and ${empty})` }];
});

const HISTORICAL_LIVE = sql`${historical} and ${notCancelled}`;

const ISSUE: Record<ReportIssue, SQL> = {
  open_entry: onSiteCondition,
  net_mismatch: sql`${notCancelled} and ${T.tareKg} is not null and ${T.grossKg} is not null and ${T.netKg} is not null and abs(${T.grossKg} - ${T.tareKg} - ${T.netKg}) > 0.5`,
  missing_field: sql`${HISTORICAL_LIVE} and (${sql.join(
    MISSING.map((m) => m.missing),
    sql` or `,
  )})`,
};

const issueFields = {
  id: T.id, operationType: T.operationType, entryAt: T.entryAt, exitAt: T.exitAt, operationDate: T.operationDate,
  createdAt: T.createdAt, plateNumber: T.plateNumber, senderCompanyName: T.senderCompanyName,
  grossKg: T.grossKg, tareKg: T.tareKg, netKg: T.netKg,
};
type IssueRecord = Pick<RecordRow, keyof typeof issueFields>;

function issueDetail(issue: ReportIssue, r: IssueRecord, missing: string): string {
  if (issue === "open_entry") return r.entryAt ? `Giriş: ${formatBakuDateTime(r.entryAt)}` : "";
  if (issue === "net_mismatch") {
    const computed = round3((r.grossKg ?? 0) - (r.tareKg ?? 0));
    const net = r.netKg ?? 0;
    return `Brutto − Tara = ${numberText(computed)} kq, Netto = ${numberText(net)} kq, fərq ${numberText(Math.abs(computed - net))} kq`;
  }
  const labels = missing
    .split(",")
    .filter(Boolean)
    .map((key) => RECORD_FIELD_LABELS[key as RecordFieldKey] ?? key);
  return `Boş sahələr: ${labels.join(", ")}`;
}

type Finding = { id: number; issue: ReportIssue; missing: string };

async function discrepancyReport(c: Context): Promise<Built> {
  const where = inScope(c);
  const counts = (
    await db.execute<Record<string, number>>(sql`
      select
        (count(*) filter (where ${ISSUE.open_entry}))::int as open_entry,
        (count(*) filter (where ${ISSUE.net_mismatch}))::int as net_mismatch,
        (count(*) filter (where ${ISSUE.missing_field}))::int as missing_field,
        ${sql.join(
          MISSING.map((m, i) => sql`(count(*) filter (where ${HISTORICAL_LIVE} and ${m.missing}))::int as ${sql.raw(`f${i}`)}`),
          sql`, `,
        )}
      from ${T}
      where ${where}`)
  ).rows[0]!;
  const issues = REPORT_ISSUES.map((key) => ({ key, label: REPORT_ISSUE_LABELS[key], count: Number(counts[key] ?? 0) }));
  const picked = c.params.issue;

  // Exclude clean records before expanding the possible issues. A page
  // carries its own display fields. Exports keep the compact ID list and
  // hydrate just one chunk at a time.
  const matches = picked ? ISSUE[picked] : or(...REPORT_ISSUES.map(key => ISSUE[key]));
  const findingFields = {
    id: T.id,
    issue: sql<ReportIssue>`i.issue`,
    missing: sql<string>`concat_ws(',', ${sql.join(
      MISSING.map(m => sql`case when ${m.missing} then ${sql.raw(`'${m.key}'`)} end`), sql`, `,
    )})`,
  };
  const issuesForRecord = sql`lateral (values
    (1, 'open_entry', ${ISSUE.open_entry}),
    (2, 'net_mismatch', ${ISSUE.net_mismatch}),
    (3, 'missing_field', ${ISSUE.missing_field})
  ) as i(ord, issue, found)`;
  const condition = and(where, matches, picked ? sql`i.issue = ${picked}` : undefined);
  const order = [desc(effectiveAt), desc(T.id), sql`i.ord`];

  const rowOf = (f: Finding, r: IssueRecord): ReportRow => ({
    cells: {
      issue: REPORT_ISSUE_LABELS[f.issue],
      date: bakuDateString(r.entryAt ?? r.exitAt ?? r.operationDate ?? r.createdAt),
      type: OPERATION_TYPE_LABELS[r.operationType],
      plate: r.plateNumber,
      company: r.senderCompanyName,
      detail: issueDetail(f.issue, r, f.missing),
    },
    filter: null,
    cancelledFilter: null,
    recordId: r.id,
  });

  const notes = [NOTE.openEntry, NOTE.netMismatch, NOTE.missingField];
  const fields = MISSING.map((m, i) => ({ label: m.label, count: Number(counts[`f${i}`] ?? 0) }))
    .filter((f) => f.count > 0)
    .sort((a, b) => b.count - a.count || byName(a.label, b.label));
  if (fields.length) notes.push(`Boş qalan məcburi sahələr üzrə sətir sayı: ${fields.map((f) => `${f.label} — ${numberText(f.count)}`).join("; ")}.`);
  notes.push(NOTE.issuesLive);

  return {
    columns: [
      { key: "issue", label: "Uyğunsuzluq", type: "text" },
      { key: "date", label: "Tarix", type: "date" },
      { key: "type", label: "Qeyd növü", type: "text" },
      { key: "plate", label: "NV nömrəsi", type: "text" },
      { key: "company", label: "Göndərən şirkət", type: "text" },
      { key: "detail", label: "Təfərrüat", type: "text" },
    ],
    totals: {},
    notes,
    issues,
    total: picked ? (issues.find((i) => i.key === picked)?.count ?? 0) : issues.reduce((n, i) => n + i.count, 0),
    rows: async (offset, limit) => {
      const q = db.select({ ...issueFields, ...findingFields }).from(T)
        .innerJoin(issuesForRecord, sql`i.found`).where(condition).orderBy(...order).offset(offset);
      const page = await (limit === null ? q : q.limit(limit));
      return page.map(row => rowOf(row, row));
    },
    each: async (emit) => {
      const all = await db.select(findingFields).from(T)
        .innerJoin(issuesForRecord, sql`i.found`).where(condition).orderBy(...order);
      for (let i = 0; i < all.length; i += EXPORT_CHUNK) {
        const chunk = all.slice(i, i + EXPORT_CHUNK);
        const records = await db.select(issueFields).from(T).where(inArray(T.id, [...new Set(chunk.map(f => f.id))]));
        const byId = new Map(records.map(r => [r.id, r]));
        for (const f of chunk) {
          const record = byId.get(f.id);
          if (record) emit(rowOf(f, record));
        }
      }
    },
  };
}

// ---------------------------------------------------------------- the report

const EXPORT_CHUNK = 1000;

function build(c: Context): Promise<Built> {
  switch (c.params.kind) {
    case "period":
      return periodReport(c);
    case "company":
      return nameReport(c, T.senderCompanyName, "Göndərən şirkət", { name: "senderCompanyName", without: "senderCompany" });
    case "project":
      return nameReport(c, T.projectName, "Layihə", { name: "projectName", without: "project" });
    case "material":
      return materialReport(c);
    case "operator":
      return operatorReport(c);
    case "duplicate_invoices":
      return duplicateInvoiceReport(c);
    case "discrepancies":
      return discrepancyReport(c);
  }
}

function head(c: Context, built: Built): Omit<ScaleReport, "rows" | "page" | "pageSize"> {
  return {
    kind: c.params.kind,
    title: SCALE_REPORT_TITLES[c.params.kind],
    dateFrom: c.dateFrom,
    dateTo: c.dateTo,
    groupBy: built.groupBy ?? null,
    columns: built.columns,
    totals: built.totals,
    total: built.total,
    notes: built.notes,
    issues: built.issues ?? [],
    unitTotals: built.unitTotals ?? [],
  };
}

/** One page of a report with the totals of the whole report. */
export async function scaleReport(params: ScaleReportParams, user: Pick<User, "role">, now: Date, page: number, pageSize: number): Promise<ScaleReport> {
  const c = contextOf(params, user, now);
  // Only overlap identical authorized pages. Include resolved dates for
  // requests spanning midnight. Exports keep their own cursor and audit.
  return sharedRead(["scale-report", user.role, c.dateFrom, c.dateTo, params, page, pageSize], async () => {
    const built = await build(c);
    return { ...head(c, built), rows: await built.rows((page - 1) * pageSize, pageSize), page, pageSize };
  });
}

export type ScaleReportExport = {
  report: Omit<ScaleReport, "rows" | "page" | "pageSize">;
  /** The filters of the request in words, for the header of the file. */
  filters: string[];
  /** Every row of the report, in the order of the screen. */
  eachRow: (emit: (row: ReportRow) => void) => Promise<void>;
};

/** The whole report for the Excel file: the same builder as the screen, read to the end. */
export async function scaleReportExport(params: ScaleReportParams, user: Pick<User, "role">, now: Date): Promise<ScaleReportExport> {
  const c = contextOf(params, user, now);
  const built = await build(c);
  const eachRow =
    built.each ??
    (async (emit: (row: ReportRow) => void) => {
      for (let offset = 0; ; offset += EXPORT_CHUNK) {
        const rows = await built.rows(offset, EXPORT_CHUNK);
        for (const row of rows) emit(row);
        if (rows.length < EXPORT_CHUNK) break;
      }
    });
  return { report: head(c, built), filters: await describeFilters(params), eachRow };
}

async function catalogName(table: typeof companiesTable | typeof projectsTable | typeof productsTable, id: number): Promise<string> {
  const [row] = await db.select({ name: table.name }).from(table).where(eq(table.id, id));
  return row?.name ?? `№${id}`;
}

/** The filters of a request as the header of an export states them. */
export async function describeFilters(p: ScaleReportParams): Promise<string[]> {
  const out: string[] = [];
  if (p.kind === "period") out.push(`Bölgü: ${BUCKET_HEADINGS[p.groupBy ?? "day"].toLocaleLowerCase("az")} üzrə`);
  if (p.kind === "discrepancies" && p.issue) out.push(`Uyğunsuzluq: ${REPORT_ISSUE_LABELS[p.issue]}`);
  if (p.operationType && p.kind !== "duplicate_invoices") out.push(`Qeyd növü: ${OPERATION_TYPE_LABELS[p.operationType]}`);
  if (p.direction) out.push(`İstiqamət: ${DIRECTION_LABELS[p.direction]}`);
  if (p.companyId) out.push(`Şirkət: ${await catalogName(companiesTable, p.companyId)}`);
  if (p.projectId) out.push(`Layihə: ${await catalogName(projectsTable, p.projectId)}`);
  if (p.productId) out.push(`Material: ${await catalogName(productsTable, p.productId)}`);
  if (p.plate?.trim()) out.push(`NV nömrəsi: ${p.plate.trim()}`);
  return out;
}
