/** One set of hourly totals, using Baku's existing shift windows. Day is
 * 08:00–18:00; 18:00 belongs to night, ending at the next midnight. */
export const hourLabel = (hour: number) => `${String(hour % 24).padStart(2, "0")}:00`;

export function hourlyIntensity(points: readonly { hourlyTrips?: readonly number[] }[]) {
  const hours = Array.from({ length: 16 }, (_, i) => {
    const hour = i + 8;
    const trips = points.reduce((n, p) => n + (p.hourlyTrips?.[hour] ?? 0), 0);
    return { hour, trips };
  });
  const max = Math.max(0, ...hours.map(h => h.trips));
  const peak = max > 0 ? hours.find(h => h.trips === max)?.hour : undefined;
  const makeShift = (key: "day" | "night", rows: typeof hours) => ({
    key, rows, total: rows.reduce((n, h) => n + h.trips, 0),
  });
  return { max, peak, shifts: [makeShift("day", hours.slice(0, 10)), makeShift("night", hours.slice(10))] };
}
