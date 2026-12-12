# Historical account credential cleanup

The production audit confirmed both migration markers were set on 2026-11-28. Remove the 19 plaintext password literals; retain metadata, existing row locks, migration business rules, and journal actions. Tests use random credentials.

On a database with both markers populated, the functions return before loading or hashing any password. No account changes, bot number changes, session changes, journal writes, or marker changes are made by these completed migrations. No new production environment variables or schema changes are required.

On a database where a historical migration is still unapplied, an authorized administrator must deliberately supply private credentials (JSON object mapping username to password in process environment variable `SEABREEZE_LEGACY_ACCOUNT_PASSWORDS_JSON`). Do not set it for the existing database. Never commit or log the object. Missing, malformed or incomplete credentials fail closed before the migration's account writes. The existing startup chain reports the failure and does not continue subsequent migration steps. Fresh deployments must be provisioned separately. Never reset the current production markers.

Tests: run both legacy migration suites on isolated local PostgreSQL, plus workspace typecheck. The added tests check missing credentials and marker-based skipping. No production DB test is needed.

Earlier Git history still contains passwords; treat them as exposed. Rotation and repository-history remediation require separate approval. Staff metadata and generic fresh-install seeding remain unchanged. This is not proof that the entire repository is free of secrets.
