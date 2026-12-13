# V18 · First session and responsive layouts

The baseline is V17 at `b4eb7ad540c6`.
All measurements used disposable Linux test environments and synthetic data.
Neither the workstation nor a live service was measured.

## Local startup

The local API now starts one connection in the existing pool alongside the
startup jobs. It returns the client as soon as it connects. The first signed
`GET /api/auth/me` with `X-SB-Overview: 2` can join the pending connection
for up to 250 ms. If a client is idle or someone is queued, the request
proceeds normally. The normal live user, device and permission checks still
run. The warmup sends no SQL and does not increase the configured pool limit.
Shutdown tracks it and an unsuccessful warmup leaves the usual read path
available. The local default can be disabled with
`SEABREEZE_WARM_CONNECTION=0`.

Two compiled APIs ran in alternating order under Node 24.24.0 with a primed
compilation cache. The proxy between the API and a small PostgreSQL test
database added 154 ms each way, including during connection setup. The
test issued a signed session read after the first successful HTTP health
probe. It verified the user and the three expected dashboard variants in
every response. Each row reports the median of four fresh processes per
version. Session time includes decoding the response. Total time starts
at process spawn and includes the specified delay.

| Delay after health check | V17 session ms | V18 session ms | V17 total ms | V18 total ms |
| --- | ---: | ---: | ---: | ---: |
| 100 ms | 675.5 | 597 | 1,152.5 | 1,049 |
| 420 ms | 691.5 | 366 | 1,516 | 1,386 |
| 850 ms | 379.5 | 381 | 1,629 | 1,614 |

At 420 ms the advance connection was useful while other clients were busy.
At 850 ms both versions typically had an idle client. Startup time varied
between processes. The reduction in session time is not a reduction of
the same size in total launch time. On a slow or failing connection the
bounded wait can cost time. The extra connection may also be unused.

## Mobile and desktop

The four department shells skip building the sidebar on narrow screens
until the drawer opens. Desktop and mobile menus share a single breakpoint
definition. Recent records, requests, cargo, linked records and bot numbers
render only the selected format. The display follows viewport changes
without resetting page filters. A desktop number list looks up supervisors
in an ID map built once per data change.

The counts below are mounted elements beneath the application root in
Chromium with matching mock responses. They measure work avoided in the
document, not elapsed time or memory. Each phone view was 390 px wide and
each desktop view was 1,366 px wide.

| Screen | V17 phone | V18 phone | V17 desktop | V18 desktop |
| --- | ---: | ---: | ---: | ---: |
| Tərəzi home | 637 | 362 | — | — |
| Daşınma home | 205 | 111 | — | — |
| Mərkəzi Anbar home | 126 | 86 | — | — |
| Nəqliyyat home | 230 | 161 | — | — |
| 250 bot numbers | 8,213 | 3,784 | 8,213 | 4,462 |
| 50 requests | 1,896 | 766 | 1,896 | 1,195 |
| 50 cargo requests | 1,913 | 970 | 1,913 | 1,012 |

The list checks counted every row or card after crossing the 767/768 px
boundary in both directions and verified supervisor names. Drawer checks
covered all four departments and the 1,023/1,024 px boundary.

## Scrolling experiment

The released table keeps V17's 12-row groups. An eight-row prototype with
low-priority rendering for offscreen groups was inconsistent. Across two
series totaling ten runs per version at 3× CPU throttling, the prototype
had 210 frame intervals above 25 ms per 1,000 measured intervals, against
199 on V17. It also missed a row at the viewport center on one sampled
frame. That change was excluded.

## Department navigation on a running API

Each compiled client ran against its corresponding API and a warm pool
with a disposable PostgreSQL database. The test included 88,000 scale
records and lines, 21,057 hauling operations and 3,000 warehouse items,
with 154 ms of simulated latency each way to the database. Browser
contexts started with a signed session, a saved department and no other
pages open. The starting department rotated across the four dashboards.

Each run selected the three other departments and then returned. On the
phone layout the drawer was opened before choosing a department. The
clock for switches starts at the actual department click. It stops one
frame after the expected figure appears on the correct route. Opening
time starts at navigation. Each version has eight fresh contexts per
width, 24 switches to other departments and eight returns. The values
are medians in milliseconds. These small samples do not establish a
general speedup or guarantee a response time.

| Width | Version | Open | Switch | Return | Switches over 200 ms |
| --- | --- | ---: | ---: | ---: | ---: |
| 1,366 px | V17 | 459 | 50.5 | 32.5 | 0 |
| 1,366 px | V18 | 454 | 46.5 | 28.5 | 1 |
| 390 px | V17 | 444.5 | 43 | 26 | 0 |
| 390 px | V18 | 448.5 | 39.5 | 29 | 0 |

The slowest V18 switch was a 217 ms desktop selection of Daşınma. The
browser recorded two main-thread tasks of 89 and 118 ms around that
selection. The trace does not identify a single cause. The first page
on an already running API remained close to V17 at both widths.

## Checks and update

The API, panel and local test suites passed (696, 208 and 29 tests).
Both TypeScript checks and builds passed. Browser checks covered a session
change during startup, a stale day, role restrictions, Azerbaijani and
Russian, opening and closing menus, input handling, printing all 500 rows
and the fallback when IntersectionObserver is unavailable.

No migration or additional dependency is needed. At the project root in
the VS Code terminal, use `stop` if the panel is running and wait for it
to exit. Run `node .\.cache\sb-panel.cjs update` once. Subsequent starts
use `node .\.cache\sb-panel.cjs`.
