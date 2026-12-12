# Phase 6: dashboard and shared period measures

- figuresBetween: two separate statements become one SELECT with the existing
  exit count as an independent scalar subquery. The placement and exit
  windows and caller's filters/scopes remain separate; cancellation,
  decimal sums and weight-source formulas are unchanged.
- Operator dashboard: three independent existing read statements execute in
  a bounded wave of three; the same authenticated user scope, ordering and
  subsequent record enrichment are preserved. Full dashboard waves remain
  bounded at four; period figures now require one SQL request.
- No shared authentication cache, permission change, schema change, new
  endpoint, audit change or business-data write. Super admin is unchanged.

The equivalent aggregate SQL was checked with synthetic PostgreSQL VALUES
on 2026-12-12 (cross-midnight exit, canceled record, scoped project,
document and historical weights); the expected result matched.
This checks SQL semantics, not emitted Drizzle SQL or the integrated
application. Existing reports integration cases and the new period test
must run in an isolated test DB, with workspace typecheck before local use.
No speedup is claimed until measured on the integrated server.
