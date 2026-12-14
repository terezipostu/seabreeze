import { or, type SQL } from "drizzle-orm";
import { isRealDate } from "../time";

// The outer bounds stay compatible with single-period clients. Extra ranges
// are used only for gaps, never to widen the requested bounds.
export function datePeriods(from: string, to: string, encoded?: string) {
  if (!encoded) return [{ from, to }];
  return encoded.split(",").map(pair => ({ from: pair.slice(0, 10), to: pair.slice(11) }));
}

export function validDateRanges(input: unknown, from: unknown, to: unknown): input is string | undefined {
  if (input === undefined) return true;
  if (typeof input !== "string" || typeof from !== "string" || typeof to !== "string" ||
      !/^\d{4}-\d\d-\d\d:\d{4}-\d\d-\d\d(,\d{4}-\d\d-\d\d:\d{4}-\d\d-\d\d){0,6}$/.test(input)) return false;
  const dates = datePeriods(from, to, input);
  return dates[0]!.from === from && dates[dates.length - 1]!.to === to &&
    dates.every((d, i) => isRealDate(d.from) && isRealDate(d.to) && d.from <= d.to && (!i || dates[i - 1]!.to < d.from));
}

export function inPeriods(from: string, to: string, encoded: string | undefined, predicate: (start: string, end: string) => SQL) {
  return or(...datePeriods(from, to, encoded).map(d => predicate(d.from, d.to)))!;
}

// OpenAPI form/explode arrays arrive as a scalar for one occurrence and an
// array for repeated keys. Preserve commas and whitespace in exact names.
export function haulingFilterParams(query: Record<string, unknown>) {
  if (!validDateRanges(query.dateRanges, query.dateFrom, query.dateTo)) return null;
  const normalized = { ...query };
  for (const name of ["project", "point", "contractor", "category", "transportType", "source", "status"]) {
    const input = query[name];
    if (input === undefined) continue;
    const items = Array.isArray(input) ? input : [input];
    if (items.some(item => typeof item !== "string")) return null;
    const values = [...new Set(items.filter(item => item !== ""))];
    if (values.length) normalized[name] = values;
    else delete normalized[name];
  }
  return normalized;
}

export type Choices<T extends string = string> = T | T[];

export function values<T extends string>(input?: Choices<T>): T[] {
  return Array.isArray(input) ? input : input ? [input] : [];
}
