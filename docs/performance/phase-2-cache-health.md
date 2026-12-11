# Phase 2.4 — Health probe and static metadata

The existing public GET /api/healthz endpoint previously ran through attachUser, which reads the session, user and device approval state from PostgreSQL for browsers with signed session cookies. NetWatch uses this endpoint to decide whether the server can be reached. Simply skipping all database work could cause misleading online indicators during database outages.

The route now runs after CORS, request logging and the security-audit observer (when present), before attachUser. It performs SELECT 1 instead of session joins, returns the same successful JSON, and reports HTTP 503 with status unavailable when the database query fails or exceeds four seconds. This deliberately adds a readiness requirement even for anonymous probes. Concurrent probes in the same process share one outstanding database operation. No successful or failed readiness result is cached after the underlying check settles. A timed-out query is not cancelled; while it is pending, callers receive the same timed-out result, avoiding an accumulating probe queue. Existing business requests still perform normal session/role/device checks. SELECT 1 confirms database connectivity, not schema correctness or all dependencies. Browser polling and offline queue behavior are not changed; verify offline/recovery behavior in an isolated environment. No secrets or database error details are returned.

The authenticated metadata endpoint already uses infinite stale time on the client. Its code-defined response is now built and validated once on the server, with the request language still selected per request and existing copy-on-write localization retained. No user data or permission decisions are cached; the endpoint still requires authentication. Changes to these code-defined values are picked up on server restart. No mutable business data is cached.

Validation:
    pnpm typecheck
    pnpm --filter @workspace/api-server exec tsx --test src/lib/health-probe.test.ts

Compare health timings and check GET /api/healthz with and without a session. Verify normal login, AZ/RU metadata labels, offline/reconnect behavior, and existing access controls. Do not disconnect the live database to simulate failures; use an isolated environment. No changes to database structure, .env, user credentials, business logic or storage. No measured speed gain claimed.
