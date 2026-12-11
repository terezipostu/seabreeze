-- Phase 3.1: representative plans, NOT actual execution timings.
-- EXPLAIN without ANALYZE; no table data is returned and no DML is executed.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';

-- Records: real effective-date expression and sort, representative 7-day window.
-- Deliberately omits per-user scope and optional filters; not a full API replica.
EXPLAIN (COSTS TRUE, FORMAT TEXT)
SELECT *
FROM public.records
WHERE coalesce(entry_at, exit_at, operation_date, created_at) >= now() - interval '7 days'
  AND coalesce(entry_at, exit_at, operation_date, created_at) < now()
ORDER BY coalesce(entry_at, exit_at, operation_date, created_at) DESC, id DESC
LIMIT 50;

-- On-site: same base condition and ordering as the endpoint, without user scope.
EXPLAIN (COSTS TRUE, FORMAT TEXT)
SELECT *
FROM public.records
WHERE origin = 'panel' AND operation_type = 'scale'
  AND status IN ('active','pending_check') AND exit_at IS NULL
ORDER BY coalesce(entry_at, created_at) ASC, id ASC
LIMIT 500;

-- Expired sessions: equivalent read predicate, not the application DELETE.
EXPLAIN (COSTS TRUE, FORMAT TEXT)
SELECT id FROM public.sessions WHERE expires_at < now();

-- Bot expiry: equivalent candidate-selection query, not the sweep or deletion.
EXPLAIN (COSTS TRUE, FORMAT TEXT)
SELECT number_id FROM public.bot_drafts
WHERE started_at < now() - interval '20 minutes' LIMIT 50;

ROLLBACK;
