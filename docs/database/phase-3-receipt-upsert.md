# Phase 3.3 — optional receipt write reduction

Baseline: repository independent-system eb0a16d. Audit provided by operator: 11,292,790 cumulative receipt updates and roughly 16,964 live rows. No live database accessed by this patch.

Default behavior is unchanged. Opt-in flag SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS=1 adds a PostgreSQL ON CONFLICT DO UPDATE WHERE condition for hauling_receipts only. IS DISTINCT FROM compares all existing payload columns, including missing_since and nullable fields, with typed EXCLUDED values; only id, extId and syncedAt are excluded. No new read query, hash, schema change, index, network call, scheduler change or transaction boundary change. Unique conflict checks, locks and sequence consumption may still occur even when writes are skipped. Other tables and downstream operation resolution are unchanged. Resource rows count still means accepted input rows, not physical writes.

Important semantic difference when enabled: a receipt's synced_at becomes the last insert or actual payload update (including return from missing), not the last read that contained that receipt. Resource lastSuccessAt / lastAttemptAt and sync-run history still report read freshness. The inspected mirror queries and live operation matching do not use the per-receipt timestamp, but external SQL/report consumers have not been exhaustively verified. Do not enable without approval and isolated testing. No change is made to historical timestamps when toggling the flag.

Validation without connecting to a database:
    pnpm typecheck
    pnpm --filter @workspace/api-server exec tsx --test src/lib/hauling/receipt-change-filter.test.ts
The full sync.test.ts suite contains destructive test setup (schema recreation, truncation). Run it ONLY on a separately provisioned disposable PostgreSQL instance, never the live Supabase project, with isolated DATABASE_URL and TEST_DATABASE_URL. It includes a new test for unchanged receipt, payload update, missing, return, stable ID and default behavior. These tests have not been executed by the branch author.

Do not use db push, migrations, resets, or live test fixtures. After approval and isolated test success, enable with a temporary process environment variable, not .env, and only during a controlled observation window. Compare pg_stat_user_tables n_tup_upd deltas for hauling_receipts across similar workloads and check successful sync history and report correctness. Do not reset stats. To disable, remove the environment variable and restart. A write reduction is expected but not measured; savings depend on how many rows actually change. No live rollout yet.
