# Phase 2.6 — Search request debouncing

The scale bot requests, bot document archive, warehouse requests and cargo board sent a different query key on each typed character. The new shared hook keeps text input responsive but commits nonempty search text after 300ms without another edit. Clearing search or changing dates/direction commits immediately, including any pending text. Pagination resets when the filter commits. The cargo export uses the same committed filter as the list. Existing request keys, API permissions, server-side matching, date/direction filters, polling intervals, and mutation workflows are unchanged. Existing debounced records and vehicle screens are unchanged. No DB migration, environment change or new package.

During typing the last committed search can remain visible for 300ms plus request time. Export reflects the committed list filter, not unfinished typing. Manual verification must confirm rapid typing, deletion, clearing, date changes, pagination, navigation away before the pause, and list/export consistency. Polling can still refresh the previously applied filter while a new search is being typed. This reduces intermediate search requests, not the SQL cost of a single search. No measured improvement claimed.

Validation:
    pnpm typecheck
    pnpm --filter @workspace/api-server exec tsx --test ../seabreeze-panel/src/lib/debounced-filter.test.ts

The policy unit tests do not access the DB. Browser testing is required to verify the full React lifecycle and Network request reduction.
