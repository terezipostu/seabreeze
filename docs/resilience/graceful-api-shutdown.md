# Graceful API shutdown

Normal behavior, schemas, account permissions, the activity journal and sync/approval/Excel business rules are unchanged. This adds a bounded drain for normal API shutdown on SIGINT/SIGTERM or an IPC message from an owned local runner.

1. Refuse new HTTP work with 503; stop the hauling scheduler and the two bot sweep timers.
2. Close the HTTP listener and wait for open HTTP connections, including accepted requests.
3. Wait for explicitly tracked work: startup chain, startup import/operation recovery, import drive and its start prelude, hauling claim/run (including detached open-trigger execution), outbox dispatch/send, expiry sweeps.
4. Close the PostgreSQL pool and report shutdown.complete only if all these steps finished. Deadline 120 seconds; incomplete shutdown exits nonzero and existing durable recovery applies. Never force a successful result. A previously running long import/sync may need recovery if the timeout is reached.

This is not a guarantee against a crash, power failure, forced process termination or arbitrary untracked detached work (e.g. work in a handler after a client disconnects). Node's HTTP close tracks sockets, not every asynchronous callback. Existing durable job semantics and retry risks are unchanged. Windows launcher cooperation is separately needed: its older taskkill /F path cannot be made graceful by API signal handling alone. Do not use a production crash test.

Tests: run `pnpm --filter @workspace/api-server exec tsx --test src/lib/graceful-shutdown.test.ts` (fake pool and loopback HTTP, no database). Then run workspace typecheck and relevant existing integration tests on isolated local PostgreSQL. No live DB or .env changes.
