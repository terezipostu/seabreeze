# Department performance checks, 13 December 2026

The reference build was independent-system at b313aff. Measurements are from an isolated local environment. The Windows workstation, external unloading service and production database were not used.

## What to expect

The compiled panel serves prebuilt Brotli or gzip assets when accepted. Production hosting must serve those representations with the correct Content-Encoding and Vary headers. The selected language loads on startup. The production service worker can download other files afterwards for offline use.

A visible authenticated tab subscribes to GET /api/live/changes via EventSource. The server sends permission-scoped hints, never record bodies. Use a streaming proxy without response buffering. On loss of the stream the panel falls back to polling. A minute-scale reconciliation remains for background writes and signals missed across API processes. Concurrent reads share only the in-flight summary with matching access scope and inputs. No finished response is retained by this mechanism.

Department selection resumes supported read-only screens and filters in the current tab and sign-in. Switching language or signing out clears this in-memory state. Long shared tables window groups above 128 rows and mount all groups before printing. Unsent offline work is separate from the shortened query cache lifetime.

The ADS v1 contract has no receipt delta parameter. When the upstream supplies a valid collection ETag and the skip-unchanged mode is enabled, a 304 can reuse an accepted snapshot for up to 15 minutes. A database version check detects local edits or a reset. Partial content is rejected. Without a validator a full GET remains necessary. The change prefilter and worker reduce local work, with no guaranteed reduction in upstream transfer time. The V3 Windows launcher enables the following on the installed update unless explicitly configured otherwise. For server deployment set these in the API environment to enable the same mode.

```dotenv
SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS=1
SEABREEZE_HAULING_RECEIPT_JSONB=1
SEABREEZE_HAULING_RECEIPT_PREFILTER=1
```

Setting the three values to 0 on next normal restart restores the original write mode. The worker runs on compiled builds for at least 2,000 mapped receipts, with a cooperative in-process fallback.

## Measurements

| Local test | Reference | Updated |
| --- | ---: | ---: |
| Startup JS and CSS with AZ, uncompressed bytes | 1,024,882 | 900,419 |
| Same assets transferred using best available encoding, bytes | 1,024,882 | 234,399 |
| Median login input mounted, ms | 117.5 | 117.5 |
| Median end of startup overlay, ms | 261.5 | 268 |
| Median click to department heading, ms | 13 | 13 |
| Slowest observed click to heading, ms | 67 | 44 |

Chromium with a local simulated API, fresh browser contexts, eight runs per build in alternating order, five department selections per run. The visible heading is not a measure of the last data row loading. Smaller transfer size did not produce a measurable median speedup on loopback. A separate 960-switch stress loop completed with no browser errors. A 512-row test rendered 64 rows near each end and all 512 before print. A real-time eight-hour run was started separately and was incomplete when these results were recorded.

## API load

In the API package, scripts/panel-load.ts provisions a disposable test database on loopback and runs an isolated local server with 100 synthetic admin sessions. Use an ephemeral PostgreSQL instance only, with DATABASE_URL pointing to 127.0.0.1 and database postgres, unset TEST_DATABASE_URL. It creates a randomly named test database. Dispose of the instance afterwards. Use the workspace TS runner to execute the script. scripts/check-receipt-worker.ts runs after the API build and compares the compiled worker output with the synchronous implementation. All 21,057 synthetic receipts matched.

Each session requested the scale summary, hauling dashboard and warehouse overview in rotation. The transport department uses local state. There were 5,000 synthetic scale records and empty hauling and warehouse tables. These runs measure bursts after warmup. They exclude login, WAN latency, real imports and production synchronization. The comparison is before and after sharing in-flight API reads on this branch.

| Concurrent sessions | Successful reads | Before p95, ms | Final p95, ms |
| ---: | ---: | ---: | ---: |
| 10 | 30 | 82 | 36 |
| 30 | 90 | 220 | 131 |
| 50 | 150 | 311 | 140 |
| 100 | 300 | 632 | 251 |

Two other optimized 100-session runs gave 245 and 255 ms p95. The API suite finished with 598 passed, 61 failed, two skipped. All 61 failures were present at baseline. An intermediate run also saw four transient import test failures which passed on rerun. Review the outstanding suite failures and validate production-sized datasets before declaring deployment readiness.
