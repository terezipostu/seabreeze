/** Presentation-only helpers: keep the server's order and all original statistics. */
type PointMetrics = {
  unloads: number;
  vehicles: number;
  totals: readonly { quantity: number; trips?: number }[];
};

type PointFilters = {
  project?: string;
  point?: string;
  transportType?: string;
};

/** Today and three unrestricted selectors are the initial (unfiltered) view. */
export function dashboardPointFiltersActive(period: string, filters: PointFilters): boolean {
  return period !== "today" || Boolean(filters.project || filters.point || filters.transportType);
}

/** Open shifts alone do not count as matching hauling operations. */
export function visibleDashboardPoints<T extends PointMetrics>(points: readonly T[], hideZeros: boolean): readonly T[] {
  if (!hideZeros) return points;
  return points.filter((p) => p.unloads !== 0 || p.vehicles !== 0 || p.totals.some((total) => total.quantity !== 0 || (total.trips ?? 0) !== 0));
}
