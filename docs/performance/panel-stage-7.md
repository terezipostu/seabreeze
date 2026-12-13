# V7.2 local database latency, 13 December 2026

## What changed

- Compiled local launches retain recently used PostgreSQL connections for up to two idle minutes, with TCP keepalive. The pool limit stays unchanged. There is no reservation or periodic query. Setting SEABREEZE_LOCAL_POOL=0 in the local environment file keeps the ordinary driver defaults. A hosted API retains its ordinary defaults unless explicitly opted in.
- The scale dashboard runs its four independent reads together after the existing access check. Summary statistics, rankings and seven-day series use one statement. Exits still use their own dates. Record pages, on-site vehicles and overlapping import totals retain their own queries.
- The scale sidebar gets only authorized totals in one HTTP call. A missing permission yields a null field. Operators see only their own pending corrections. On-site data remains a separate read because it is merged with offline records.
- Corrections load the requested page and counts concurrently. The detail page reads record and actor information together. Decisions invalidate the new counter as well as the existing detailed views.

## Measurements

A disposable PostgreSQL server held 88,000 synthetic scale records, 3,000 linked cargo items and 21,057 hauling operations. A loopback TCP relay added 211 ms in each direction after seeding. The same authenticated role and parallel GET requests were exercised before and after. Scale included the overview, on-site vehicles and four sidebar counters. Hauling included the overview, status and pending review count. Session checks are included. Timing ran through parsing the HTTP response.

| Read | V7.1, ms | V7.2, ms |
| --- | ---: | ---: |
| Scale summary, median of three warm reads | 1328 | 991 |
| Hauling dashboard, median of three warm reads | 876 | 861 |
| Scale summary, one return after 13 seconds idle | 2263 | 940 |
| Hauling dashboard, one return after 13 seconds idle | 1752 | 879 |
| Empty pending correction page, one warm read | 1776 | 916 |

The scale group used 6 HTTP requests and 21 pool checkouts before, then 3 requests and 9 checkouts. After the pause, scale opened 9 new connections before and 0 after. Hauling opened 6 before and 0 after. The summary and list data matched across test databases apart from automatically generated timestamps. The checks do not model real TLS handshakes, production traffic, server-side connection limits, external sync or browser rendering. A remote database may close idle sockets sooner. Long-distance latency on each necessary round trip remains.

The first start of a new release includes a build. For repeat startup timing, stop the running launcher with the stop command, wait for shutdown and reopen the same CMD file. For endpoint timing, inspect the fixed labels printed by the local launcher. An API deployed near PostgreSQL can eliminate much of the latency between those services. Moving it requires a deployment environment and a plan for any workstation-only scale and document access.
