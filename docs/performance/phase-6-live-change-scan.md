# Phase 6: live change detection round trip

The existing liveChangedDays SELECTs are combined by UNION ALL in one
database request. Both existing predicates and LIVE_STAMP are preserved.
JSON scalar timestamps/dates are decoded and use the existing Baku UTC+4
day conversion and uniqueDays sort/deduplication in JS. The write phase,
resolver lock, matching rules, transaction boundaries of refreshDays,
permissions, super_admin, audit logs, credentials, and schema are unchanged.
One statement snapshot also avoids different read snapshots between the
new/changed and gone scans. This is not a change to the matching algorithm.

Read-only checks on 2026-12-12 compared both scan forms on 20,851 live
receipts/operations (no changed/gone rows at that snapshot, no differences)
and checked a synthetic new/changed/gone fixture with a midnight crossing.
A new integration test covers a new receipt, moved date, deleted source and
subsequent no-change result using the isolated test DB only. Typecheck and
integration tests must pass before this is used in the local server.
No observed live latency improvement is claimed yet.
