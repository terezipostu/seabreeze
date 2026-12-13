# Panel V7 measurements, 13 December 2026

## Where the wait occurs

V6.1 at aefd0e1 is the reference. Earlier loopback measurements showed little change in heading and login field rendering. V7 reduces sequential database waits on an authenticated read. There is no additional cache of user sessions, permissions or operational data. The Transport overview uses local data and has no corresponding dashboard request in this comparison.

The local API test used a separate disposable PostgreSQL database per revision with 88,000 scale records, one line per record, 3,000 linked warehouse items and 21,057 hauling operations. The hauling fixtures included rows with more than one trip, missing point IDs and a missing unit. One synthetic administrator read the same initial pages in series. The dashboards used 13 December 2026 in Baku. Each cell is the median of five completed reads after one warmup, including parsing the HTTP response. Counts include session validation.

| Read | Pool queries before → after | Local ms before → after | With 80 ms per query before → after, ms |
| --- | ---: | ---: | ---: |
| Session restore | 2 → 1 | 5 → 5 | 168 → 86 |
| Scale summary | 16 → 9 | 33 → 34 | 454 → 275 |
| Hauling dashboard | 7 → 5 | 10 → 10 | 253 → 169 |
| Warehouse overview | 5 → 3 | 7 → 4 | 332 → 167 |
| Scale records | 6 → 3 | 20 → 15 | 343 → 177 |
| Hauling receipts | 4 → 3 | 10 → 9 | 170 → 169 |

The delayed run added a timer before each pool query. Concurrent queries could overlap. The simulation excludes WAN throughput, real network variation and competing clients. These are single-user API results. They cannot predict browser frame rate or workstation speed. The six responses matched across revisions except for fixture creation and update times. The receipts count was already concurrent, so its lower query count had little effect on elapsed time.

Scale lists retain the page limit before looking up products, users and pending corrections. Summary aggregation keeps at most four statements in flight at once. Hauling computes distinct vehicles separately at each grouping level, including when an actual unit is null. The warehouse joins visible records after paging and counts a linked weight once even with several product lines.

## Local observation

Stop the previous launcher with the command `stop` and Enter before opening CMD 7. A running server will be reopened without modifying its checkout. The pinned update runs only on the independent-system branch and requires Git. Check for the message “SeaBreeze V7 yeniləməsi aktivdir.” The initial build can take longer after source changes.

The verified CMD 7 launcher enables SEABREEZE_LOCAL_TIMING=1 unless configured otherwise. Set SEABREEZE_LOCAL_TIMING=0 in the local environment file to disable database and route sampling.

- “Panel və API hazırdır” measures the browser helper's wait from startup until the HTML and API health check both succeed. Git checks, upgrades and browser rendering are outside that interval.
- “Baza” is the median of three SELECT 1 calls on one warmed connection from the launcher host. The probe runs once in the background. It excludes connection setup, the application pool queue and real query execution plans.
- The named API lines measure up to three successful responses per known endpoint at the local proxy. The timing log uses fixed labels and omits request parameters, bodies and cookies.

If database round trips dominate, test the API close to PostgreSQL and keep the browser connection to the API over HTTPS. If the simple read is fast but an API sample is slow, inspect that endpoint under normal concurrent traffic. If both are fast, measure browser long tasks and rendering on the affected workstation.

## Startup verification

The local launcher still validates the inputs and outputs of both builds before reuse. On Node versions supporting the compile cache it enables the cache for the compiled API child. An existing NODE_COMPILE_CACHE location or NODE_DISABLE_COMPILE_CACHE opt-out takes precedence.

A Linux test with Node 24, no package manager in PATH and disposable PostgreSQL ran the compiled launcher fourteen times. The first rebuild took 8,545 ms. After dropping one first run per mode, the median over six interleaved restarts per mode was 1,052 ms with the API compile cache disabled and 935.5 ms enabled. The measurement ran from starting the launcher through HTTP health, HTML and the entry script headers. Results varied across runs. It excludes Git and the Windows browser opener.

The API type check, 670 API tests, 183 panel tests and 22 local tests passed. The companion CMD tests ran the embedded Node logic and exercised simulated Git histories. Five supported histories upgraded, two cases with unknown edits stopped without overwriting them, and a V6.1 installation with local edits upgraded separately. Windows cmd.exe and the live installation were not available for this test.

## CMD 7.1 and divergent Windows installations

The copy in the desktop folder may already contain independently applied changes. CMD 7.1 can fast-forward a clean independent-system checkout. If commits diverge or tracked files have edits, the launcher instead uses a detached copy of the pinned release under the project's ignored cache directory. The original branch, local edits, index and original builds remain in place. Only the official code runs in that mode. Local code modifications stay available in the original checkout. No automatic conflict resolution is attempted on divergent histories.

The detached release reads the installation's existing environment file directly. The API keeps the original API working directory, including relative document storage and the geographic database. The release uses its own workspace source and builds, with links to installed third-party dependencies. Both versions point to the same configured database. Close the existing server using the stop command before changing versions. To reopen the updated copy use CMD 7.1. Running the original startup script directly still starts the original checkout.

A fixture reproduced the V7 refusal with six different source files and an uncommitted edit. CMD 7.1's Node helper created and reopened the release copy without modifying those files, local settings or a sample document. Startup and shutdown were verified with an isolated PostgreSQL database and no pnpm in PATH. The Windows shell itself was not run.

The public connectivity endpoint no longer loads a session and the current public notice only reads the notice. Authenticated routes still check each session and device. The Daşınma badge reads only the review count with the same manage permission as the full review list. Those timing samples also appear under the fixed labels in the local console.
