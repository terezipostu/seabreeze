# Phase 1 — local data protection

This branch does not migrate or reset the database, change account credentials, change roles, or change WhatsApp workflows. The API adds only framework-header suppression and MIME-sniffing protection. The path guard checks the Git index, not the contents of files, and cannot establish that the repository is free of credentials.

## Before merging or updating a workstation

1. Stop the local API and panel. Coordinate a maintenance window if another process writes to the same database or file store.
2. Run `git status` and resolve any pending merge first. Create a local backup branch from the current commit. Back up any uncommitted source files separately, outside the repository; do not stage runtime data.
3. Copy the actual LOCAL_STORAGE_DIR (if configured), local-data, and .env to a restricted, encrypted location outside the repository. Do not send them to GitHub, or share their contents in chat. Verify that the copies can be read by the authorized administrator.
4. Back up PostgreSQL with the matching PostgreSQL client version. Use an authorized backup account and enter the password at the prompt rather than embedding it in a shell command. Example (replace placeholders locally, no secrets in command history):

   ```powershell
   pg_dump -h DB_HOST -p DB_PORT -U DB_USER -d DB_NAME -W -Fc -f "D:\\SecureBackups\\seabreeze.dump"
   pg_restore --list "D:\\SecureBackups\\seabreeze.dump"
   ```

   Use a unique, non-existing filename for each backup. Listing the dump is only a preliminary integrity check; a restore into an isolated test database is required before declaring the backup usable. Never restore over the live database as a test. Back up external object storage separately if enabled.

## Git checks

From the project root:

```powershell
node local/check-sensitive-files.mjs --self-test
node local/check-sensitive-files.mjs
git status
```

The checker detects known private paths in the Git index, including force-added files. It does not scan for secrets embedded in source files. Use explicit paths with git add, not git add . or git add -A. The checker is opt-in; it is not an installed pre-commit hook or CI requirement.

## Remaining security work (requires coordinated rollout)

- Treat previously committed passwords as exposed. Restrict repository visibility as appropriate, rotate affected credentials through an approved private channel, and revoke affected sessions. Preserve account IDs, roles and business records.
- Replace fixed passwords in account bootstrap code with a secure provisioning process; check startup behavior on existing and fresh test databases before deployment. No password values should be included in a patch, log, issue, PR or chat.
- Review history for exposed secrets and personal data; coordinate history rewriting separately. Do not force-push or rewrite history as part of this change.
- Add verified automatic encrypted backups, restore exercises, and protected audit logging for privileged operations. These need deployment-specific settings and approval of retention and access policies.
- Run typecheck/build and application tests against isolated test databases, not the live database. Verify login, PDF/media, WhatsApp intake and scale/warehouse workflows before promotion.
