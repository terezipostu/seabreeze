# V20 · Tərəzi switching and offline reads

Baseline V19 is `4191af9c822c`. The API and schema are unchanged.

## Changes

- The scale sidebar and offline strip share one view of the local queue.
  Counter calculations use operation states and record identifiers. They
  no longer subscribe to four catalogs twice. Detail screens still resolve
  names against their usual catalogs.
- Sidebar counts update their badges independently. A closed mobile drawer
  skips navigation requests. The on-site list remains available for offline
  work even while the drawer is closed.
- Restoring offline queries now preserves the existing query defaults when
  setting their retention time. Previously that step replaced the on-site
  freshness function. Stored data is still invalidated at startup. The
  15-second reuse rule applies only to responses received during a current
  live connection. Invalidation and disconnect still trigger a fresh read.
- Within a signed-in scale account, passive query observers let the notice,
  metadata, account-specific menu counts and eligible on-site reads finish
  across a switch. They do not issue requests or poll. Explicit cancellation
  and release on sign-out still work. The regular list and dashboard
  requests retain their own lifetimes.
- On shorter management screens, the recent records, breakdown and leaders
  can render after the period, figures, trend and on-site cards. The lower
  grid uses the same helper as the recent receipts in Daşınma. It reserves
  approximate space and mounts near the viewport, on Tab, find, print or
  an idle callback with a 500 ms timeout. Tall screens, missing browser
  features and the operator shift view use immediate rendering. The
  threshold depends on the dashboard layout. All figures and lower rows
  still come from the same response.
- When opening the department menu, the panel starts loading eligible
  home modules before speculative data reads. The earlier trial kept
  shared requests alive, but could leave too few browser connections
  for the next module. In that trial six of the 18 first switches to
  Mərkəzi Anbar took over 200 ms. Pointer hover retains the existing
  120 ms delay. Hidden tabs, offline mode and data saver skip preparation.

## Measurement method

These are synthetic Chromium tests on Linux with a disposable PostgreSQL
database. They do not measure the user's computer. Each compiled build
used a warm database pool and a proxy adding 154 ms in each direction.
The database included 88,000 scale records and lines, 21,057 hauling
operations and 3,000 warehouse items. Fresh browser contexts used a
signed-in super admin and a saved department. Versions alternated.

The clock starts at navigation for the first page and at the department
tile click for switches. It stops one animation frame after the expected
number appears on the requested route. These times exclude time choosing
a department and do not measure completion of sections below the viewport.

## Normal CPU

The initial department rotated across all four choices. Per version,
24 contexts visited each of the three other departments and returned to
the first. These are median milliseconds at 800 px height.

| Width | Version | Open | Switch | Switch to Tərəzi | Return |
| --- | --- | ---: | ---: | ---: | ---: |
| 1,366 | V19 | 459.5 | 45 | 66 | 29 |
| 1,366 | V20 | 508.5 | 37.5 | 44 | 26.5 |
| 390 | V19 | 469 | 39 | 44 | 27 |
| 390 | V20 | 451.5 | 31.5 | 31 | 28.5 |
| Both | V19 | 464 | 44 | 51 | 28 |
| Both | V20 | 458 | 35 | 38 | 27.5 |

| Destination, 18 visits each | V19 median | V20 median | V19 maximum | V20 maximum |
| --- | ---: | ---: | ---: | ---: |
| Tərəzi | 51 | 38 | 151 | 64 |
| Daşınma | 36.5 | 36.5 | 62 | 82 |
| Mərkəzi Anbar | 43.5 | 35.5 | 65 | 56 |
| Nəqliyyat | 42 | 30 | 65 | 50 |

## Threefold CPU slowdown

Six 1,366 × 800 contexts per version started in Nəqliyyat and each made
three circuits through all four departments. The table shows milliseconds.

| Measure | V19 | V20 |
| --- | ---: | ---: |
| First Tərəzi visit, median of 6 | 242.5 | 146.5 |
| Later Tərəzi visits, median of 12 | 152 | 106 |
| All 18 Tərəzi visits, median | 171 | 114.5 |
| Slowest Tərəzi visit | 292 | 303 |
| All 72 clicks, median | 118.5 | 101 |
| Slowest click across departments | 292 | 303 |

| Request in the CPU test | V19 attempts | V20 attempts | V19 aborted | V20 aborted |
| --- | ---: | ---: | ---: | ---: |
| /api/records/on-site | 18 | 6 | 15 | 0 |
| /api/dashboard/navigation | 16 | 6 | 13 | 0 |
| /api/meta | 14 | 6 | 12 | 0 |
| /api/notices/current | 6 | 6 | 0 | 0 |

Requests were counted in the browser up to the final measured frame.
The number of attempts includes in-flight requests. An aborted browser
request can still take server time.

## What the measurements show

None of the 72 normal-speed switches per version exceeded 200 ms.
Median first opening across all contexts moved from 464 to 458 ms.
The desktop opening median increased from 459.5 to 508.5 ms while the
phone median fell from 469 to 451.5 ms. The observed desktop session
request itself took a median 358 ms in V19 and 383 ms in V20. The
server code was identical. These small samples vary and do not establish
a universal improvement.

Under CPU slowdown the number of clicks over 200 ms fell from eight to
three across all departments and from seven to one on Tərəzi. The slowest
Tərəzi click increased from 292 to 303 ms. Its initial screen contained
430–431 elements in 17 of the 18 V20 samples compared with 611–612 in
V19. The other V20 sample already included the lower grid. The Daşınma
median increased from 118.5 to 124 ms under CPU slowdown.

## Checks and update

All 698 API tests, 220 panel tests and 29 local tests passed.
The panel type check and production build passed. Browser checks covered
both languages, role restrictions, account changes, the operator shift,
mobile drawer, rapid returns, live notifications before and after the
on-site response, loss of the stream, keyboard access and printing.
The fallback also ran without idle callbacks or IntersectionObserver.

No database or dependency update is required. At the project root in
the VS Code terminal, use `stop` if the panel is running and wait for
shutdown. Run `node .\.cache\sb-panel.cjs update` to fetch and start the
new release. Subsequent starts use `node .\.cache\sb-panel.cjs`.
