# Phase 6.1: passive route metrics

This patch adds 23 fixed department route labels to the existing opt-in
SEABREEZE_PERF_METRICS monitor. It does not add middleware, queries, API
calls, cache entries, endpoints, or permissions. Request counts include
all completed HTTP responses, not only 2xx; aborted requests are separate.
The p95UpperMs metric is a histogram upper bound, not an exact percentile.
Paths not on the fixed allowlist remain "other"; no query strings,
identifiers, headers, request or response bodies are retained.

Goal: distinguish hauling dashboard, receipts, reports, contractor reports,
warehouse and transport reads in perf.summary. No claimed speedup until
live measurements are collected. Pool counters remain periodic snapshots.

Preserve all application roles (including super_admin), account permissions,
credentials, activity journal, offline records and schema. No deployment or
data change in this patch.

Validation: run the targeted performance-stats tests and the workspace
typecheck in the actual integrated local checkout before restarting.
