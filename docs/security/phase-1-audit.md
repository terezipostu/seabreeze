# Phase 1.5 — Separate security audit

This is a server-side observer of finished HTTP responses. The existing activity_log table, business activity journal, permission matrix, records, user data, session lifetime and reset workflows are unchanged. It adds no tables, dependencies or database migrations. Super Admin remains invisible in the existing activity journal; selected privileged actions are visible in this separate security stream.

## Recorded events

- Login success/failure, logout and password-change response outcomes.
- 401/403/429 responses, including refused WhatsApp webhook requests.
- Account creation/update, device approve/reject/unblock, physical record deletion.
- Initial reset, reset export and scale wipe requests; other Super Admin write requests.

Events contain UTC time, fixed action label, HTTP method/status/outcome, session actor ID/role when available, and numeric target ID on selected routes. Login failures without a session have no actor ID. The actor is the session associated with the request, not necessarily the attempted username. No usernames, passwords, phone numbers, raw URLs, body, query string, session token or IP addresses are stored by this observer. A successful status describes the HTTP result, not a forensic proof of every database commit. Requests disconnected before finish and internal/background operations are not comprehensively audited.

## Output

By default structured events appear in the server's normal logger with the separate securityAudit field; INFO logging must be enabled. There is no new panel screen and no new access permission. No separate persistent file is created unless configured.

For optional daily JSONL files, create an existing encrypted, access-restricted directory outside the repository. Then set the environment variable in the terminal that launches the API:

    $env:SEABREEZE_SECURITY_LOG_DIR = "D:\SecureLogs\SeaBreeze"

Use your actual approved directory. This does not require editing .env. Restart with pnpm local:dev. Only the authorized OS administrator should be able to access or modify the directory and its files. Do not use symlinks, shared writable directories or GitHub. The directory must not be inside the checkout. Files are named security-YYYY-MM-DD.jsonl (UTC). The process only appends and does not delete old files. Review disk space, log retention and permissions independently. On file write failure or queue overflow a rate-limited warning is logged; requests remain unaffected. The default structured output continues independently of file storage. File output is asynchronous and can lose events on crash or overflow. It is not immutable, and filesystem/database administrators can still change files. A remote append-only sink with independent access control and agreed retention is needed for stronger tamper resistance.

## Validation

    pnpm typecheck
    pnpm --filter @workspace/api-server exec tsx --test src/lib/security-audit.test.ts

Check the server output after normal login/logout or an authorized harmless test denial. Never test physical deletion, reset or wipe against live business data. Confirm that the existing activity journal is unchanged. Test persistent log output in an approved isolated directory before enabling it in production.
