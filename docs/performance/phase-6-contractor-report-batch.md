# Phase 6: contractor report round trips

The previous summary used one query to read its reset marker and five
parallel aggregate queries. The reset read is kept; the five aggregate
queries become one SELECT with a shared filtered relation. The previous
three filter-option queries become one SELECT with three sorted arrays.
This reduces statements and connection contention, not necessarily the
wall-clock latency of five previously parallel queries. The aggregate CTE
may materialize/spill for large datasets; measure before deployment.

The original filter builder, reset timestamp comparison, distinct vehicle
and file semantics, numeric casts, sorting (including NULL project groups),
rounding, permissions, response schema, Excel callers and write paths
remain unchanged. Empty aggregate results still return zeroes and arrays.

Read-only PostgreSQL verification on 2026-12-12: the aggregate SQL
returned the expected full JSON result for a synthetic three-row fixture
(decimal values, distinct vehicles, null project, volume tie) and for the
empty live contractor table. These SQL checks did not write to the DB.
They do not replace the integrated TypeScript and fixture tests. Run the
contractor-reports and hauling-summary-reset suites against an isolated
test database, plus workspace typecheck, before applying the patch locally.
Existing regression cases cover summary, filters, exports and reset; this
patch adds more filter/empty-result assertions. No live speedup is claimed.

No account, super_admin permission, schema, credential, activity journal,
or source data modification is included.
