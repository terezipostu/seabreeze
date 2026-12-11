# Phase 2.5 — PostgreSQL / Supabase connection pool

The existing application-wide pg Pool is retained; no second pool, SQL probe, schema change, connection-string rewrite, SSL change, or new dependency. The default limits remain max=10 connections per process, idle timeout=10000ms, connection acquisition/establishment timeout=0 (unlimited). TCP keepalive is enabled. An idle-client error listener prevents an unhandled EventEmitter error from crashing the server; pg itself removes the affected idle client. It does not retry failed writes or hide ordinary query errors.

The API process samples pool.totalCount, idleCount, waitingCount every 30 seconds, without issuing SQL. A nonzero queue triggers a warning. Normal samples are opt-in; the timer is unref'd. Samples can miss short-lived contention; this is a first diagnostic, not a complete latency profiler. No connection details or queries are logged by this addition.

Optional PowerShell settings, only after establishing baseline metrics:
    $env:SEABREEZE_DB_POOL_METRICS = "1"
    pnpm local:dev

Optional tuning (examples, not recommended production values without measurement):
    $env:SEABREEZE_DB_POOL_MAX = "5"
    $env:SEABREEZE_DB_IDLE_MS = "30000"
    $env:SEABREEZE_DB_CONNECT_MS = "12000"

The connection timeout can cause queued or new connection acquisitions to fail under saturation; it is not a statement/transaction timeout. Do not change it, or the maximum, on a live service without testing. Longer idle times may reduce connection churn but also retain scarce Supabase connections. Account for all server processes and Supabase's own pooler limits. Invalid nonblank settings fail at startup without printing their value. To undo optional settings, remove the corresponding environment variables from the launching terminal, then restart; no .env edit is required. Existing settings in .env take precedence in local/run.mjs.

Validation from workspace root (unit tests do not connect to a database):
    pnpm typecheck
    pnpm --filter @workspace/api-server exec tsx --test ../../lib/db/src/pool-options.test.ts

Verify API and panel start and log in normally. Enable metrics temporarily and record several samples during normal use. Compare response timings and waiting counts before changing pool size. Test network recovery only in an isolated environment. No measured speed improvement is claimed; this patch prioritizes resilience and evidence-based sizing.
