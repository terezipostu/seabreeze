# Panel V4 checks, 13 December 2026

The reference version was independent-system at c3b005e. These checks used local Chromium, synthetic data, a disposable PostgreSQL database and a simulated WhatsApp service. No customer machine or production database was used.

## Opening the panel and switching departments

The browser now restores the device key, cached answers, outstanding operations and remaining receipt numbers together in a single strict IndexedDB transaction. The panel waits for commit before publishing those answers. Logout still clears session data separately from unsent work.

A local mock server supplied the login page and its API. On ten alternating reloads per version, IndexedDB transactions before the first session request fell from four to one on every run. Median time to mount the username field was 189 ms in V3 and 180 ms in V4. The ranges overlap. This is a small local sample and cannot predict the speed of an office workstation.

The four-department browser run completed 960 switches with no recorded browser errors. A separate check restored searches in all four departments and scroll position on the scale records page. The timed eight-hour run is separate and was still in progress when these checks were recorded.

With a disposable database the local compiled launcher took 11,859 ms including a rebuild. A second start reusing the output took 929 ms. Readiness here includes the API health check, the panel HTML and its main script. This is distinct from sign-in time. The Windows upgrade simulation covered five known Git histories, protection of two conflicting local variants, and a separate V3-to-V4 upgrade with local edits. Windows cmd.exe itself was not used.

## Slow live reads

A local EventSource test sent ten request updates 140 ms apart while the request counter endpoint took 590 ms to answer. Counts include the initial page read.

| Request counter | V3 | V4 |
| --- | ---: | ---: |
| Reads started | 11 | 5 |
| Reads cancelled | 9 | 0 |
| Responses completed | 2 | 5 |
| First response after the burst began, relative to first refresh start | 1,860 ms | 594 ms |

A change during an active read schedules one more read for that query after completion. Further changes can schedule a subsequent read. A slow list does not block another. The last response in this sample arrived at 3,925 ms in V4 and 3,467 ms in V3 relative to the start of the page test. The change improves continuity while writes are arriving. It does not guarantee earlier delivery of the final result.

## API and regression checks

Request lists fetch only the media and delivery fields they display, grouping rows once by request ID. Concurrent identical PDFs share a rendering after signature selection. Document values, approvals, signature contents and disclosure options contribute to the key. Static PDF assets load asynchronously. Catalogue import reads use narrower projections. Database lookups apply the same PostgreSQL case conversion on both sides to handle names such as Çınqıl on C-locale installations.

Both TypeScript checks and all 177 panel tests passed. In the API suite 643 of 663 tests passed, 18 failed and two geolocation checks were skipped. All 18 failing test names also failed in the V3 run. The reduction from 61 failures includes updated test setup for explicit bot permissions, document ownership, a configured test URL and current form rules. No production approval grants were added. Repeated WhatsApp replies, central and temporary approval routing, and PDF signature expectations still require review. These failures preclude treating this run as full workflow acceptance.
