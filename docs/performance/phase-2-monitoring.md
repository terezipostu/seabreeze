# Phase 2.8 — Passive performance monitoring

Enable for the API process only:
    $env:SEABREEZE_PERF_METRICS = "1"; pnpm local:dev

Every 60 seconds the server emits one perf.summary event in its existing terminal logger. LOG_LEVEL must permit info. The monitor is disabled by default and uses an unref'd timer. It does not write to the activity journal, the security journal, files or PostgreSQL, add a public endpoint, or issue queries. The existing 2.5 pool logging is independent and can be enabled or disabled separately.

Metrics: process CPU relative to a single core (can exceed 100% for multithreaded work), RSS, V8 heap used/total, external memory, event loop utilization, pool total/idle/waiting snapshot, and HTTP completions grouped by fixed known routes. Other routes are combined into one bucket; no identifiers, paths containing IDs, bodies, credentials, raw SQL or parameters are retained. Per bucket: count, mean, maximum, approximate p95 upper bound from fixed histogram, slow requests >=2000 ms, HTTP 5xx and aborted requests. Aborted requests are excluded from latency distributions. The window is based on completion time, not start time; in-flight requests appear only when they finish or disconnect. Memory is bounded by the fixed number of route buckets. The p95 is an upper bound, not exact. Pool snapshots may miss short queues. CPU/RAM figures are for the Node API process, not the browser, Vite, entire PC or Supabase. HTTP latency includes middleware/database/network waits in the server, not individual SQL execution time or client rendering.

Run unit tests (no database connection):
    pnpm typecheck
    pnpm --filter @workspace/api-server exec tsx --test src/lib/performance-stats.test.ts

Collect at least five minutes of normal read-only navigation across Dashboard, records, on-site, requests, warehouse and search, plus an idle interval. Do not create fake live records, clear data, or run load/stress tests on production. Share perf.summary lines and ordinary error codes only, never secrets or sensitive request data. Compare like-for-like workload windows; existing historical log samples are not a controlled baseline. No claim of actual performance gain until measured. To disable: stop server, Remove-Item Env:SEABREEZE_PERF_METRICS -ErrorAction SilentlyContinue, restart. No .env changes required. Existing permissions, data, polling and business logic unchanged.
