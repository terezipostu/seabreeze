# V16 · Opening a department and switching immediately

## Changes

- The local compiled client can request the permitted dashboards when restoring
  a signed session on the chooser or a matching department home. The restored
  user's permissions, approved device, bot linkage and scope are checked in the
  database and before decoding each view. The database determines the current
  account and the API chooses the Baku day, role variant and language. The
  Nəqliyyat dashboard continues to use its local empty state.
- The selected home module can load while the account is being checked. This
  loads code only. The regular guards still decide what mounts. Deep links,
  saved filters, login and later account checks keep their usual data paths.
- A new early client sends `X-SB-Overview: 2` with a known `X-SB-Start`.
  Version 1 still receives its single `firstDashboard`. Version 2 strips
  `dashboardChoices` before saving the account, seeds exact in-memory keys
  and leaves active reads alone. A changed account, stale date, different
  language or changed landing discards incompatible data. Live updates can
  drop an unused view immediately.
- Unused choices have a two-second lifetime. The usual scheduler can refresh
  up to two once, starting after 1.2 seconds and only with a live stream,
  verified session, visible tab and no foreground work. This covers changes
  missed before the stream opened. It preserves the figures during the read.
  Without this step a 3.1-second pause in an early prototype lost the speedup.
- The Tərəzi navigation counts, on-site vehicles and Daşınma review count
  use one database statement each including live session validation. The
  ordinary endpoints apply the same response handling and permissions.
  Operator correction counts use the signed session's user ID.
- The two material rankings share one filtered set of lines. The daily
  query uses selected record IDs to reach the existing index. Longer
  intervals allow the planner to choose a join. The seven daily buckets
  group on Baku dates and keep the separate exit-time window.

## Browser comparison

Both compiled clients ran with their matching API against one disposable
PostgreSQL database. A proxy added 154 ms in each direction between the API
and database. The synthetic super admin saw 88,000 scale records and lines,
21,057 hauling operations and 3,000 warehouse items. Each run started in a
new Chromium context with a signed cookie, a selected department and a warm
database pool. The test excludes installation, server startup and login.

Each version ran 32 times, rotating the start among Tərəzi, Daşınma, Mərkəzi
Anbar and Nəqliyyat. Each run made four selections through that cycle with
no hover, ending at the original department. Client order alternated. The
clock stopped at the frame after the expected value was visible on the
correct route (840, 701, 3,000 or 0). A pause before the first selection
does not count toward click latency. Later selections were immediate.

### First selection to figures, median milliseconds

The immediate comparison has four observations per destination per version.
The 700 ms and 3.1 s comparisons each have two. These are small lab samples.

| Destination | Immediate V15 | Immediate V16 | After 700 ms V15 | After 700 ms V16 | After 3.1 s V15 | After 3.1 s V16 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Tərəzi | 391 | 75.5 | 108.5 | 115.5 | 51.5 | 49 |
| Daşınma | 363.5 | 59 | 52 | 71 | 47 | 53 |
| Mərkəzi Anbar | 361.5 | 54 | 45.5 | 36.5 | 36 | 41.5 |
| Nəqliyyat | 44 | 46.5 | 38 | 32 | 34.5 | 125 |
| All | 363 | 55.5 | 53 | 48 | 41.5 | 47 |

### Navigation to figures and fourth selection to figures, median milliseconds

Each department has eight observations per version in each pair of columns.

| Department | Open V15 | Open V16 | Return V15 | Return V16 |
| --- | ---: | ---: | ---: | ---: |
| Tərəzi | 503.5 | 475.5 | 35.5 | 33.5 |
| Daşınma | 470.5 | 480 | 35.5 | 43.5 |
| Mərkəzi Anbar | 450.5 | 480 | 27 | 28 |
| Nəqliyyat | 440.5 | 477.5 | 28.5 | 23 |
| All | 475.5 | 478.5 | 31.5 | 32 |

Of 96 first visits to other departments per version, 28 in V15 and 1
in V16 took over 200 ms. Each version made 32 session requests. The browser
started 78 separate dashboard GETs in V15 and 24 in V16 through the
last measured frames. This count excludes sidebar calls and does not measure
database CPU. The initial response may be larger and may carry unused views.
Loading more permitted data can increase opening time, especially on
Nəqliyyat. The main benefit is faster immediate switching. The one V16
switch over 200 ms was a warehouse-to-transport selection after 3.1 s.
It took 226 ms and coincided with a 194 ms browser main-thread task.
Median opening time across 32 runs per version was 475.5 ms in V15 and
478.5 ms in V16. The experiment shows no overall launch speedup.

## Tərəzi SQL comparison

The same synthetic database was used for alternating `EXPLAIN (ANALYZE,
BUFFERS)` runs of the full scale dashboard expression. Execution times below
exclude planning, transport and browser time. Decoded responses matched for
all four tested intervals. The daily rankings changed from two sequential
scans of 88,000 lines each to one index scan of 840 relevant lines.
The two small vehicle and recent-record lists kept their own lookups.

| Period | Samples per version | V15 median ms | V16 median ms |
| --- | ---: | ---: | ---: |
| 13 Dec 2026 | 10 | 47.33 | 16.15 |
| 7–13 Dec 2026 | 3 | 74.20 | 54.46 |
| 1 Oct–13 Dec 2026 | 3 | 316.43 | 282.91 |
| Empty day | 3 | 10.95 | 7.10 |

## Controls and verification

With six or more busy database clients, the restore skips extra choices.
A waiting pool skips the combined landing. A failed optional statement falls
back to checking the live session by itself. Set `SEABREEZE_SESSION_CHOICES=0`
to keep only the selected landing. Existing `SEABREEZE_SESSION_DASHBOARD`,
`SEABREEZE_ENTRY_READS` and `SEABREEZE_QUERY_SNAPSHOT` controls still apply.
No migration, new dependency or additional database index is required.

The API, panel and local test suites passed (692, 208 and 29 tests).
TypeScript checks passed for the API and the panel. Browser checks covered
language selection, an old date, a session change during startup, stored
account contents, mobile and desktop interaction and restricted choices.

In the VS Code terminal at the project root, stop a running instance with
`stop`. Run `node .\.cache\sb-panel.cjs update` to update and start. On later
starts use `node .\.cache\sb-panel.cjs`. The profile's Performans dialog
shows timings for completed dashboard selections on that workstation.
