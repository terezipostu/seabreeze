# Panel measurements, 13 December 2026

## Repeating the analysis

From a developer checkout with the workspace installed, run `node scripts/dev/panel-analysis.mjs`. This optional command downloads pinned revisions of the Vercel React and Supabase PostgreSQL reference directories and the Rollup analyzer into the project's ignored cache on its first run. It verifies the analyzer entry file against its SHA-256 digest and builds the panel in memory. It neither starts the API nor needs a database or a user account. The ordinary VS Code start and update commands do not fetch development tools.

The report counts the initial JS files referenced by the HTML, then lists large modules before minification. Files fetched during rendering are measured separately. The browser still needs the login form when logged out. An existing department selection only hints which code to prepare. A live session check and all route guards still apply. Only code is shared between visits.

## Compared with a85e3e1

A disposable PostgreSQL instance contained 88,000 synthetic records, 551 vehicles and drivers, 43 companies and one test account with a linked bot number. We added 154 ms in each direction with an isolated TCP relay, preconnected the database pool and timed three sequential HTTP reads through JSON parsing. The journal was empty. The test checked equal results after excluding generated timestamps.

| API read | Previous median, ms | New median, ms | Pool checkouts before and after, including authorization |
| --- | ---: | ---: | ---: |
| Vehicles, 500 rows | 1667 | 706 | 5 → 2 |
| Vehicle search, one match | 1631 | 879 | 5 → 2 |
| Drivers, 500 rows | 989 | 671 | 3 → 2 |
| Users | 1266 | 636 | 4 → 2 |
| Account links | 940 | 624 | 3 → 2 |
| Activity journal | 946 | 731 | 3 → 3 |

The vehicle and driver pages limit their data before calculating trip counts. The user list reads approved-device presence without duplicating users. The journal validates access before running independent count and page reads. No authorization result or list data was cached across requests.

Seven alternating, fresh Chromium contexts per case used Azerbaijani, local intercepted assets, a simulated 310 ms session response and no service worker. Median time to the login field changed from 484 to 477 ms, which is within ordinary timing noise. Time to the title on a returning scale visit changed from 553 to 491 ms. These DOM markers do not measure when all data has appeared. The initial HTML referenced 196,375 then 154,482 gzip bytes of JS. Including extra JS requested by the login field check, the respective estimates were 223,151 and 203,319 bytes. HTTP headers, CSS, images and fonts are excluded. The complete four-department navigation check ran with mock data in Azerbaijani and Russian.

## Local checks

In the original project terminal use `stop` before switching releases, then `node .cache/sb-panel.cjs update`. The first build takes longer than a subsequent start with `node .cache/sb-panel.cjs`. For a fair comparison use the same account and filters. The compiled proxy logs up to three successful timings per known endpoint. The fixed labels omit query text, identifiers and cookies. Actual time depends on network distance, pool availability and data volume.
