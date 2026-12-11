# Phase 2.2 — Local server startup safeguards

No database, .env, local data, user or application business changes. Only the local launcher and a dependency-free helper are updated.

The launcher checks configured port values and detects occupied ports before starting the build. It does not kill existing listeners. This is a preflight check, not a guarantee against subsequent port races. Node or the actual pnpm executable is used with shell:false instead of invoking the Windows batch shim with shell:true. This addresses DEP0190 in this launcher, but other programs may still emit warnings. Common npm-installed and standalone pnpm layouts are supported; if a nonstandard Windows installation cannot be resolved, the runner exits with an explanation. Existing child process cleanup is retained, with startup failures returning a nonzero status. The printed URL does not imply readiness.

Validation from the root:
    node --test local/startup-utils.test.mjs
    pnpm typecheck
    pnpm local:dev

Stop any previous local server first. Confirm both API and panel start, CTRL+C stops both, and re-running while a server is active reports the occupied port rather than rebuilding or killing it. Do not invoke local:setup: it changes the database schema. Unit tests only bind a temporary local port and do not use .env or the database. Windows end-to-end validation is required before promotion. No guaranteed runtime performance increase.
