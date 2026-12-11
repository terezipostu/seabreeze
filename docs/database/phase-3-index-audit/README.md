# Phase 3.1 — database inventory and index candidates (read only)

Reviewed repository schema and read paths at eb0a16d. Live Supabase has not been queried. Existing indexes include records entry/exit/date/status/type, bot requests status+created date, warehouse cargo status+created date, sessions user id and hauling date/plate indexes. Do not add duplicate indexes from generic templates.

Prioritized candidates, **not migrations**:
1. records: expression index on coalesce(entry_at, exit_at, operation_date, created_at), id — records list and dashboard period filtering/sorting. Separate date indexes do not directly index this expression.
2. records: partial index on coalesce(entry_at, created_at), id with predicate origin='panel', operation_type='scale', status IN ('active','pending_check'), exit_at IS NULL — matches on-site condition. Evaluate parameterized plans and user scope before selecting it.
3. sessions: expires_at — current schema indexes user_id and primary id; expired-session cleanup filters expires_at. Benefit depends on cardinality and cleanup cost.
4. bot_drafts: started_at — current sweep filters this column; a small drafts table may not justify an index.

No CREATE INDEX, DROP INDEX, ALTER, VACUUM, ANALYZE, extension enablement, migration or reset in these files. No .env or application-code change. These SQL blocks are opt-in; cherry-picking does not execute them. No live schema or statistics verified.

How to use: open Supabase SQL Editor and paste/run the entire inventory.sql block (including BEGIN READ ONLY and ROLLBACK). Then paste/run explain-plans.sql separately. Some SQL editors show only the final statement; if so, execute the SELECT/EXPLAIN statements separately inside a read-only transaction or capture each result as available. If permission or timeout errors occur, stop rather than relaxing limits. The audit reads only system catalogs/statistics and estimated plans. Do not run against an unrelated project. Results may contain internal schema/index names; share only these metadata and plans, not connection strings or personal records.

Interpretation: sequential scans on small tables may be optimal. idx_scan=0 alone is not proof of an unused index; counters can reset and indexes may enforce constraints. n_live_tup/n_dead_tup are estimates. EXPLAIN costs are not milliseconds. Example plans omit permission scopes, joins and optional filters, and are not end-to-end latency measurements. Index candidates require evidence, isolated validation and explicit approval before any live DDL. Check phase 2.8 runtime metrics alongside these findings.
