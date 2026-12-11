# Receipt JSONB transport experiment

Baseline: live run 669 read 20,404 receipts in 457.242 seconds, with 428.798 seconds in the receipt upsert stage (93.78%). This is application wall-clock time, not SQL execution time alone.

## Scope
- Default off; requires both SEABREEZE_HAULING_RECEIPT_JSONB=1 and SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS=1.
- Same existing row-count limit (200 by default, 500/1000 opt-in). Keep 500 for the initial A/B comparison. Only receipt transport changes: one bound JSONB string per chunk instead of individual bind parameters.
- Existing PostgreSQL composite type converts values; the same null-safe conflict predicate is used, including missing_since. id/defaults, source mapping, deduplication, resource results, complete/partial/empty answer safeguards, and receipt transaction boundary are preserved.
- No migration, new table, persistent settings, credentials, journal or schedule change. No payload logging is added. JSONB can increase bytes on the wire due to field names; speedup is not assumed.
- Disable by removing the JSONB flag or setting it to 0 and restarting between runs. The old VALUES path stays available. Do not interrupt a live receipt transaction or run tests against Supabase.

## Validation before enabling
Run typechecks and the receipt sync integration tests against the isolated localhost PostgreSQL test database only. The test helper recreates the test schema. The new tests compare every stored business column to VALUES, exercise unchanged/changed/missing/returning/partial/empty receipts, and check transaction rollback across 500-row batches.

Compare full live runs with the same batch size and timing enabled. Inspect receipts.upsert, receipts.transaction and final resource counts. Nested stages overlap. No performance gain is claimed until measured.
