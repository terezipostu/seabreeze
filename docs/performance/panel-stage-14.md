# Restore a session with its first dashboard

## When the optimization applies

On a direct return to a selected department, the early local client can
request today's default dashboard with the signed session. An authenticated
`GET /api/auth/me` with both `X-SB-Overview: 1` and the existing `X-SB-Start`
department hint may include a transient `firstDashboard` object. It contains
`kind`, `day` in Baku, `language` and the same `data` as the matching dashboard.
The response is private and carries `no-store`. The opt-in is restricted to
the early client. Sign-in, the department chooser, Nəqliyyat, deep links,
older clients and ordinary session rechecks retain their existing paths.

One statement checks the session, active account, device, role permissions
and bot linkage. Mutually exclusive branches choose either the full scale
dashboard or the operator's own shift, and the appropriate Daşınma view.
The server determines the date, scope and role from its clock and the live
account. A failed optional query retries the regular session lookup.
A busy pool skips the combined restore. Set `SEABREEZE_SESSION_DASHBOARD=0`
to disable it independently. It also respects `SEABREEZE_ENTRY_READS=0`
and `SEABREEZE_QUERY_SNAPSHOT=0`.

The client removes the extra data before storing the session in IndexedDB.
It fills only the matching in-memory query for the current language, date
and permissions. It does not overwrite an existing result or a pending read.
When a saved session has mounted the screen already, only its matching
default query can pause for up to 1.5 seconds. Another filter can fetch
immediately. Cross-tab account changes during the initial request discard
the previous answer. Existing live invalidation and refresh intervals apply.
The profile sidebar uses the two bundled role dictionaries, freeing an HTTP
connection on screens that only needed metadata for the role label.

## Controlled measurements

The V13 and V14 compiled clients ran against the same local API, proxy and
disposable PostgreSQL. The V13 client omits the new header. A proxy simulated
154 ms of latency each way between API and database. Each direct navigation
used a new Chromium context, a signed synthetic Super Admin session, an
already selected department and an empty browser database. The fixture
contained 88,000 scale records, 21,057 hauling operations and 3,000 cargo
items. Timing ended on the frame after the expected visible count appeared
(840, 701 or 3,000). The order of the clients alternated between runs.

The first comparison used a warm connection pool with five navigations per
client per department. This run preceded the final saved-session change.
Each cell is the median elapsed time from navigation to visible figures.

| Department | V13 | V14 |
| --- | ---: | ---: |
| Tərəzi | 829 ms | 510 ms |
| Daşınma | 792 ms | 479 ms |
| Mərkəzi Anbar | 771 ms | 443 ms |

The immediate switch test clicked the next department without hovering
as soon as the first screen had figures. Medians from five trials were
382 to 399 ms for Tərəzi → Daşınma, 360 to 369 ms for Daşınma → Mərkəzi
Anbar and 439 to 414 ms for Mərkəzi Anbar → Tərəzi. These small changes
show no consistent switch improvement.

For the final test every database connection was closed before the first
navigation. The same tab then reloaded with a saved session and warm pool.
The test checked IndexedDB for a session without the transient dashboard.
Each cell is a median of three runs from navigation to visible figures.

| Department | Cold V13 | Cold V14 | Reload V13 | Reload V14 |
| --- | ---: | ---: | ---: | ---: |
| Tərəzi | 1,448 ms | 901 ms | 788 ms | 480 ms |
| Daşınma | 1,436 ms | 813 ms | 482 ms | 425 ms |
| Mərkəzi Anbar | 1,431 ms | 762 ms | 482 ms | 400 ms |

All nine V14 reloads had a single session request and zero separate GETs
for the first visible dashboard. Other screen requests still run normally.
Integration tests compare the localized JSON with independent reads, check
operator scope, bot links and device revocation, and exercise session
recovery when a dashboard SQL expression fails.

The test excludes password entry, server startup and installation. The
combined response can take longer to return the session alone because it
includes the dashboard computation. With a nearby database, the saved
round trip will be smaller. Workstation and production timings can vary.
