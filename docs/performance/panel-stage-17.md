# V17 · API startup, fleet and catalog lists

V17 changes how the local API starts, how five lists are read and how large
tables respond to typing and scrolling. The baseline is V16 at `6e55af09fdcd`.
All timings below come from a Linux test machine with synthetic data.
The measurements cover different parts of a request and must not be added.

## Starting the API

ExcelJS, JSZip, PDFKit and Sharp initialize when a workflow uses them. The
spreadsheet exports share the same streaming writer and settings. Module
initialization is shared within a running process. No user documents or
query results are shared by this change.

Two compiled API builds ran in alternating order under Node 24.24.0 with
a disposable local PostgreSQL database, a signed session and no added
network delay. Each cell is the median of six new processes. In the second
pair the Node compilation cache had been primed in a separate process.
Health time runs from process spawn to the first successful HTTP health
check. Session time runs from the same spawn through the following account
response, including all three permitted dashboard payloads. Memory is
resident process memory just after that response.

| Measure | V16 cache off | V17 cache off | V16 cache warm | V17 cache warm |
| --- | ---: | ---: | ---: | ---: |
| Health check, ms | 821 | 416 | 705.5 | 349 |
| Signed session, ms | 955.5 | 549 | 857 | 512 |
| Memory, MiB | 288 | 143.5 | 286.5 | 130 |

This excludes Git updates, builds, launcher preparation and browser rendering.
A first file operation can take longer. In one cold and one warm launch
per version, the first cargo template took 939 and 858 ms on V16 and 1,379
and 1,602 ms on V17. The small sample includes concurrent startup work.
The generated archives opened and contained the expected worksheet. A
separate draft generated with the compiled PDF renderer had valid PDF
header and end markers. The memory difference above is before file use.

## Reading directories

The five list handlers can read their data in the live session statement.
They keep the same permission checks, filters, sort order, limits, date
decoding and response schemas. They use the same query builders on the
ordinary path. The existing `SEABREEZE_QUERY_SNAPSHOT` switch controls
this optimization and defaults to `SEABREEZE_LOCAL_POOL`. Setting
`SEABREEZE_QUERY_SNAPSHOT=0` restores separate reads.

The API comparison used one signed test account, a warm pool, 88,000
records and matching lines, 551 vehicles, 551 drivers and 1,000 entries per
catalog. A proxy added 154 ms in each direction between API and PostgreSQL.
Each row reports the median of six HTTP requests per version through JSON
decoding. Version order alternated. All 36 response pairs matched in full.
Each measured request acquired a pool client twice on V16 and once on V17.

| Request | Rows | V16 ms | V17 ms |
| --- | ---: | ---: | ---: |
| Vehicles | 500 | 699.5 | 360.5 |
| Drivers | 500 | 669.5 | 356.5 |
| Companies | 1,000 | 776.5 | 453 |
| Projects | 1,000 | 688 | 379.5 |
| Products | 1,000 | 706.5 | 374.5 |
| Vehicle search for `TST-311` | 1 | 650 | 336 |

The gain depends on database distance. An API close to PostgreSQL will
usually save less time per avoided round trip.

## Search and scrolling

Vehicle, driver and catalog fields own their draft. The list receives the
applied value after a 200 ms pause, or immediately on Enter, paste or clear.
Switching vehicle and driver tabs keeps the search. Selecting a catalog
tab clears the field and cancels its pending search.

A compiled Chromium client ran at 1366 × 800 with 3× CPU throttling and
mocked list responses. Four runs per version and list sent 15 input events,
one per animation frame. Each sequence made one filtered read. The table
measures synchronous dispatch time per character across 60 events. Network
time, the search pause and the subsequent paint are excluded.

| List | V16 median ms | V17 median ms | V16 p95 ms | V17 p95 ms |
| --- | ---: | ---: | ---: | ---: |
| 500 vehicles | 11.75 | 1.7 | 26.1 | 5.9 |
| 1,000 companies | 15.6 | 1.75 | 26 | 3.6 |

Tables using the shared windowing component now share one observer per
table. Above 72 rows the component mounts groups of 12, estimates unvisited
rows from a real group and retains measured heights for visited groups.
It uses the observer's bounds to avoid forcing a layout while scrolling.
Ordinary tables and browsers without IntersectionObserver keep native rows.
Focused controls stay mounted off screen until focus moves. Print mode
mounts the complete list and releases it afterwards.

In four throttled runs per build, the test scrolled by 168 px for each of
100 animation frames. The 500-vehicle table measured 19,912.25 px in V17,
matching 500 rows at 39.75 px plus a 37.25 px header. It measured 21,381.75 px
in V16. The middle of the viewport had a row on every sampled continuous
scroll frame. Eight abrupt jumps per run also reached their destinations,
with two extra frames spent waiting across all jumps in V16 and four in V17.

| Median across four scroll runs | V16 | V17 |
| --- | ---: | ---: |
| Peak mounted data rows | 72 | 60 |
| Long main-thread tasks | 14 | 4 |
| p95 frame interval, ms | 75 | 50 |
| Maximum frame interval, ms | 166.5 | 100 |
| Intervals over 25 ms per 100 | 22 | 30 |

Smaller batches reduced long stalls but increased the number of shorter
delays in this test. Smoothness still varies by hardware and row contents.

## Dashboard check with the server already running

The compiled clients and corresponding APIs used a separate disposable
database with 88,000 records and lines, 21,057 hauling operations, 3,000
warehouse items and the same 154 ms delay per direction. Each version
started 16 fresh Chromium contexts with a signed cookie and a warm database
pool. The starting department rotated between Tərəzi, Daşınma, Mərkəzi
Anbar and Nəqliyyat. The test selected each other department in turn and
then returned to the first with no intentional pauses. Timing stopped on
the frame after the expected figure appeared on the correct route.

| Median time, ms | Samples per version | V16 | V17 |
| --- | ---: | ---: | ---: |
| Open in browser | 16 | 496.5 | 510.5 |
| Visit another department | 48 | 55.5 | 52 |
| Return to start | 16 | 34 | 33 |

No switch took over 200 ms in either version. The largest V17 switch was
158 ms. This small sample shows similar switching times and no speedup for
opening a dashboard against a running API.

## Verification and workstation update

API, panel and local tests passed (693, 208 and 29). Both TypeScript checks
and compiled builds passed. The list integration test checks permission
denials, missing sessions, searches, inactive items, dates and counts.
Browser checks include typing, paste, Enter, Escape, clearing, changing
catalogs during a pending search, keeping a focused action while scrolling
and printing all 500 vehicles. The full list also rendered without an
IntersectionObserver at both phone and desktop widths. No dependency,
index or schema change is needed.

In the VS Code terminal at the project root, type `stop` if an instance is
running and wait for shutdown. Use `node .\.cache\sb-panel.cjs update` to
update and start. Later launches use `node .\.cache\sb-panel.cjs`. The
Performans dialog in the profile menu shows local dashboard measurements.
