# Optional receipt prefilter

Live baseline: 669 VALUES run 457.242 s total / 428.798 s upsert. 672 JSONB run 375.721 s total / 348.608 s upsert, 20,404 valid receipts, no rejected or missing. pg_stat_statements reported 41 JSONB calls, zero affected rows and 1.536 s SQL execution. These measurements are not a controlled benchmark; application wall time includes transport.

## Behaviour

- Default off. Requires SEABREEZE_HAULING_RECEIPT_PREFILTER=1, SEABREEZE_HAULING_RECEIPT_JSONB=1, SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS=1.
- Every run still reads the entire source. Read ext_id and a compact SHA-256 signature of each non-missing stored receipt in the existing transaction. No persistent cache, schema change, stored hash, extension or new table.
- Compare canonical, length-prefixed UTF-8 fields (including all business columns). Timestamp comparison retains microseconds; numeric comparison is conservative at numeric(14,3) precision. Null, text and zero are distinct. Ambiguous or malformed inputs go to the existing typed upsert rather than being skipped.
- Missing rows are always sent when they return. Deleted rows are inserted again. The full valid source ID list is still passed to markMissing. Rejected/empty responses retain existing safeguards. Reported resource row counts remain the count of valid source rows, not the number of writes.
- The existing receipt transaction acquires SHARE ROW EXCLUSIVE on hauling_receipts for the compare/write interval, so concurrent writes and truncates cannot invalidate the comparison. Ordinary SELECT is compatible; other writes may wait. Existing run claiming, source requests, reporting and journal behavior are unchanged. No new global lock or persistent setting.
- SHA-256 collision risk is nonzero but negligible; this is an opt-in comparison optimization, not a mathematically collision-free equality proof. The original SQL conflict predicate still applies to all submitted candidates. The sequence no longer consumes values for skipped rows; existing IDs and data are not renumbered.
- No source values, fingerprints, credentials or addresses are added to logs.

## Validation and rollback

Use only isolated local PostgreSQL for tests; the test helper recreates the test schema. Run TypeScript checks, and sync integration tests including the two prefilter tests. Verify all identical rows are skipped, database edits/deletion are detected, sub-millisecond timestamp differences and uncertain numeric values are submitted, missing/returning/partial/empty cases work, and cross-batch failures roll back.

Keep the receipt batch size 500 initially. With sync timing enabled, receipts.upsert includes comparison plus candidate writes, receipts.prefilter measures comparison, receipts.upsertCandidates measures submitted candidates. The counts event hauling.sync.receipt_prefilter reports sourceRows, upsertRows and skippedRows. Counters are candidate counts, not committed write counts. Compare successful full runs, never sum nested stages.

Disable the prefilter with SEABREEZE_HAULING_RECEIPT_PREFILTER=0 (or unset it) on the next server start. The existing JSONB and VALUES alternatives remain. Do not interrupt a running sync to activate or deactivate the experiment. No speedup is assumed until live measurements.
