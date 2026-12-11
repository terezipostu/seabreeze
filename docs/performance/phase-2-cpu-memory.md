# Phase 2.7 — CPU and memory allocation reduction

Scope: local/offline trips and the Tərəzi navigation/on-site list. No server worker scheduling, cache retention, permissions, database, offline persistence, synchronization, queue status, or business rule changes.

- buildTrips previously copied the existing operation group on each append. Appending into an invocation-owned array now avoids quadratic copying for large groups while preserving the initial sort, group order, member order and input immutability.
- localRecord previously allocated a copy of the full driver catalog for each record. It now uses the same id-first, case-insensitive name matching directly on the existing catalog, preserving first-match behavior.
- The shell memoizes its on-site merge and waiting-trip filter. The on-site screen memoizes merging and sorting. Dependencies include the server list timestamp, since it affects whether a locally saved record is still displayed. The elapsed-time display retains its prior behavior.
- Existing offline records and IndexedDB data remain intact. No retention shortening or deletion is introduced. No new dependencies.

Validation from workspace root:
    pnpm typecheck
    pnpm --filter @workspace/api-server exec tsx --test ../seabreeze-panel/src/lib/offline/local-trip.test.ts

The test file uses synthetic in-memory records; no database connection. In a test environment confirm local entry/exit, printed receipts, waiting status, synchronization and the on-site badge/list match before and after. Never delete or reset live records to test. Compare browser CPU/heap measurements using the same offline operation count, catalog size, and interaction sequence. The change reduces avoidable allocations and repeated work; no measured CPU/RAM percentage is claimed. Server CPU/RAM remain to be profiled in phase 2.8 before further tuning.
