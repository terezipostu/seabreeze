type Point = { active: boolean; open: unknown };
type Activity<T> = { dateRanges?: string; dateFrom: string; dateTo: string; points: T[] };

// Retain usable options while a new period loads, never the previous period's
// figures. A historical point is still relevant when the range expands.
export function pointShiftPeriod<T extends Point>(
  data: Activity<T> | undefined, range: { dateRanges?: string; from: string; to: string },
) {
  if (!data) return { choices: [], report: undefined };
  if (data.dateFrom === range.from && data.dateTo === range.to && data.dateRanges === range.dateRanges) {
    return { choices: data.points, report: data };
  }
  const expands = !range.dateRanges && range.from <= data.dateFrom && range.to >= data.dateTo;
  const choices = expands ? data.points : data.points.filter(p => p.active || p.open);
  return { choices, report: undefined };
}
