/** Seven Baku calendar days, including today; the dashboard alone uses this rolling window. */
export function lastSevenDays(today: string): { from: string; to: string } {
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
  return { from, to: today };
}
