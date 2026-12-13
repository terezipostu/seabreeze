# Sign-in and first dashboard figures

The reference revision was 38883038865f. These are small isolated trials with
synthetic data. Neither the Windows workstation nor production services were
used. The API and browser tests below are separate experiments.

## Sign-in

After password and device checks, one statement rechecks the account, records
the last login, opens the session, writes the ordinary account's journal entry
and reads the journal visibility flag. The super admin exemption remains in
place. A failure to commit the journal now rolls back that login too. A known
approved browser can update its last-seen information with a single guarded
statement. First binding, pending and blocked requests still use the existing
decision path. The session is looked up again on protected requests.

Local PostgreSQL, a warmed connection pool and 154 ms of simulated latency in
each direction were used with the API's real login endpoint. Three successful
sign-ins per case used valid synthetic accounts and a bcrypt cost of 10.
Returning approved devices had already completed first binding. No session
cookie accompanied the login request.

| Sign-in | Previous median | New median |
| --- | ---: | ---: |
| Admin, ordinary | 1,416 ms | 763 ms |
| Admin, previously approved browser | 2,940 ms | 1,026 ms |

## Dashboard

While the department chooser is visible, at most two read-only summary queries
start concurrently for allowed first visits. They reuse the same TanStack query
keys as the screens. This can read summaries the user does not ultimately open.
Closing the chooser stops queued work. An already-started read may be needed by
the selected page. Session clearing cancels it. No refresh mutation is sent by
the chooser. Existing filtered views and the transport store stay in control of
their own data. The sidebar waits 120 ms before preparing summaries. Hidden
tabs, offline mode, data saver and 2G connections do not start speculative reads.

Chromium used three fresh contexts per case, local compiled assets, a simulated
live stream, Azerbaijani and a fixed 650 ms delay for each summary. The numbers
measure click to the first frame with a populated metric. Time spent choosing
a department is excluded from both columns. Delays below are milliseconds.

| Department | Time in chooser | Previous median | New median |
| --- | ---: | ---: | ---: |
| Daşınma | 950 | 729 | 50 |
| Tərəzi | 950 | 734 | 109 |
| Mərkəzi Anbar | 1,650 | 696 | 39 |
| Tərəzi, immediate click | 0 | 708 | 664 |

A faster click leaves less time for overlap. This does not shorten the network
round trip. Cold visits and reloading a signed-in page can still incur the full
request latency. The actual placement of the API and database remains important.

Under the profile menu, **Performans** now distinguishes the department layout
commit from the first animation frame with real summary data. Cached numbers
count as displayed. A restored list or an abandoned dashboard does not report
a new dashboard measurement. The observer does not collect the figures themselves.

## Other changes and checks

Hauling filters use catalog ID subqueries instead of waiting for separate
lookups. Shift lists read live and historical keys together, then load page
details in parallel. The report and device integration suites, API and panel
type checks, local launcher tests, both interface languages and all four
department screens were checked. No schema migration or new dependency is
required. Use the existing VS Code terminal updater.
