# Phase 6.1: receipt prefilter diagnostics

The existing opt-in SEABREEZE_HAULING_SYNC_TIMING=1 logs now separate:
- receipts.prefilter.lock: wall time for the existing LOCK TABLE request (includes network/driver time, not exact server lock wait).
- receipts.prefilter.read: wall time for existing signature SELECT, including DB work and transfer.
- receipts.prefilter.compare: local map construction and fingerprint comparison wall time.

The original inclusive receipts.prefilter and receipts.upsert times remain.
Do not sum overlapping parent and child measurements.
The transaction, lock mode, query, digest, comparison, fallback rules,
write order, markMissing and result counts are unchanged. No new SQL
statements, schema, cache, data writes or permissions. Empty/malformed
source rows still return early and need not emit child stages.
No hashes, identifiers, row content or credentials are logged.

This diagnostic patch does not claim a speed improvement. Compare multiple
runs before changing the prefilter algorithm. Use only an isolated test DB
for destructive integration fixtures. Never change super_admin or any
other existing account permissions as part of this performance investigation.
