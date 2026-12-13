# Panel, receipt processing and placement checks

## VS Code

In the terminal that started the panel, enter `stop` and wait for shutdown. Run
`node .\.cache\sb-panel.cjs update` from the project root for this release.
Use `node .\.cache\sb-panel.cjs` to reopen the same build. The first launch builds
the new copy. There is no need to merge the copy over locally edited files.

## Measurement

Open the profile menu in a department and select **Performans** or **Производительность**.
The last department switch measures the time from selection to React's layout
commit, including time waiting for the target module. It excludes subsequent
asynchronous data loading. The dialog shows the latest five completed HTTP
timings, median and nearest-rank p95 of the last 60 same-origin API fetch/XHR
entries, a count of browser long tasks since sign-in or reset, and the current
number of fetching TanStack queries. Resource timings can include failed and
cached responses. Health probes and the event stream are excluded. An unavailable
measurement shows a dash. The observer retains fixed labels and timings in RAM,
and clears them when leaving the signed-in tree. The dialog updates once per
second while visible. It does not poll the API.

The four dashboards and shared tables use the same signed-in shell conventions.
For the scale, hauling and warehouse summaries, read-only hauling lists and
on-site list, the 15-second freshness window applies only to data received
during the current live connection. Change events still invalidate the query.
Without a stream, summaries revert to two seconds and these lists to zero.
Nəqliyyat has no external accounting API. Its monthly report groups entries
in a single pass and allocates each rental once.

Tables with more than 72 rows render groups of 24 near the viewport. Some
tables also defer row formatting. A focused group stays mounted. Printing
mounts all rows supplied by the page, without fetching extra pages.

## Hauling

The compiled VS Code release sets `SEABREEZE_HAULING_SNAPSHOT=1` unless
overridden. The existing skip-unchanged, JSONB and prefilter switches must
also be enabled. Set the snapshot flag to `0` in the local environment and
restart to return to the previous path. No schema change is required.

The API keeps one committed proof per process for at most 15 minutes. It
contains digests, counts and optional ETag, with up to 65,536 row signatures.
Rows, credentials and raw IDs are never kept in this proof. The source scope
and the database mirror version must match. The database still checks the
ID and xmin of every mirrored row under a writer lock. A successful HTTP 304
can avoid the receipt download. With no ETag, a full response is still needed
and byte equality can skip parsing, mapping and prefiltering. Larger changed
responses (512 KiB or more) use a worker on compiled builds with an in-process
fallback. A verified same ID list, prefix or suffix allows sending back only
changed rows. A changed mirror forces a complete comparison. Partial or
rejected results cannot seed reuse. Missing rows are never inferred from a
sparse result. Live operation reconciliation still runs on each sync.

## Isolated checks, 13 December 2026

Local PostgreSQL and 21,057 synthetic valid rows based on the repository's
source fixture were used. Each row received a unique ID and receipt number.
The benchmark alternated the snapshot switch on the same database. The
receipt transport returned a pre-encoded JSON array with no ETag or upstream
network delay. The existing fingerprint worker and new decoding worker were
both compiled. Timings cover `resource.receipts` only, in milliseconds.

| Input after initial import | Prior path | Snapshot enabled |
| --- | --- | --- |
| Unchanged with reusable proof on the new path | 773, 590 | 29, 31, 26 |
| One existing note changed | 622, 573 | 381, 692, 407 |
| Building a new proof against existing data | n/a | 997, 900 |

These are small samples. Building a proof costs extra work and changed reads
can be slower. They do not measure external download time, full sync time,
page load time or the user's workstation. Integration tests also exercise
appends, deletions, reappearances, rejected rows and direct database edits.

In Chromium with intercepted API fixtures, a 500-row vehicle list mounted
48 rows at the top, reached row 500 and mounted all 500 during print. With a
simulated healthy stream, two scale visits within 15 seconds made one summary
request and the next scale event caused a second. Both languages and all
four department menus were checked. Initial HTML JS references measured
155,328 gzip bytes versus 154,482 previously. The dialog loads on demand.

## Future API host

A host has not been assigned. The local launcher prints the database region
only for a recognised Supabase session pooler hostname. Verify the region
against the intended database before selecting a host. Compare a candidate
in that region with any alternative using the same test database, TLS settings
and pool type. In an installed checkout with the test DATABASE_URL supplied
through the host environment, run `node local/check-region.mjs`. The tool opens
one connection, warms it up and reports the median of three SELECT 1 queries.
It never runs the server, migrations, scheduler or bot. It does not include
DNS, TLS setup, application SQL or browser-to-API latency in the median.

Compare the complete login and department journeys from the actual client
network as well. Keep the browser and API on the same HTTPS origin, ensure
the live event stream is unbuffered and plan persistent storage and webhook
routing before moving traffic. A database region match alone does not prove
that end-to-end latency will improve.
