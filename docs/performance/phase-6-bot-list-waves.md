# Phase 6: bounded concurrent bot-list reads

The pending count is already one cheap SQL statement after authentication;
it is deliberately unchanged. Do not cache sessions, permissions or badge
counts to hide network latency.

Read-only list queries are independent in each wave: count and page first,
then media and notices for the page's ids. The personal list first validates
the linked number exactly as before, then reads grouped stats, total and
page concurrently, and reads media afterwards. The archive reads count
and page together. Maximum in-flight queries per wave: three. Existing
nontransactional reads still do not guarantee a single consistent snapshot.

All SQL predicates, page size, ordering, number mappings, approval and
visibility checks, serializers, user roles (including super_admin), write
paths, notifications, activity logging and schemas remain unchanged.
New tests exercise empty later pages and unchanged totals/own stats.
Run the existing bot, field-roles and warehouse-request-filters integration
tests in an isolated database and workspace typecheck before local use.
No database writes, live deployment or measured speedup in this patch.
