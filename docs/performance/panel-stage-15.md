# V15 · Time to figures across departments

## What changed

After the live stream connects, the panel listens for foreground work to finish.
A 32 ms delay groups completions and lets the visible page start its own reads.
The scale navigation counts, the on-site badge on the scale home page and
the hauling review count can still be loading. Up to two authorized, missing
default dashboards can load together. The previous scheduler checked every
300 ms, waited for all reads, and prepared the dashboards serially.

The scheduler unsubscribes before sending the reads, on unmount or after six
seconds. It checks the current session object, its verification state, visibility,
network, live updates and mutations. Prepared results keep the existing query
keys, session cancellation and live invalidation. A saved list or filter has
its own key. Opening a menu intentionally can start preparation immediately.
A hover still waits 120 ms and closing the menu disarms preparation even
during its exit animation. A sidebar with more than two active fetches or
mutations leaves room for the user's selected route and its code.

A prepared dashboard can go unused. The peak number of concurrent background
reads can increase from one to two. Nəqliyyat still uses its local empty state.
No dashboard response is added to persistent storage.

## Measurements

A local Chromium browser ran the V14 and V15 compiled builds against the same
local proxy, API and disposable PostgreSQL instance. A network proxy added
154 ms in each direction between API and database. The signed synthetic super
admin session saw 88,000 scale records, 21,057 hauling operations and 3,000
warehouse items. Expected dashboard values were 840, 701, 3,000 and zero
active transport orders. Each run used a new browser context and a warm
database pool. The client order alternated.

There were 32 runs per version. Each started in one of the four departments
and rotated through Tərəzi → Daşınma → Mərkəzi Anbar → Nəqliyyat → Tərəzi,
ending back at its starting point. The first menu opened immediately or
700 ms after the first figures appeared. There was no hover or intentional
delay between opening the menu and selecting the next department. All later
switches were immediate. Each switch was timed from selection to the frame
after the expected figure appeared on the correct route. The 700 ms spent
in the source department is excluded from click timing.

### First switch, median milliseconds

Each cell includes four selections of the destination per version and scenario.
The last row pools all 16 observations in each column.

| Destination | Immediate V14 | Immediate V15 | After 700 ms V14 | After 700 ms V15 |
| --- | ---: | ---: | ---: | ---: |
| Tərəzi | 425.5 | 391.5 | 432.5 | 53.5 |
| Daşınma | 418.5 | 362 | 376 | 50 |
| Mərkəzi Anbar | 363.5 | 362 | 365.5 | 35 |
| Nəqliyyat | 47.5 | 49 | 41 | 29 |
| All | 373 | 362 | 371 | 43 |

### Opening and returning, median milliseconds

Each department has eight observations per version. Opening runs from
navigation to figures. Returning is the fourth selection of each run.

| Department | Open V14 | Open V15 | Return V14 | Return V15 |
| --- | ---: | ---: | ---: | ---: |
| Tərəzi | 535.5 | 537.5 | 32.5 | 35 |
| Daşınma | 500.5 | 478.5 | 41 | 36.5 |
| Mərkəzi Anbar | 460.5 | 478 | 23 | 28.5 |
| Nəqliyyat | 437.5 | 425 | 31 | 27.5 |
| All | 489 | 485.5 | 32 | 30 |

Both versions made 32 session requests and 72 separate dashboard requests
through the last measured frame. Across the 96 first visits to other
departments per version, 61 took over 200 ms in V14 and 28 in V15.
The clearest improvement comes when there is time to prepare a destination.
Initial navigation, immediate first selections and returns show smaller or
mixed changes. Latency, permissions, cache state and concurrent work can
change these results. This test excludes login, installation and server startup.

## Checking a workstation

In the project's VS Code terminal, stop an active server with `stop`.
Run `node .\.cache\sb-panel.cjs update` to install and start the release.
For later starts use `node .\.cache\sb-panel.cjs`.

Switch between dashboards and open the profile menu → Performans → Şöbələr
üzrə keçid vaxtı. The rows show the count, latest time and median of up to
20 completed dashboard selections per destination in this tab. Returning to
a list, reloading directly, abandoning a switch or receiving a background
refresh adds no sample. The existing reset clears these values too.
The panel uses the first frame with data. The external benchmark waits one
further frame and verifies the value, so the clocks may differ slightly.
