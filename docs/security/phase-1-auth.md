# Phase 1.4 — Authentication and session safeguards

This change requires no schema migration, new environment values, credential rotation, account edits or role changes. It does not revoke existing sessions or change the 30-day session lifetime or device approval rules.

- Unknown usernames incur a dummy bcrypt comparison to reduce the obvious password-comparison timing difference. This is not a guarantee of identical response timing.
- Current-password guessing on the authenticated password change route is limited separately, per account: eight failures in 15 minutes, followed by a five-minute password-change lock. Normal login and existing sessions are not locked by this mechanism. Counters are process-local, reset on restart and do not constitute a distributed or strict concurrent-request limiter.
- Authentication responses carry Cache-Control: no-store. Auth/parser errors do not log raw request bodies or detailed error objects.
- Session cookie clearing matches issuance attributes. Expired-session cleanup failures are handled without exposing query or credential details.

## Validation

Run the following from the workspace root:
    pnpm typecheck
    pnpm --filter @workspace/api-server exec tsx --test src/lib/password-change-throttle.test.ts

The HTTP regression tests in src/routes/audit-fixes.test.ts require an isolated test database. Never point them at a live database. Verify login, authenticated session, logout, device approval and password-change protection using disposable test accounts before production promotion.

## Unresolved items

Previously committed fixed passwords and personal data in bootstrap code remain exposed until credentials are rotated and provisioning is redesigned. No existing passwords are changed here, per the owner's requirement. Restrict repository access, plan a coordinated private credential rotation and session revocation, and remove the old plaintext from repository history with a separately approved migration plan. Initial account provisioning logs are not changed in this patch. Persistent/distributed rate limiting, session revocation on future password resets, stricter password policy, proxy trust review, and MFA need separate rollout and testing.
