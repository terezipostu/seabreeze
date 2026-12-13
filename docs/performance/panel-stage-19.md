# V19 · Daşınma and department changes

The baseline is V18 at `43be16a44cba`. All timings below are from
isolated Linux tests with synthetic data. No live source or workstation
was used.

## Opening Daşınma

The configured status read now projects two flags during the existing
session and permission check when query snapshots are enabled. It still
returns only the public state. Missing configuration skips the projection.
An absent integration row follows the normal initialization path after
authorization. The existing `SEABREEZE_QUERY_SNAPSHOT=0` switch keeps
the separate read.

An atomic insert with a conditional conflict update now initializes or
claims the run slot in one statement. The server still checks the opening
interval, scheduler interval and stale-run guard. No schema change is needed.

With an already running synthetic sync, six alternating samples per
version and a warm pool, the local PostgreSQL proxy added 154 ms per
direction. The table includes the live session check and JSON response.
These two requests can overlap and their times cannot be added to
predict navigation latency.

| Request | V18 database trips | V19 database trips | V18 median | V19 median |
| --- | ---: | ---: | ---: | ---: |
| GET /api/hauling/status | 2 | 1 | 638 ms | 316 ms |
| POST /api/hauling/refresh, declined | 3 | 2 | 940 ms | 635 ms |

The panel shares an in-flight opening request within a session object.
Only a confirmed start retains the result for the remainder of 60 seconds
from dispatch. A refusal or connection failure allows a new request on
the next opening. The fallback reads retain the original 8 and 30 second
deadlines while live updates are unavailable. A different session object
starts independently. The background trigger stays in the mutation cache
for connectivity reporting. It no longer holds up idle preparation of
other dashboards. Foreground work still takes priority.

The status banner subscribes directly on the dashboard, receipts, shifts
and report screens. The review count subscribes only while its permitted
menu item is mounted. Neither response needs to redraw the full screen.

## Rendering the lower table

On a regular dashboard with enough point rows to push the recent receipts
below the viewport, reserve space and allow the browser to paint the
visible cards first. The 20 receipts are already in the dashboard response.
The table mounts near the viewport, before printing, or during idle time
with a 500 ms idle callback timeout. Short grids, restored scroll positions
already below the top and browsers missing either browser API render it
immediately. The estimate depends on the current card and sidebar sizes.

## Browser comparison

Each compiled panel ran with its corresponding API, a warm PostgreSQL
pool and the latency above. The fixtures contained 88,000 scale records,
one line per record, 21,057 hauling operations and 3,000 warehouse items.
Each version ran in 24 fresh signed-in Chromium contexts, split equally
between 1,366 and 390 px widths at 800 px height. Tests alternated the
versions and rotated the starting department. Each context opened the
saved dashboard, visited the other three and returned to the first.
The clock starts at navigation or a department tile click, excluding
time in the picker. It stops one frame after the expected figure appears
on the correct page. These are medians in milliseconds.

| Width | Version | Open | Switch | Switch to Daşınma | Return |
| --- | --- | ---: | ---: | ---: | ---: |
| 1,366 px | V18 | 555 | 67 | 83 | 33 |
| 1,366 px | V19 | 530.5 | 60 | 55 | 39.5 |
| 390 px | V18 | 481.5 | 52.5 | 59 | 28 |
| 390 px | V19 | 461 | 48 | 53 | 27 |

| Destination | V18 median | V19 median | V18 maximum | V19 maximum |
| --- | ---: | ---: | ---: | ---: |
| Tərəzi | 63.5 | 72.5 | 412 | 253 |
| Daşınma | 80.5 | 53 | 226 | 113 |
| Mərkəzi Anbar | 57 | 53 | 124 | 99 |
| Nəqliyyat | 46 | 45 | 82 | 76 |

Across both widths, the 72 switches per version had medians of 59 and
56 ms. The 24 returns measured 28 and 27 ms. The 24 initial opens
measured 509.5 and 477 ms. The clearest change was on the 18 switches
to Daşınma. Its initial open alone moved from 502 to 511.5 ms.
Tərəzi had a slower median switch and the sole V19 switch over 200 ms.
The small samples vary with CPU scheduling and cache state.

### Slower CPU

A second run used Chromium's 3× CPU slowdown at 1,366 px. Four contexts
per version started at Tərəzi and made three complete circuits each.
Across 48 clicks including returns, the median went from 124.5 to 117 ms.
On the 12 Daşınma clicks it went from 144 to 123 ms. Ten of the 12 V19
samples showed 441 elements under the root at the measurement point,
with the lower table still pending. V18 showed 775 including the table.

Both versions had six clicks over 200 ms. The worst V19 click took
534 ms returning to Tərəzi, including a 471 ms main-thread task spanning
the click. The worst V18 click took 262 ms. The test does not establish
a cause for these outliers. They remain a priority for profiling.

## Verification and workstation update

The API, panel and local suites passed (698, 213 and 29 tests).
Both TypeScript checks and builds passed. Browser checks covered both
languages, account changes, role restrictions and the mobile drawer.
With a simulated successful sync, four quick visits issued four opening
requests in V18 and one in V19 at each width. With refusals both issued
four. Separate checks at both widths confirmed all 20 receipts on scroll,
before print, with idle work, on short grids and with either browser API
missing. The 500-row list also printed all rows.

From the project root in VS Code, run `stop` if the panel is running.
Wait for shutdown, then use `node .\.cache\sb-panel.cjs update`. This
fetches the release and starts it. Subsequent starts use
`node .\.cache\sb-panel.cjs`. No dependency or database upgrade is needed.
