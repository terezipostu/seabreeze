# Department switches and startup

## What changed

The compiled local panel can request the current session while React, the
selected dictionary and IndexedDB are loading. The independent startup module
is 5.5 kB uncompressed. It uses the existing same-origin HTTP client.
The first session observer can claim the request once. A change of account in
another tab, a hidden page, navigation or a delay of 1.5 seconds before claim
discards the early request. The normal session query is the fallback.
This adds no persistent storage. Subsequent session checks are unchanged.

Once a department is open, an online tab with a live update stream can read
up to two additional permitted dashboards, one at a time. This costs an
extra read if a prepared page is never opened. A busy screen defers work.
The task has a bounded number of attempts. It does not refresh existing data,
speculate about saved filters or post a hauling refresh. It skips hidden tabs,
Save-Data, 2G, missing permissions and unverified restored sessions.
A live change discards unused results for that topic, including pending work.
Already mounted screens keep their normal live refresh. Transport continues to
use its own local data.

## Controlled measurements

The comparison used the built local panels at 14919d578ec5 and this revision,
an isolated API, the local panel proxy and disposable PostgreSQL. Each browser
navigation used a new Chromium context, a valid synthetic session and a stored
department. The pool was warm. Database traffic had 154 ms of simulated delay
each way. Synthetic data included 88,000 records, 21,057 hauling operations
and 3,000 warehouse items. No office data, workstation or hosted API was used.

The initial page was opened directly. Measurements ended on the animation
frame after the expected metric was visible (840, 701 or 3,000). Medians
cover six navigations per version per department, combining both switching
scenarios. The single current-session GET started at a median of 98.5 ms
previously and 42.5 ms now over the 18 navigations per version.

| Navigation to first visible figures | V11 | V12 |
| --- | ---: | ---: |
| Tərəzi | 882 ms | 794 ms |
| Daşınma | 911.5 ms | 782.5 ms |
| Mərkəzi Anbar | 893 ms | 759 ms |

The next measurement starts with the actual selection click. The menu was
opened and the destination selected without hovering. In the prepared scenario
the source department had remained open 2.4 seconds after showing its own
figures. In the immediate scenario the menu was opened as soon as they
appeared. Each cell is a median of three runs.

| Switch | Prepared V11 | Prepared V12 | Immediate V11 | Immediate V12 |
| --- | ---: | ---: | ---: | ---: |
| Tərəzi → Daşınma | 711 ms | 54 ms | 713 ms | 692 ms |
| Daşınma → Mərkəzi Anbar | 690 ms | 39 ms | 676 ms | 670 ms |
| Mərkəzi Anbar → Tərəzi | 799 ms | 64 ms | 760 ms | 743 ms |

The large change depends on time available for the reads. The small differences
in the immediate cases are within ordinary run-to-run variation. A first click
before preparation still depends on network latency. These tests exclude the
compiler, server startup and password entry.

## Checking a local release

In VS Code, stop the previous local server with `stop` and run
`node .\.cache\sb-panel.cjs update` from the project terminal. Later starts
use `node .\.cache\sb-panel.cjs`. Compare the same destinations in the same
account under Performans → Rəqəmlər görünənədək. Check both an immediate
switch and a switch after working in the first department.
