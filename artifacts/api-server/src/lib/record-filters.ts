/**
 * The filters of the records list. The list, its Excel export and every
 * report build their WHERE here, so a row of a report and the list it opens
 * count the same records.
 *
 * Compare the label displayed in the report. Current product IDs use the
 * catalog label, while historical lines keep the spelling at import.
 */
import { and, eq, gte, ilike, lt, ne, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { recordsTable, recordLinesTable, UNITS, type Unit } from "@workspace/db";
import { effectiveAt, onSiteCondition, outsideBin } from "./records";
import { normalizePlate } from "./catalogs";
import { bakuDayEnd, bakuDayStart, isValidDateString } from "./time";

export const WITHOUT_KEYS = ["senderCompany", "project", "product", "creator"] as const;
export type WithoutKey = (typeof WITHOUT_KEYS)[number];

export type RecordFilters = {
  q?: string;
  operationType?: string;
  direction?: string;
  status?: string;
  origin?: string;
  /** Inclusive Baku days; a record is placed by its effective time. */
  dateFrom?: string;
  dateTo?: string;
  plate?: string;
  /** Sender or receiver. */
  companyId?: number;
  projectId?: number;
  vehicleId?: number;
  driverId?: number;
  createdById?: number;
  onSite?: boolean;
  /** A goods line of this catalog product. */
  productId?: number;
  /** Exactly as written. */
  senderCompanyName?: string;
  projectName?: string;
  /** A goods line with this name, exactly as written. */
  productName?: string;
  /** The unit of that same line — see `LINE_UNIT_KEY`. */
  lineUnit?: string;
  /** Compared without letter case. */
  documentNo?: string;
  /** Records where this is not given. */
  without?: WithoutKey;
  excludeCancelled?: boolean;
};

/**
 * A boolean of a query string. The generated parser turns any non-empty text
 * into `true` — "false" included — so a flag is read from the raw value.
 */
export function queryFlag(raw: unknown): boolean {
  return raw === true || raw === "true" || raw === "1";
}

/** The name a record writes, or nothing when the text is empty or blank. The spelling is left as it is. */
export function writtenName(column: AnyPgColumn): SQL<string | null> {
  return sql<string | null>`case when btrim(${column}) = '' then null else ${column} end`;
}

/**
 * What tells the units of goods lines apart: a unit of the panel's list by
 * its key, a unit the panel does not recognise as `text:` + the text as
 * written, a line without a unit as `none`.
 */
export const LINE_UNIT_KEY: SQL<string> = sql<string>`coalesce(${recordLinesTable.unit}::text, 'text:' || nullif(${recordLinesTable.unitText}, ''), 'none')`;

function lineUnitCondition(key: string): SQL {
  if (key === "none") return sql`${recordLinesTable.unit} is null and nullif(${recordLinesTable.unitText}, '') is null`;
  if (key.startsWith("text:")) return sql`${recordLinesTable.unit} is null and ${recordLinesTable.unitText} = ${key.slice(5)}`;
  return (UNITS as readonly string[]).includes(key) ? eq(recordLinesTable.unit, key as Unit) : sql`false`;
}

/** What a goods line has to be for the product filters; none of them given — nothing. */
export function lineConditions(f: Pick<RecordFilters, "productId" | "productName" | "lineUnit">): SQL[] {
  const line: SQL[] = [];
  if (f.productId) line.push(eq(recordLinesTable.productId, f.productId));
  if (f.productName !== undefined && f.productName !== "") line.push(sql`(case when "records"."origin" = 'historical_excel'
    then ${recordLinesTable.productName} else coalesce(
      (select nullif(btrim(p.name), '') from products p where p.id = ${recordLinesTable.productId}),
      btrim(${recordLinesTable.productName})) end) = ${f.productName}`);
  if (f.lineUnit) line.push(lineUnitCondition(f.lineUnit));
  return line;
}

const hasLine = (extra?: SQL): SQL =>
  sql`exists (select 1 from ${recordLinesTable} where ${recordLinesTable.recordId} = ${recordsTable.id}${extra ? sql` and ${extra}` : sql``})`;

const notGiven: Record<WithoutKey, SQL> = {
  senderCompany: sql`${writtenName(recordsTable.senderCompanyName)} is null`,
  project: sql`${writtenName(recordsTable.projectName)} is null`,
  product: sql`not ${hasLine()}`,
  creator: sql`${recordsTable.createdById} is null`,
};

export function buildRecordConditions(f: RecordFilters): SQL[] {
  const conds: SQL[] = [outsideBin];
  if (f.q) {
    const term = `%${f.q.trim()}%`;
    const plateTerm = `%${normalizePlate(f.q)}%`;
    conds.push(
      or(
        ilike(recordsTable.plateNumber, plateTerm),
        ilike(recordsTable.documentNo, term),
        ilike(recordsTable.receiptNo, term),
        ilike(recordsTable.driverName, term),
        ilike(recordsTable.senderCompanyName, term),
        ilike(recordsTable.receiverCompanyName, term),
        ilike(recordsTable.projectName, term),
        sql`exists (select 1 from sb_registration.record_projects rp join public.projects p on p.id=rp.project_id
          where rp.record_id=records.id and p.name ilike ${term})`,
        ilike(recordsTable.note, term),
        hasLine(ilike(recordLinesTable.productName, term)),
      )!,
    );
  }
  if (f.operationType) conds.push(eq(recordsTable.operationType, f.operationType as never));
  if (f.direction) conds.push(eq(recordsTable.direction, f.direction as never));
  if (f.status) conds.push(eq(recordsTable.status, f.status as never));
  if (f.origin) conds.push(eq(recordsTable.origin, f.origin as never));
  if (isValidDateString(f.dateFrom)) conds.push(gte(effectiveAt, bakuDayStart(f.dateFrom)));
  if (isValidDateString(f.dateTo)) conds.push(lt(effectiveAt, bakuDayEnd(f.dateTo)));
  if (f.plate) conds.push(ilike(recordsTable.plateNumber, `%${normalizePlate(f.plate)}%`));
  if (f.companyId)
    conds.push(
      or(eq(recordsTable.senderCompanyId, f.companyId), eq(recordsTable.receiverCompanyId, f.companyId))!,
    );
  if (f.projectId) conds.push(sql`(${recordsTable.projectId} = ${f.projectId} or exists
    (select 1 from sb_registration.record_projects rp where rp.record_id=records.id and rp.project_id=${f.projectId}))`);
  if (f.vehicleId) conds.push(eq(recordsTable.vehicleId, f.vehicleId));
  if (f.driverId) conds.push(eq(recordsTable.driverId, f.driverId));
  if (f.createdById) conds.push(eq(recordsTable.createdById, f.createdById));
  if (f.onSite) conds.push(onSiteCondition);
  // One goods line has to answer all the product filters together: «Qum» in tons, not «Qum» on one line and tons on another.
  const line = lineConditions(f);
  if (line.length) conds.push(hasLine(and(...line)));
  if (f.senderCompanyName) conds.push(eq(recordsTable.senderCompanyName, f.senderCompanyName));
  if (f.projectName) conds.push(eq(recordsTable.projectName, f.projectName));
  if (f.documentNo?.trim()) conds.push(sql`lower(${recordsTable.documentNo}) = lower(${f.documentNo})`);
  if (f.without) conds.push(notGiven[f.without]);
  if (f.excludeCancelled) conds.push(ne(recordsTable.status, "cancelled"));
  return conds;
}
