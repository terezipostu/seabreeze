# Phase 6: experimental local compiled panel

Opt-in command: pnpm local:built. The existing pnpm local:dev is retained.
This is a built frontend trial for the local/LAN deployment, not a claim
that the whole stack is production-ready. Vite preview is not used as a
production server.

The launcher checks both ports and builds the API and the panel before
starting the listeners. The panel is built into dist/local-built, not
the normal dist/public directory. A dependency-free Node HTTP process
serves the compiled files and streams /api requests to the fixed local
API port. The browser origin/ports and the existing API NODE_ENV remain
unchanged. The proxy preserves method, query, body, cookies, host and API
status, strips hop-by-hop headers and untrusted forwarded headers, and
sets X-Forwarded-For to the actual connecting address. That last detail
may affect IP metadata and login-rate-limit grouping compared with the
dev proxy; check it on the actual LAN before deployment.

The static trial uses no-store to avoid relying on the suspect browser
HTTP cache. It does not serve source, source maps, dotfiles or symlinks,
and missing assets do not receive the SPA index. Rebuild only with the
trial stopped. No compression/range optimization or TLS termination yet.
It inherits the existing LAN bind, so do not expose it to the public
internet. No new dependencies or secret values.

The local trial does NOT install a service worker; the normal production
build still does. IndexedDB, offline queues, session cookies and API
authorization are not modified. Cold offline reload after the local
server itself becomes unreachable is NOT part of this trial. A previously
installed worker on this origin may still control a browser, so use a
separate browser profile for initial validation. Do NOT clear site data
or offline storage. The development-only fake indicator is intentionally
not loaded by a compiled frontend; real indicator operation must be tested.

The launcher retains the API graceful shutdown protocol: stop + Enter,
then check ports are free. Revert by stopping the trial and launching
pnpm local:dev with the same existing environment. Do not run two API
instances against the live database.

Validation: four Node-only tests against a temporary directory and mock
loopback API cover SPA/asset routing, missing/private files, cookies and
proxy request/status, and API unavailability. Actual integrated build,
TypeScript, login, device checks, all departments, offline queue/recovery,
serial device, webhook and Windows startup/shutdown are still pending.
Do not start the trial on the live workstation before these checks.
No change to users, super_admin permissions, activity journal, schema,
.env, local-data, existing browser storage or live database.
