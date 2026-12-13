# V23 · Local panel and single-VM profile

Compared with `f60fba8de27a` on `independent-system`. No change to the database schema, session authorization, device approval or offline write queue.

## What changed

- The sign-in form uses two native inputs. It still validates missing values in the selected language, accepts password-manager input and clears the password across language and device-approval changes. Complex forms in the departments keep their existing library.
- Vite fingerprints the same PNG used on the boot screen, sign-in, all four shells and receipts. The local server can now reuse it from the browser's immutable asset cache.
- An early positive session response replaces the first connectivity probe. Failure, a guest response or a 450 ms timeout runs the regular probe. Network events and explicit retries take priority. No screen waits on that timer.
- An unresolved root session can start the signed-in JavaScript after 180 ms. It cannot mount a department or authorize data. No prefetch runs on a hidden page or data-saving connection. A slow guest can fetch the shell unnecessarily. Fast guest responses load only the login path.
- The [VM build](../../deploy/vm/README.md) enables early session preparation, precompressed assets and offline support. It defers first worker registration 1.2 seconds past load. Wait for the install to finish before going offline. The worker limits downloads to three, reuses unchanged hashed files and abandons a partial update on failure. Local compiled builds still have no worker.

## Browser measurements

Chromium on Linux, fresh browser contexts at 1,366 and 390 px, alternating versions, synthetic accounts, warm PostgreSQL pool. The fixture contained 88,000 scale records, 21,057 hauling operations and 3,000 warehouse rows. Times below are sample medians in milliseconds. Neither profile measures the operator's Windows workstation, a real Supabase instance, DNS or an internet connection.

- Local profile used the compiled launcher HTTP server with browser cache disabled and 154 ms of added delay each way between API and database. Eight runs per version for each entry scenario. Twelve direct department openings, 36 initial switches and 12 returns per version.
- VM profile used production web bundles with a worker-enabled loopback static server, browser cache enabled and 8 ms of added delay each way between API and database. Six runs per version for each entry scenario. Eight direct openings, 24 switches and eight returns per version. The application API fixture was the same in both profiles. Each direct opening waited for the correct figures. The 8 ms is a test input, not a hosting prediction.

| Action | V22 local | V23 local | Previous hosted build | V23 VM build |
| --- | ---: | ---: | ---: | ---: |
| Sign-in form visible | 150.5 | 147.5 | 188.5 | 133 |
| Submit to department chooser | 760 | 759.5 | 163 | 172.5 |
| Fresh tab with a valid cookie | 484.5 | 444 | 191 | 149.5 |
| Reopen with saved session | 121.5 | 124.5 | 112.5 | 83.5 |
| First department figures | 478 | 480.5 | 222 | 225 |
| Switch to another department | 33.5 | 38.5 | 29 | 30 |
| Return to starting department | 26 | 28.5 | 25 | 23.5 |

The clearest gains are in the assets needed to reach login and the initial department chooser. The password exchange remained essentially unchanged locally and took 9.5 ms longer in the hosted sample. Department timings varied in both directions. One local V23 switch reached 215 ms. These small samples include browser scheduling and test-host load. They do not establish a consistent navigation speedup.

The first local saved-session test slowed from 131 to 153 ms. A separate repeat showed 124 versus 143.5 ms. The final build uses a one-time per-tab code hint when leaving the chooser on a full page unload. The hint holds only the digit 1. It cannot restore a session. The browser consumes it once, only preloading modules at the root when visible and online without data saving. The local shell request then started at a median 24.5 ms versus 88 ms on V22. Only the saved-session row uses this final follow-up comparison, with 12 runs per version locally and six per version in the hosted profile. The other timings use the preceding build without that hint.

The browser loaded 178,300 encoded JavaScript bytes before showing login versus 193,779 previously. It issued eight script requests instead of ten. In eight local fresh-tab tests with a session, the initial health probe disappeared in all eight. Each page still issued one session request. In the local password flow the login API itself took a median 725.5 ms versus 727 ms previously. Improving that path further requires measuring the real API-to-database round trips.

A separate actual HTTP cache test counted four logo requests on a fresh V22 opening and one on V23. On the next tab in the same context V23 needed zero. The hosted worker stored 92 files with zero API entries. On a simulated version change with identical file contents it fetched four files instead of 92. Changing real assets will require additional downloads. Both versions reloaded their shell offline.

## Checks and limits

- Panel and API TypeScript checks. 229 panel tests and 30 local launcher tests. Separate browser checks covered Azerbaijani and Russian, keyboard submission, focus, required fields, language changes, wrong password, pending and blocked devices, approval, public forms, interrupted session requests, offline loading and print.
- The production API was built separately, started against disposable PostgreSQL on loopback, checked for public health, notices and anonymous session rejection, then stopped via SIGTERM.
- The VM URL checker ran against a local TLS fixture with real web bundles and stub API responses, including a negative cache-header test. The service unit was checked with the test machine's Node path. Caddy, systemd service startup, public TLS, Supabase, actual VM latency, bot delivery and DNS still require the target infrastructure.
- Use `stop` in the current VS Code terminal, then `node .\.cache\sb-panel.cjs update` from the existing project root. The updater builds an isolated release. No manual merge or data migration is needed for this stage.
