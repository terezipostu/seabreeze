/** Seven Baku calendar days, including today; shared by leadership dashboard and detail reports. */
export function lastSevenDays(today: string): { from: string; to: string } {
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
  return { from, to: today };
}

/** Use the same normalized date bounds for both leadership report views.
 * Preserve the chosen custom range and use a rolling week instead of the
 * calendar week used by other roles and screens. */
export function leadershipReportRange(key: string, range: { from: string; to: string }, today: string): { from: string; to: string } {
  const selected = key === "week" ? lastSevenDays(today) : range;
  return selected.from <= selected.to ? selected : { from: selected.to, to: selected.from };
}
