/** With the seven-day chart and its grid partner, the recent records
 * start after the period picker, metrics, totals, actions and trend.
 * Below xl the metrics occupy two rows. Stay eager on taller screens. */
export function scaleDetailsBelowFold(width: number, height: number, days: number, records: number) {
  return days > 0 && records > 0 && height <= (width < 1280 ? 960 : 800);
}
