# Panel V6 measurements, 13 December 2026

V5 at a7adf10 was the reference. All comparisons used local Chromium with fresh browser contexts, synthetic records and simulated sessions. No live account or customer database was used.

## First visit over a delayed connection

The browser now requests the selected dictionary while loading the entry scripts. The existing dynamic import still handles language changes and fallback. On a confirmed department click, if its dashboard code is still loading, the panel starts the permitted initial summary read in the same query client the page uses. Hover, keyboard focus and idle warming still load code only. Returning to a saved screen keeps its own filters. Transport uses local data. Multiple distinct clicks may start multiple authorized reads, but only the last selection navigates.

The experiment delayed each JavaScript response by 95 ms and each dashboard response by 170 ms. It used six fresh starts per department per version, alternating version order and switching between Azerbaijani and Russian across rounds. Browser interception disabled the HTTP cache and the service worker was blocked. The table shows medians measured from navigation to the username field or from clicking the department card to the first populated metric in the DOM. It does not time completion of all visual effects or all requests.

| Local measurement | V5, ms | V6, ms |
| --- | ---: | ---: |
| Username field, 24 starts | 297.5 | 214.5 |
| Scale figures | 305.5 | 188 |
| Hauling figures | 298.5 | 179 |
| Warehouse figures | 296 | 180 |
| Heading across all four departments | 120 | 121 |

Heading times showed no material improvement. No remote dashboard read is needed for Transport. The three server-backed screens each made one dashboard read per selection in this test.

## Returning to a department

A separate loopback check used the compiled HTTP server with eight runs per version and five selections per run. Median time to mount the username field was 141.5 ms in V5 and 140 ms in V6. Median click to heading was 17.5 ms and 17 ms. The improvement under simulated delay should not be extrapolated to a local workstation.

The scale sidebar reused fresh device and bot counters on a quick return. This reduced count requests across the eight runs from 32 to 16. Count freshness expires after two seconds. Invalidation still takes priority. The same default covers cargo counts. Record lists and decisions were unchanged. Only the notification viewport subscribes to toast updates, so senders no longer redraw on dismissal. A closed toast releases its callbacks after one second.

## Verification

The panel type check and 183 tests passed. Tests cover permission checks, offline behavior, the Baku day boundary, query sharing, session cancellation, badge expiry and invalidation, dismissal races, and language selection with storage unavailable. Production and local compiled builds succeeded. A browser loop completed 960 switches without a reported browser error. A separate check restored filters in all four departments and scale record scroll position. Restricted accounts were checked at 360 and 1366 pixels with reduced motion. Locked cards did not navigate or make summary requests.

The local launcher took 9,046 ms with a panel rebuild and 895 ms reusing both builds against disposable PostgreSQL. The upgrade simulation covered five known histories, two protected variants and a V5-to-V6 install with local edits. Windows cmd.exe was not executed. The long real-time V4 test is separate from the V6 switch loop.
