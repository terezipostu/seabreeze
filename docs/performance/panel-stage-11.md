# Session restore, date filters and search

## First figures in a browser

These measurements use disposable synthetic data and a simulated network.
No workstation, live database or third-party service was involved. The
numbers describe a returning signed-in user opening a department directly.
They exclude building the release, starting Node and entering a password.

| Navigation to the first visible metric | Previous | New | Reduction |
| --- | ---: | ---: | ---: |
| Tərəzi | 1,313 ms | 861 ms | 34% |
| Daşınma | 1,251 ms | 878 ms | 30% |
| Mərkəzi Anbar | 1,224 ms | 833 ms | 32% |

Each value is the median of three navigations in new Chromium contexts.
The old panel at 9a6390449e52 ran with server preparation disabled. The new
panel ran with it enabled. Both used the same compiled-panel proxy, API
process, valid test session, warmed pool and disposable PostgreSQL instance.
A loopback proxy added 154 ms each way between the API and the database.
The fixture contained 88,000 scale records, 21,057 hauling operations and
3,000 warehouse items. The timer ended at the frame following the expected
visible count (840, 701 or 3,000). Nəqliyyat uses a separate local store.

In an isolated API comparison, the median time for `/auth/me` followed
immediately by the corresponding dashboard GET fell from 1,059 to 690 ms,
955 to 658 ms and 949 to 632 ms respectively. Pool acquisitions for the
pairs stayed at 6, 6 and 4. A matching ordinary read returned the same data.
The two concurrent chooser reads after `/auth/me` took 696 and 367 ms
respectively. These are separate timings and should not be added together.

## Bounds and freshness

After successful sign-in or initial session verification the API can begin
preparing the expected read. The chooser can start up to two summaries.
The hint contains only a department or chooser name. The server derives
permissions, role, user scope and dates independently. Each eventual GET
still verifies its session, device and permissions. Filtered URLs must
match the prepared query exactly. Successful writes and live change signals
discard outstanding preparation. Ready results expire after 2.5 seconds
from the start of preparation, are consumed once and are bound to a hashed
session and query key. At most 12 entries are kept in memory. Overlapping
ordinary reads retain the existing sharing rules for identical scopes.

Local launches default to preparation when the local pool is enabled.
Set `SEABREEZE_ENTRY_READS=0` to disable it or `1` to opt in elsewhere.
Preparation skips a queued or busy pool. Speculation can still do extra
work if the user never opens the suggested department or filter.

## Date shortcuts and lists

A 120 ms mouse hover or keyboard focus can start a read of the requested
period or adjacent page. Only one of these speculative reads runs at a time.
The read uses the screen's normal query key, including any active filters.
The selection stays unchanged until activation. Receipt and standard shift
lists only prepare while the live connection is up. Hidden tabs, offline
clients, Save-Data and 2G connections skip this optimization.

A separate Chromium test used a 650 ms simulated API response and a
900 ms hover before the click. The following three-run medians measure
the remaining time after the click until the new value appeared. They
exclude the hover and do not predict instant clicks or touch input.

| Change | Previous | New |
| --- | ---: | ---: |
| Tərəzi, yesterday | 697 ms | 23 ms |
| Daşınma leadership, yesterday | 683 ms | 22 ms |
| Mərkəzi Anbar, yesterday | 687 ms | 20 ms |
| Daşınma receipts, yesterday | 685 ms | 26 ms |
| Mərkəzi Anbar, next page | 688 ms | 25 ms |
| Daşınma receipts, next page | 706 ms | 30 ms |

The tests checked a distinct result and a single request for each key.
Pasting a search term or pressing Enter now commits completed input
immediately. A browser check on records and receipts observed 2–6 ms from
the input event to request dispatch. Ordinary typing still waits for a
200 ms pause. This timing excludes network and rendering.

## Local verification

In the project's VS Code terminal enter `stop` to close an active server.
Run `node .\.cache\sb-panel.cjs update` to install and launch the new
release. Subsequent starts use `node .\.cache\sb-panel.cjs`. Compare the
same account and filters in the profile's Performans panel, particularly
Rəqəmlər görünənədək. The first rebuild and a later cached start have
different costs.
