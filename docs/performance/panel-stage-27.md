# V27 · Daşınma → Məntəqələr/Növbələr

## Reproducing the delay

Using a manager account, open the point and shift report, select **Bu il**, immediately open the point menu and choose a point. Open that point in the combined table, close it and repeat with two more points. V26 at `79ec82089a2d` removed every option while the period loaded. A separate catalog request preceded the receipt list, totals and distinct vehicle count.

## Changes

- Keep active and open points available while the report changes. When the range expands, retain previously known historical choices too. Show period rows, totals, historical notes, charts and their receipt links only when both response dates match the requested period. Current open shifts remain independent of that period.
- Reuse the existing 120 ms mouse or keyboard intent delay for period buttons and point names. Only prepare reads when the live stream is connected and network and tab conditions allow it. Exact query keys include the period, point, shift, opening timestamp, page and filters. Live invalidation takes priority over the 15 second freshness window. Without the stream, queries are immediately stale. Inactive receipt queries are eligible for removal after 90 seconds. Touch and immediate clicks work without preparation.
- With the existing local and VM snapshot settings, the session check and each report use one PostgreSQL statement. The activity request went from four pool checkouts to one and receipt detail from five to one. With session snapshots off, each endpoint uses a separate session check and a single data statement. The route and session projection share validation and leadership checks. HTTP responses remain private and uncached.
- Resolve exact catalog names within the statement. Ambiguous imports stay separate. Materialize the narrow filtered set for the page IDs, per-unit totals and distinct vehicles. Only the requested page needs full receipt fields. No migration, environment change or new index is required.

## Measurements

The table gives median times in milliseconds.

| Operation | V26 | V27 |
| --- | ---: | ---: |
| Year click to point option | 700.5 | 66 |
| Year click to selected annual row | 761 | 395 |
| Click on point name to receipt rows | 1,021 | 394.5 |
| Subsequent point filter change after year loaded | 12 | 12 |
| Annual activity API, 308 ms added round trip | 676.5 | 344.5 |
| Receipt detail API, 308 ms added round trip | 1,019 | 327.5 |
| Annual activity API, 16 ms added round trip | 76 | 47 |
| Receipt detail API, 16 ms added round trip | 63 | 29 |

The first four measurements use an isolated Linux Chromium browser and the compiled local panel. Each build ran six times in alternating order, with three receipt dialogs per run. The menu measurement spans the year click to the first animation frame with the requested option present. The selected row includes opening the menu and selecting a point. The receipt metric starts at the point name click and ends at the first animation frame with receipt rows present. All 50 rows were checked. These trials used immediate clicks without deliberate hovering.

The API tests used six repetitions per endpoint and profile, warm connections, a disposable PostgreSQL database, nine points and 21,057 synthetic operations. The local profile added 154 ms each way between API and database. The second profile added 8 ms each way. These are simulated delays, excluding real Supabase, VM and domain provisioning.

A separate check with a 530 ms pointer pause compared the optimized server with and without receipt preparation. Across six opens per variant the median from click to receipt rows fell from 421 to 58.5 ms. The pause is excluded. This can issue a read for a point the user decides against opening. The check detected no duplicate fetch on click. No such pause is assumed in the main results.

## Verification

- Compared the previous and current responses for the annual report and combined, day, night and open detail. Quantities were compared at the database's three decimal places because adding hourly groups in a different order can change floating-point tails. The displayed rows agreed.
- On a 390 px viewport with a top manager, held back the annual response, selected two points in succession and verified the last one won. Checked a rapid month to today transition and confirmed previous totals stayed hidden during the pending annual request.
- 705 API, 235 panel and 30 local tests passed. The new checks cover query count, paging beyond the last row, distinct vehicles, ambiguous and absent point names, permissions, invalid filters and switching periods.

To update from the VS Code terminal at the project root, stop the running panel with `stop`, then run `node .\.cache\sb-panel.cjs update`. Use `node .\.cache\sb-panel.cjs` for subsequent starts.
