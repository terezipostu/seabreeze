type Point = { active: boolean; open: unknown };
type Activity<T> = { dateFrom: string; dateTo: string; points: T[] };

// Retain usable options while a new period loads, never the previous period's
// figures. A historical point is still relevant when the range expands.
export function pointShiftPeriod<T extends Point>(
  data: Activity<T> | undefined, range: { from: string; to: string },
) {
  if (!data) return { choices: [], report: undefined };
  if (data.dateFrom === range.from && data.dateTo === range.to) {
    return { choices: data.points, report: data };
  }
  const expands = range.from <= data.dateFrom && range.to >= data.dateTo;
  const choices = expands ? data.points : data.points.filter(p => p.active || p.open);
  return { choices, report: undefined };
}
