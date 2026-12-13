# V24 · Sign-in database latency

Compared with V23 at `a6c347957cca`. The browser interface, password comparison, sign-in throttling and database schema stay unchanged. The same API runs locally and under the [single-VM profile](../../deploy/vm/README.md).

## Request path

- After password verification, a recognized browser on an account with device approval now updates its device record and receives a decision in the session statement. The query locks the current account, checks its credentials, role and active state again and uses the decision returned by the device update. Only an approved row can open a session. The device refresh, account update, session and login journal commit together.
- A repeated pending or blocked request updates its attempt counter and receives the existing refusal. It cannot open a session. Requests without a device row still take the serialized binding path. The browser lookup and the existing-approval check share a read after the account lock. A concurrent first sign-in still waits for that lock before checking other devices.
- The public login and device-status routes with an explicit supported language no longer read an old session just to choose response text. For requests with no recognized language header the account language can still be used. Protected endpoints keep their full session and device checks.

## Operator browser comparison

The same panel build ran against both API versions with synthetic data, a disposable PostgreSQL database, warmed connections and a valid device cookie on an operator account. A fresh browser context started without a session. The test submitted the password, checked for a single successful login response and waited for the first animation frame containing the department chooser with the startup layer gone.

| Median from submit to visible chooser | V23 | V24 | Difference |
| --- | ---: | ---: | ---: |
| Local panel, 154 ms added each way to the DB | 1,074.5 ms | 767 ms | −307.5 ms |
| Hosted panel, 8 ms added each way to the DB | 195.5 ms | 179 ms | −16.5 ms |

Six alternating samples per version and profile in Chromium on Linux, split across 1,366 and 390 px widths. The hosted case served the production panel with its service worker on loopback. Both latencies are simulation inputs. These measurements do not include a real VM, hosted Supabase, public DNS or the operator's workstation.

## Isolated API comparison

Four alternating samples per version per scenario, warm pool, bcrypt cost 10, supported language header, no dashboard preparation hint. Small PostgreSQL request bursts were counted on a local TCP relay. The SQL transaction protocol also contributes to that count. The browser test above additionally exercised the normal picker hint.

| Scenario | DB request bursts V23 → V24 | Local median ms V23 → V24 | VM simulation median ms V23 → V24 |
| --- | ---: | ---: | ---: |
| Approved device returning | 3 → 2 | 1,029 → 711 | 139.5 → 132.5 |
| Pending device repeating | 7 → 2 | 2,327.5 → 709.5 | 212 → 119.5 |
| Blocked device repeating | 7 → 2 | 2,270 → 710 | 207 → 119 |
| No device approval, fresh browser | 2 → 2 | 731 → 710 | 140.5 → 119.5 |
| No device approval, stale session cookie | 3 → 2 | 1,039.5 → 711 | 149.5 → 127.5 |
| First device binding | 9 → 8 | 2,909.5 → 2,607.5 | 253.5 → 230 |

Ordinary fresh sign-in still needs two trips. Small timing differences on that path are not evidence of a repeatable gain. First binding remains sensitive to latency. The refusal timings measure the response to a repeated submission, not the time taken for a person to approve a request.

## Verification

- API type check and all 700 tests passed. The new tests cover stale browser sessions, concurrent pending attempts, a changed approval, journal counts and rollback after a forced session insertion failure in the isolated test database.
- The production API bundle started with VM settings on loopback. Anonymous session rejection, health, notices, first binding, repeated sign-in, cookie attributes and graceful shutdown passed using a disposable database.
- No schema migration or index rebuild is required. With the existing VS Code launcher, stop the running instance with `stop` and run `node .\.cache\sb-panel.cjs update` from the project root.
