# V21 · Opening a saved department

Baseline V20 is `2b9f2f149e1a`. No API, schema or package changes.

## Findings

On a simulated high-latency database link, V21 downloaded the selected
home module 35.5 ms earlier at the median. The initial session read still
took 365 ms and already overlapped most of that work. Typical opening time
improved by just 6 ms. The median across the first three department changes
stayed at 35 ms.

Reducing simulated database latency had a much larger effect. Before
choosing an API host, compare the database round trip from candidate hosts
using the same database region. The figures here come from a disposable
test system and cannot predict an individual workstation's result.

## Browser results

Each cell is in milliseconds unless marked otherwise. Chromium ran on
Linux with fresh contexts and warm PostgreSQL connections. Both compiled
builds had Brotli and gzip sidecars. The order alternated by round.
The fixture had 88,000 scale records, 21,057 hauling operations and 3,000
warehouse entries. Tests exercised a signed-in account with a saved
department at its exact home URL, one session request per load, no public
network, no service worker and no real business data.

Opening runs from navigation start through the frame after the expected
number is visible. Switching starts at the department tile click, excluding
the time to open the menu. All four destinations were checked. These are
independent medians and cannot be added together.

| Database delay of 154 ms each way, normal CPU | V20 | V21 |
| --- | ---: | ---: |
| Home request start relative to the shell request, median | 20 | 1 |
| Home module response end from navigation, median | 128.5 | 93 |
| First contentful paint, median | 114 | 118 |
| Session request duration, median | 368 | 365 |
| Opening at 1,366 × 800, 12 loads per build, median | 490.5 | 484 |
| Opening at 390 × 800, 12 loads per build, median | 458 | 458.5 |
| All 24 openings per build, median | 477.5 | 471.5 |
| First three switches per run, 72 clicks per build, median | 35 | 35 |
| Return to the starting department, 24 per build, median | 28 | 27.5 |
| All 96 clicks per build, median | 32 | 32 |
| Slowest click | 219 | 186 |

A separate 16 openings per build, split evenly between the same two
viewports, used a 5 ms delay each way. Median opening was 225 ms in V20
and 201 ms in V21. V21's session request took a median 87.5 ms here.
Only the test proxy changed latency. No server was moved.

## Slower CPU

Six desktop contexts per build began in Nəqliyyat and completed three
circuits each with threefold CPU throttling and 154 ms each way.

| Measure | V20 | V21 |
| --- | ---: | ---: |
| Opening, median | 1,005 | 913 |
| Tərəzi, 18 clicks, median | 131 | 120.5 |
| Daşınma, 18 clicks, median | 140 | 138 |
| Mərkəzi Anbar, 18 clicks, median | 120 | 115 |
| Nəqliyyat, 18 clicks, median | 70.5 | 69 |
| All 72 clicks, median | 114.5 | 108 |
| Slowest click | 324 | 310 |
| Clicks over 200 ms, count | 4 | 4 |

The slowest warehouse click rose from 164 to 310 ms. The number of
observed tasks of at least 50 ms rose from 98 to 109. A small sample
cannot establish a consistent improvement in stalls.

## Implementation and checks

- Start the matching home import alongside the shell once the dictionary
  is ready. The renderer still waits for the ordinary startup checks.
  Only code is prepared. Permissions and data reads remain on their usual
  paths. The local early session script has high fetch priority.
- Prepare the scale operator's offline forms in separate idle slots.
  Navigation can load any page immediately. A single four-second deadline
  releases the remaining work if a load hangs. Leaving the scale cancels
  unstarted work. The existing 1.5-second fallback covers browsers
  without idle callbacks.
- In the VS Code release helper, group Git metadata queries. Check the
  branch, history, unfinished operations, worktree, exact detached commit
  and local changes. Hash every input and output as before. Read compiled
  asset sizes in batches of at most 16.

The launch checks below used 15 alternating pairs on a warm Linux fixture
with the same installed V20 worktree and outputs. They measure separate
steps and exclude network fetch, compilation and server startup.

| Launch step | V20 | V21 |
| --- | ---: | ---: |
| Git processes in the release helper, count | 13 | 7 |
| Release preparation, median ms | 118.5 | 105.4 |
| Input and output digests, median ms | 40.6 | 37.5 |
| Static file index preparation, median ms | 7.7 | 3.2 |

The digest comparison read 1,179 files per pass and returned identical
hashes. Tests covered same-length edits, links, an attached release branch,
an interrupted merge and a modified checkout. All 30 local and 224 panel
tests passed, along with the panel type check and compiled build.
Browser checks covered both languages, restricted menus, account changes,
rapid returns, long lists, print, drawer, the public form, deep links and
data saving. Timing runs preceded a TypeScript return-path clarification
that produces the same runtime branch. Browser checks were repeated on
the rebuilt client.

## VS Code

If the server is running, type `stop` in its terminal and wait for
shutdown. At the project root, run `node .\.cache\sb-panel.cjs update`.
This also starts the server. Later starts use `node .\.cache\sb-panel.cjs`.
