# Immediate department changes

## Click to visible figures

An immediate switch used to wait for a session lookup followed by a second
round trip to PostgreSQL for the dashboard. The local API can now read the
authorized dashboard and current session in one statement. The previous
browser work to prepare likely destinations still applies.

| Department switch | Separate reads | Combined read |
| --- | ---: | ---: |
| Tərəzi → Daşınma | 713 ms | 394 ms |
| Daşınma → Mərkəzi Anbar | 675 ms | 369 ms |
| Mərkəzi Anbar → Tərəzi | 767 ms | 426 ms |

Each cell is a median of three runs. The test opened the menu as soon as the
first department showed its figures. It clicked the destination without a
hover and timed that click through the frame after its expected value appeared.
Every run required a fresh destination request. Both modes used the same
compiled panel, local proxy, API code, entry preparation and warmed pool.
The comparison alternated the combined read setting and started a new
Chromium context with a signed test session for each navigation.

A local proxy added 154 ms in each direction between the API and disposable
PostgreSQL. The fixture contained 88,000 scale records, 21,057 hauling
operations and 3,000 warehouse items. Expected counts for Tərəzi, Daşınma
and Mərkəzi Anbar were 840, 701 and 3,000. These results describe this
fixture and network simulation. Workstation timings will vary.

## Opening a department with no idle connections

A separate control closed all pooled connections before each navigation.
Both modes kept entry preparation enabled. The timer ran from navigation
to the first expected metric, including session restore. Three-run medians
showed little consistent change. This release targets an immediate switch.

| Direct navigation | Separate reads | Combined read enabled |
| --- | ---: | ---: |
| Tərəzi | 1,469 ms | 1,472 ms |
| Daşınma | 1,508 ms | 1,442 ms |
| Mərkəzi Anbar | 1,435 ms | 1,466 ms |

## Scope and verification

In a separate API comparison the complete JSON responses matched with and
without the combined read. Client acquisitions include authentication.
The original dashboard queries after authentication could run concurrently.

| GET | Separate | Combined |
| --- | ---: | ---: |
| Tərəzi summary | 5 | 1 |
| Operator shift with a date range | 4 | 1 |
| Daşınma default | 5 | 1 |
| Daşınma with a date range | 4 | 1 |
| Mərkəzi Anbar overview, first page | 3 | 1 |

A signed session, expiry, active account, permission and any required device
approval are checked on each request. The operator query takes its user ID
from the session row. The route still validates its input and permissions.
The change stores no session decisions or dashboard data between requests.
It trades simultaneous queries for one connection and some database JSON
encoding. Each combined request runs its own statement. Simultaneous users
of the same dashboard can therefore do more aggregate work than on the
shared path. With a small network delay, the benefit may be smaller.

A pending entry read for the same session and topic keeps the existing path.
Only an exact match can consume it. Implicit shift windows, transport name
filters with role-specific matching, warehouse searches and later pages
continue to use the regular queries. Nəqliyyat uses its existing local store.

The compiled local launch enables the combined read via `SEABREEZE_LOCAL_POOL`.
Set `SEABREEZE_QUERY_SNAPSHOT=0` to disable it or `SEABREEZE_QUERY_SNAPSHOT=1`
to enable it independently. Restart the API after changing the setting.
