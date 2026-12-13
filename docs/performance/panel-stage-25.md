# V25 · Report latency and database load

Comparison against V24 at `8a41df8af3c4`. The same API changes apply to the compiled local panel and the [single-VM profile](../../deploy/vm/README.md).

## What changes

- After a successful login, preparing a default Tərəzi or Daşınma dashboard now needs one database checkout each, down from four. The first Mərkəzi anbar overview needs one instead of two. In a direct comparison of the default preparation tasks for a user with access to all departments, the two summaries for the department picker took **2 checkouts instead of 8**. This count covers the preparation tasks only. Their decoded results matched. The existing limits on speculative work are unchanged.
- The snapshot path uses the existing `SEABREEZE_QUERY_SNAPSHOT` setting and local fallback. Explicit transport-type filters, implicit shift windows and later warehouse pages keep their separate reads. The existing fast path that reads the session and its authorized dashboards together is unchanged. Nəqliyyat uses its existing local state and has no new database reads.
- Identical overlapping report reads in one API process share the pending computation. Each HTTP request still passes its own session, permission and input checks. Keys separate roles, reports, resolved days, filters and pagination as applicable. The daily digest and wall display schedule only permitted department blocks. The calendar-day hauling digest has a distinct key. Language is applied per response.
- The pending map drops completed and failed work. Live invalidation clears it. No report result is retained for a later request. Excel exports continue to run separately with their own authorization and audit.
- Company and project totals use exact decimal subtotals. Operator names are joined after grouping. A material report counts each record's whole weight once alongside the item shares, including repeated lines for the same filtered product. Discrepancies discard clean rows before expanding issue types. Display pages read the necessary fields directly and exports still load the details in bounded chunks.
- The hauling overview schedules historical totals alongside the first reads and combines the three top-ten lists into one statement. At most four concurrent reads are requested per wave. No pool increase is needed.

## Six concurrent users

The figures below are medians in milliseconds from starting six concurrent HTTP requests until the last JSON body was read. Each request had a distinct signed session with the same role, date and filters. Counts show database pool checkouts for all six requests, including the six session checks. The simulation added either 8 or 154 ms each way on the PostgreSQL connection. HTTP was local.

| Report | 16 ms round trip, V24 → V25 | 308 ms round trip, V24 → V25 | Checkouts, V24 → V25 |
| --- | ---: | ---: | ---: |
| Tərəzi · company | 205.5 → 96.5 | 1105.5 → 698 | 18 → 7 |
| Tərəzi · project | 183.5 → 90 | 1063 → 726 | 18 → 7 |
| Tərəzi · material | 661 → 362 | 1673 → 990 | 18 → 7 |
| Tərəzi · operator | 183 → 92 | 1446 → 695 | 24 → 7 |
| Tərəzi · discrepancies | 565 → 132 | 2072 → 1075 | 24 → 8 |
| Daşınma · point detail | 134 → 110 | 1327 → 1203 | 24 → 9 |
| Daşınma · overview | 321 → 161 | 2964 → 1091 | 72 → 14 |
| Daily digest | 134 → 68 | 1831 → 655 | 42 → 12 |
| TV display | 129 → 60 | 1611 → 658 | 42 → 12 |

The highest sampled queue for the daily digest and wall display fell from 26 waiting for a connection to 1 across the two profiles. Different scopes, staggered requests and separate API processes can still execute separate queries.

## One user

| Report | 16 ms round trip, V24 → V25 | 308 ms round trip, V24 → V25 |
| --- | ---: | ---: |
| Tərəzi · company | 82.5 → 86.5 | 687.5 → 666 |
| Tərəzi · project | 78.5 → 77.5 | 676 → 655.5 |
| Tərəzi · material | 558 → 391 | 1540 → 989 |
| Tərəzi · operator | 100 → 79 | 1004 → 695 |
| Tərəzi · discrepancies | 415 → 178 | 1774 → 1033 |
| Daşınma · point detail | 105 → 99 | 1090 → 1010 |
| Daşınma · overview | 150 → 155 | 1356 → 1230 |
| Daily digest | 75 → 74 | 648 → 648 |
| TV display | 57 → 55 | 755 → 641 |

The short-delay single-user company and hauling overview medians increased by 4 and 5 ms. Small differences should be treated as inconclusive. The largest reliable change in this exercise is the reduction in duplicate work.

## Test conditions

- Disposable local PostgreSQL with 88,000 weighbridge records, 88,000 lines, 21,057 hauling operations and 3,000 warehouse entries. Warm pool of ten connections. Report period from 2026-10-01 through 2026-12-13, digest date 2026-12-13. The wall display uses the current Baku day.
- The two versions alternated order. Three repetitions per version and scenario, four in the final company and project comparison. The compared response data matched across versions after excluding clock fields. This small sample measures a simulated network. Real Supabase capacity, a VM, DNS, TLS, actual user traffic and browser rendering require separate measurements.
- TypeScript and all 704 API tests passed. Coverage includes overlapping pages and scope isolation, fresh reads after completion, mixed invoices, export parity, empty groups, device-bound operators and one checkout per prepared dashboard.
- The compiled production API was exercised on loopback with the VM environment template and a disposable database. Health, anonymous session rejection, initial and returning device login, a forbidden operator report, the allowed example origin, the dashboard and report endpoints and graceful shutdown passed.

## Browser check and rollout

On a separate run, Chromium restored a signed session with each of the four departments as the initial view, using desktop and mobile viewports. Each version had 16 opens and 64 department switches including returns, on the 308 ms database profile. All expected figures appeared with one session request and no observed page or API errors. Median time to the first visible figures was 477.5 → 484.5 ms. Median time from choosing another department to its figures was 32 → 33 ms including returns. These measurements do not establish a faster browser opening or transition. This run bypassed password entry and used warmed database connections.

No schema migration, index rebuild, new environment variable or domain change is required. With the existing VS Code launcher, stop the running instance with `stop`, then run `node .\.cache\sb-panel.cjs update` from the project root. The normal subsequent start is `node .\.cache\sb-panel.cjs`.

The VS Code launcher was exercised in a separate working copy with six locally edited files. Both update and restart reached a healthy API and a compiled panel, then stopped cleanly. The local edits, environment file and sample local data retained their original checksums.
