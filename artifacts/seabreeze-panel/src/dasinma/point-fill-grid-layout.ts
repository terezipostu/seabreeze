/** Compact two-column ranking. Percentages are relative to ALL filtered points,
 * not merely the current page. Short viewports use fewer rows, never enlarge
 * the surrounding panel, and still expose all entries by paging. */
export type FillGridPoint = { key: string; name: string; volume: number };

/** The previous ring was min(36% of its column, 44px). Increase both
 * limits by 50%, preserving its aspect ratio, and reserve its full height. */
export function fillGridRowHeight(width: number | null): number {
  if (width === null || !Number.isFinite(width)) return 66;
  const columnWidth = Math.max(0, width - 3) / 2;
  return Math.max(36, Math.min(66, Math.ceil(columnWidth * 0.54)));
}

export function fillGridPageSize(height: number | null, width: number | null = null): number {
  if (height === null || !Number.isFinite(height)) return 10;
  return 2 * Math.max(1, Math.min(5, Math.floor((Math.max(0, height) + 2) / (fillGridRowHeight(width) + 2))));
}

export function fillGridPage(points: readonly FillGridPoint[], requestedPage: number, pageSize: number) {
  const valid = points.filter(p => Number.isFinite(p.volume) && p.volume > 0);
  const total = valid.reduce((n, p) => n + p.volume, 0);
  const size = Math.max(1, Math.min(10, Math.floor(pageSize) || 1));
  const pages = Math.max(1, Math.ceil(valid.length / size));
  const page = Math.max(1, Math.min(pages, Math.floor(requestedPage) || 1));
  const items = valid.slice((page - 1) * size, page * size).map(p => ({ ...p, share: total > 0 ? p.volume / total : 0 }));
  return { total, count: valid.length, page, pages, items };
}
