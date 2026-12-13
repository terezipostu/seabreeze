# V26 · Browser startup and first department changes

Compared with V25 at `b8812cf2dc93`. Applies to both the compiled VS Code panel and the [single-VM build](../../deploy/vm/README.md). No database, API, domain or environment changes are required.

## What loads when

- The login route no longer imports the department controls to render a placeholder or a closed logout dialog. The signed-in UI owns the confirmation dialog. The offline check and decision to sign out still belong to the session provider.
- In the local build the main script fell from 261,790 to 192,158 bytes before compression. The seven JS files for Azerbaijani sign-in, including React, the selected dictionary, icons, early session, form and language control, fell from 178,271 to 157,353 bytes with Brotli. The corresponding VM files fell from 178,451 to 157,402 bytes. HTML grew by 2,493 bytes uncompressed to carry the build's module map. Some code is transferred later for signed-in users.
- The early session GET starts first. Opening the browser database can overlap module loading. The normal offline runtime still owns the transaction that restores the session, queued work and device key. A blocked request that eventually succeeds closes its unused connection.
- The build resolves the four home modules by source file, then follows their static imports. At a remembered home, the browser can fetch those files while waiting for the session. On a fresh root visit it can fetch the small login form while the session is undecided. A slow guest may also download signed-in code after 75 ms. Code hints cannot display an authenticated screen, grant access or start a department data request.
- An initial experiment requesting all permitted home assets on the chooser slowed some sign-ins. The final version only sends those low-priority hints after a department is active. Execution remains staggered. Offline, hidden and data-saving clients keep the existing fallback. Background API concurrency is unchanged.

## Navigation

Median milliseconds to the first rendered frame containing the expected figures. Each profile used 16 direct opens and 64 switches per version, with four starting departments and both desktop and mobile viewports. The first switch is the first tile click after each direct open. The overall switching measure also includes returns.

| Action | Local V25 | Local V26 | Simulated hosted V25 | Simulated hosted V26 |
| --- | ---: | ---: | ---: | ---: |
| First figures | 456 | 465 | 451 | 371.5 |
| First switch | 38 | 34.5 | 91.5 | 34.5 |
| All switches | 32 | 33 | 33 | 30 |
| Slowest observed switch | 121 | 117 | 132 | 161 |

The largest improvement was the first change over a delayed browser connection. The local median to first figures rose 9 ms, with the session request itself taking 355.5 → 363 ms. The measured local switches were close. The slowest observed hosted switch increased. This sample cannot establish a faster result for every switch. Navigation runs began inside a remembered department. The subsequent adjustment only changed behavior while no department was selected.

## Login and session restore

The final comparison used the same API process for both builds, with six repetitions per version and profile. Timings are medians in milliseconds. Form and chooser measurements require the startup layer to be gone.

| Action | Local V25 | Local V26 | Simulated hosted V25 | Simulated hosted V26 |
| --- | ---: | ---: | ---: | ---: |
| Sign-in form visible | 140 | 139.5 | 310.5 | 261 |
| Submit to chooser | 748 | 752 | 163.5 | 163 |
| New tab with a valid session | 431 | 433.5 | 312.5 | 347 |

The hosted sign-in form appeared 49.5 ms earlier, while the chooser for an existing session in a fresh tab appeared 34.5 ms later. Local entry and submit times were similar. These small samples include API response time and browser scheduling. Password verification and session checks are unchanged.

## Conditions and checks

- Chromium on Linux with fresh 1,366 and 390 px contexts, alternating build order. The local profile had browser cache disabled and added 154 ms in each direction between API and PostgreSQL. The hosted profile used the production assets, browser caching, a 60 ms simulated browser connection with 3.2 MB/s download and 1.5 MB/s upload, and 8 ms added each way between API and PostgreSQL.
- A disposable database held 88,000 scale records, 21,057 hauling operations and 3,000 warehouse entries. Connections were warm. Nəqliyyat used its existing local state. Measurements exclude startup of the VS Code process, a real Supabase project, VM, DNS and TLS. The values are samples from a shared test machine.
- TypeScript, 233 panel tests and 30 local launcher tests passed. Both builds completed. The browser tests checked all four departments with a synthetic administrator, the expected figures and one session request per page. A pending operation survived both staying and signing out. The login page remained available with disabled, throwing or blocked IndexedDB. A delayed blocked connection was released after retry.
- In the VM build the service worker cached 92 assets and no API responses. After simulated disconnection the browser restored the chooser and opened the Tərəzi module.

## Local update

In the project-root terminal, stop the running instance with `stop` and run `node .\.cache\sb-panel.cjs update`. For subsequent starts use `node .\.cache\sb-panel.cjs`.
