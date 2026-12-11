# Phase 2.3 — Shared polling observers

Tərəzi Shell already polls bot pending counts every five seconds, and cargo counts, approved-device request counts and the on-site vehicles list every 30 seconds. The corresponding page observers previously configured a second timer on those same keys. TanStack Query shares the cache and can deduplicate simultaneous requests, but separately scheduled observers can still generate additional requests. The Shell remains the recurring refresh owner. Page observers now use the shared options: no separate polling, no automatic refetch on mount if cached, no extra retry. Initial fetching, manual retry, cache updates, query invalidation and existing mutation flows are retained. The bot-count query is enabled only with bot.requests.view; the cargo-only screen no longer starts the bot-count observer. Existing permission checks and business data are unchanged.

The actual bot request list retains five-second polling. Cargo list/detail, device list and Mərkəzi Anbar department request polling are unchanged. The existing Shell refresh cadence is unchanged. Background-tab behavior is unchanged. No server, database, migration or environment changes. There is no claimed measured percentage: compare browser Network request counts and live updates with a consistent role and open page before/after.

Validation:
    pnpm typecheck
    pnpm --filter @workspace/seabreeze-panel exec tsx --test src/lib/shared-shell-query.test.ts

Confirm the Shell and page counts agree, on-site list updates, manual retry works, and an authorized WhatsApp or panel decision updates the pending list/count. Confirm cargo-only users do not receive unnecessary bot-count 403 responses. Check device approvals with an isolated test account, never destructive operations against live data.
