# Bot approval and own-document regression audit

The local audit on 12 December 2026 found 7 failing assertions across the bot-request-flow, field-roles and warehouse-flow suites. Existing runtime rules explicitly require an active number with generalApproval for general request decisions. The old fixtures populated kinds but omitted that flag; the schema defaults it to false. Only fixture recipients intended to decide now explicitly receive that flag. A same-kind recipient without approval is checked for no request/template and no decision even when presented a valid button ID.

The existing field PDF route permits an account to open its own document and the own-request UI offers the protected PDF view. The old field test selected the first request (its own) but expected forbidden as if it belonged to someone else. Verify both PDF routes with explicit own/other ownership, PDF response format and anonymous denial instead. Preserve every other field-role denial assertion.

No runtime source, permissions matrix, user/account configuration, activity journal, production database, or environment settings are changed. Tests use isolated local PostgreSQL and simulated WhatsApp. Do not run against live Supabase. Full test suites must be rerun; failures may reveal further issues. Existing audit also found one skipped geolocation test (local database not available).
