# Phase 1.3 — PostgreSQL and local media backup (Windows)

This is an opt-in local backup tool. It never restores or writes to the database, changes .env, deletes old backups, or starts/stops the application. Use a restricted encrypted backup directory **outside the repository**, preferably on a separate encrypted drive. The utility does not perform encryption itself. Never use GitHub or an unprotected shared folder as backup storage.

## 1. Prerequisites

Install PostgreSQL client tools compatible with the database server. Run:

    pg_dump --version
    pg_restore --version
    node local/backup.mjs --self-test

If the executables are not on PATH, set SEABREEZE_PG_BIN to the actual PostgreSQL bin directory in your terminal and in the environment of the scheduled task. Example: C:\Program Files\PostgreSQL\17\bin (replace version).

The tool reads DATABASE_URL and LOCAL_STORAGE_DIR from the existing root .env using the same parsing conventions as local/run.mjs. It passes connection details to the PostgreSQL client through process environment variables, not command-line arguments or logs. TLS is required. The Node-specific sslmode=no-verify setting is mapped to libpq sslmode=require (encrypted transport without guaranteed certificate identity verification); prefer verify-full with a trusted CA. Unsupported connection query parameters fail closed. Use a compatible direct or session-pooler connection with backup privileges.

## 2. First backup

Stop all application writers (including other computers and cloud instances) for a coordinated database + file backup. PostgreSQL provides a consistent database snapshot but copying the file store afterward is not an atomic cross-store snapshot while other processes write.

Create an encrypted restricted directory outside the repository first. Example only:

    node local/backup.mjs --destination "D:\SecureBackups\SeaBreeze"

Substitute your actual directory. A new timestamped folder is created, containing database.dump, media-N folders (where local storage exists), and manifest.json with SHA-256 hashes. No prior backups are removed. If the operation fails, only its own partial staging directory is cleaned up. If interrupted, a partial folder may remain; it is not a completed backup.

The configured LOCAL_STORAGE_DIR is resolved relative to the API package, as in the local runner. The usual artifacts/api-server/local-data directory is included if it exists. If external object storage is configured, the tool refuses to run rather than reporting a misleading complete backup. Back up external storage using its own export mechanism. The root .env is intentionally excluded from the dump: preserve a separately encrypted copy of this file and any other required service credentials through your authorized administrator.

## 3. Verify a backup

    node local/backup.mjs --verify "D:\SecureBackups\SeaBreeze\seabreeze-REPLACE-WITH-ACTUAL-FOLDER"

This checks SHA-256 hashes, file sizes and the PostgreSQL archive listing. It is not proof that the backup can be restored. To test recovery, the database administrator must restore into a separately provisioned, empty, isolated test database, with no live bot credentials or production writes, then validate counts and media links. Never target the current production database. Keep a second encrypted copy off the machine.

## 4. Optional daily Windows Task Scheduler job

Only after a manual backup and verification pass, run from the project root (replace destination with your actual encrypted folder):

    $node = (Get-Command node.exe).Source
    $script = (Resolve-Path local/backup.mjs).Path
    $dest = "D:\SecureBackups\SeaBreeze"
    $action = New-ScheduledTaskAction -Execute $node -Argument ('"{0}" --destination "{1}"' -f $script,$dest) -WorkingDirectory (Get-Location).Path
    $trigger = New-ScheduledTaskTrigger -Daily -At 2am
    $principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable
    Register-ScheduledTask -TaskName "SeaBreeze-Backup" -Action $action -Trigger $trigger -Principal $principal -Settings $settings

This job runs under the current logged-in Windows account at 02:00 local time if the computer and encrypted destination are available. It does not guarantee execution when the account is logged out or machine is off. The administrator must arrange a no-writers maintenance window for coordinated media consistency, verify access to PostgreSQL tools from the task, monitor last-run result and check newly created manifests. Backups accumulate until an approved retention policy is implemented. Monitor disk space. Do not enable automatic deletion until verified recovery and retention requirements are agreed.

## 5. Scope

No production data, environment file, application startup, UI, permissions or business logic is changed. This tool does not replace credential rotation, immutable audit logs, cloud backups or a tested disaster recovery plan.
