/** Presentation-only helpers: filter and order cards without changing any statistics. */
type PointMetrics = {
  unloads: number;
  vehicles: number;
  totals: readonly { quantity: number; trips?: number }[];
};

type PointFilters = {
  project?: string | readonly string[];
  point?: string | readonly string[];
  transportType?: string | readonly string[];
};

/** Today and three unrestricted selectors are the initial (unfiltered) view. */
export function dashboardPointFiltersActive(period: string, filters: PointFilters): boolean {
  return period !== "today" || Boolean(filters.project?.length || filters.point?.length || filters.transportType?.length);
}

/** Open shifts alone do not count as matching hauling operations. */
export function visibleDashboardPoints<T extends PointMetrics>(points: readonly T[], hideZeros: boolean): readonly T[] {
  if (!hideZeros) return points;
  return points.filter((p) => p.unloads !== 0 || p.vehicles !== 0 || p.totals.some((total) => total.quantity !== 0 || (total.trips ?? 0) !== 0));
}

/** Active points come first in their existing relative order. Inactive points
 * follow in Azerbaijani alphabetical order; unnamed points come last.
 * Do not mutate the server/query-cache array. */
export function orderDashboardPoints<T extends { name: string | null; openShiftNo: number | null }>(points: readonly T[]): T[] {
  const active = points.filter(p => p.openShiftNo !== null);
  const inactive = points.filter(p => p.openShiftNo === null).sort((a, b) => {
    if (a.name === null || b.name === null) return Number(a.name === null) - Number(b.name === null);
    return a.name.localeCompare(b.name, "az-AZ");
  });
  return [...active, ...inactive];
}

/** Hide only the explicitly named test checkpoint in leadership point cards.
 * This is not a data filter: preserve all recorded operations and totals. */
export function hideTestDashboardPoints<T extends { name: string | null }>(points: readonly T[]): T[] {
  return points.filter(p => {
    const name = (p.name ?? "").toLocaleLowerCase("az-AZ").replace(/ə/g, "e").replace(/[\s_-]+/g, "").trim();
    return name !== "testmenteqe" && name !== "testmenteqesi";
  });
}

/** Conservative lower bound for the regular dashboard. Ignore page padding
 * when counting 240px columns. Short grids and tall screens keep the table
 * in the first render. No synchronous DOM measurement during navigation. */
export function receiptsBelowFold(points: number, width: number, height: number) {
  const available = width >= 1024 ? width - 272 : width;
  const columns = Math.max(1, Math.floor(available / 240));
  // Allow 300px for the combined headers, metrics and section titles,
  // and 128px for each complete or partial row of point cards.
  return 300 + Math.ceil(points / columns) * 128 > height;
}
