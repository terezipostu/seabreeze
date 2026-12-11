// Fixed labels only: never retain URLs, ids, request bodies or user data.
export const ROUTES = [
  "GET /api/healthz", "GET /api/meta", "GET /api/auth/me",
  "GET /api/dashboard/summary", "GET /api/dashboard/shift",
  "GET /api/records", "GET /api/records/on-site", "GET /api/correction-requests",
  "GET /api/bot/requests", "GET /api/bot/requests/count",
  "GET /api/cargo", "GET /api/cargo/count", "GET /api/devices/count",
  "GET /api/notices/current", "other",
] as const;
export type RouteLabel = (typeof ROUTES)[number];
const known = new Set<string>(ROUTES);
export function routeLabel(method: string, path: string): RouteLabel {
  const key = method + " " + path;
  return known.has(key) ? key as RouteLabel : "other";
}

const LIMITS = [100, 250, 500, 1000, 2000, 5000, 10000, 30000];
const SLOW_MS = 2000;
type Bucket = { count: number; total: number; max: number; slow: number; errors5xx: number; aborted: number; histogram: number[] };
function empty(): Bucket {
  return { count: 0, total: 0, max: 0, slow: 0, errors5xx: 0, aborted: 0, histogram: Array(LIMITS.length + 1).fill(0) };
}
export class RequestStats {
  private buckets = new Map<RouteLabel, Bucket>();
  observe(label: RouteLabel, ms: number, status: number | null): void {
    // Guard even internal callers against growing the set of labels.
    label = known.has(label) ? label : "other";
    if (!Number.isFinite(ms) || ms < 0) return;
    let b = this.buckets.get(label);
    if (!b) { b = empty(); this.buckets.set(label, b); }
    if (status === null) { b.aborted++; return; }
    b.count++;
    b.total += ms;
    b.max = Math.max(b.max, ms);
    if (ms >= SLOW_MS) b.slow++;
    if (status >= 500 && status < 600) b.errors5xx++;
    const i = LIMITS.findIndex(limit => ms <= limit);
    const slot = i < 0 ? LIMITS.length : i;
    b.histogram[slot] = (b.histogram[slot] ?? 0) + 1;
  }
  drain() {
    const rows = [...this.buckets.entries()].map(([route, b]) => {
      const rank = Math.ceil(b.count * 0.95);
      let sum = 0;
      const slot = b.histogram.findIndex(n => (sum += n) >= rank);
      const p95UpperMs = b.count ? Math.min(Math.ceil(b.max), LIMITS[slot] ?? Math.ceil(b.max)) : null;
      return { route, count: b.count, meanMs: b.count ? Math.round(b.total / b.count) : null,
        maxMs: b.count ? Math.ceil(b.max) : null, p95UpperMs,
        slow: b.slow, errors5xx: b.errors5xx, aborted: b.aborted };
    });
    this.buckets.clear();
    return rows.sort((a, b) => b.count - a.count);
  }
}
