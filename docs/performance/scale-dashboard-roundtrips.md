# Scale dashboard round-trip optimization

Baseline: the 2026-12-12 live GET /api/dashboard/summary sample was 3.744 s; earlier samples reached 6.709 and 12.769 s. The nearby health endpoint was around 0.31 s. These are not controlled benchmarks.

## Changes

- Full scale dashboard only. Combine the independent on-site and pending-correction counts in a single SELECT of two scalar subqueries.
- Arrange all other existing queries into four bounded waves, each with no more than four simultaneous queries per request (including the shared figures and enrichment helpers).
- Preserve the Baku date predicates, cancelled-record rules, exit bucketing, weight formulas, recent/on-site ordering and limits, group rankings, historical period totals, shared serialization, permission check and response schema.
- No cache, schema migration, new index, persistent setting, account/permission change or journal change. The operator shift endpoint is untouched. As before, the reads are not an atomic snapshot across concurrent writes.
- Several concurrent dashboard requests may still contend for the shared connection pool. Do not raise the pool limit solely for this change; compare wall-clock latency and pool waiting.

## Validation

Run the workspace typecheck and the entire reports integration test file against isolated localhost PostgreSQL only. The report fixture is shared across tests; do not filter out its setup cases. New checks cover ranking, seven calendar days, overlap of the independently ordered lists, and an empty historical period; existing tests cover totals, historical data, operator scope and permissions.

After a successful local test, restart only between live hauling syncs. Keep the existing hauling prefilter, JSONB, batch-size and timing flags. Compare multiple full dashboard requests on the same date range, preferably with one open panel and similar load. Target 1–2 s; this is not a promised improvement. Revert this commit if the new grouping causes a regression.
