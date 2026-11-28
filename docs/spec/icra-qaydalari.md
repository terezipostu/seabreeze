# v2.6 implementation rules

Read this before starting any v2.6 task.

## Source of truth (18.11.2026)

- `docs/spec/texniki-tapsiriq-v2.6.txt` — the user's technical task, 14 sections. New requirements come from here.
- `docs/spec/yekun-struktur-v2.6.md` — «Yekun struktur v2.6». The base for existing screens, record types, menus and the role/permission tables.
- `docs/ads-api/ADS_API_v1_OpenAPI.json` — API schema of the hauling data source, fetched 18.11.2026.

`replit.md` describes the code as it is built. Its "Product" section was written before v2.6 (1C operator, Nəqliyyat demo, the old phase plan). Where it disagrees with the two v2.6 documents, the documents win, and each task rewrites the `replit.md` lines it makes obsolete.

Section 6 of the technical task (full backups at 00:00 and 12:00 sent over WhatsApp) is deliberately not built — see "Decisions" below.

## Standing user rules

1. **Language.** The UI supports Azerbaijani (default) and Russian only. Every visible string is a dictionary key (`t()` / `tk()`), never hard-coded; server-side labels live in the server meta module and their Russian wording in the server catalogue. New keys must exist in both dictionaries with matching variables; server wording must be in its Russian catalogue or explicitly marked Azerbaijani-only with a reason. The user cancelled English; this supersedes the original three-language specification. Entered names/data and stored journal/history wording are never translated. Printed receipts use `tAz()` / `tkAz()`; Excel and bot messages stay Azerbaijani. See `docs/diller/istifade.md` and `docs/diller/resmi-adlar.md`.
2. **Words that never appear in visible UI** (tiles, menus, headings, messages, permission tables, report and export headers): «Tərəzi postu», «ADS», «1C». The only exception is a verbatim source cell of a historical row. In code, logs and docs the names are fine.
3. **Logo.** The plain horizontal lockup; never framed, boxed or recoloured.
4. **Names are data.** Never merge, normalise or "correct" spelling variants of companies, projects, drivers, vehicle makes or contractors. A normalised form may exist only as an extra search column.
5. **No demo, sample or invented data** anywhere. An empty list and 0 are the correct state when there is no real data. When a source lacks a value, the field stays empty.
6. **No refresh chrome.** No "updated at HH:MM:SS", no «Canlı · 30 san.», no "N minutes ago", no stale-since label, no sidebar status/date-time block, no header clock — in any language, on mobile, or in TV mode. Background refetching continues. Operation timestamps (receipt, trip, reading, request) are shown in their own fields.
7. **Access.** Daşınma and Nəqliyyat are open only to Admin, Rəhbər, Üst Rəhbər and Super Admin. Mərkəzi Anbar is open only to Anbar müdiri (view + export). Operators see only their own record kind. Every permission is enforced on the server; a hidden button is not a permission. Super Admin actions are never logged (existing design).
8. **Secrets.** API keys and tokens only through Replit Secrets or integrations; never in code, UI, logs, exports, docs or chat. No password is ever written down (the one-time seed log is the only exception and stays as it is).
9. **Never publish or deploy, and never run anything against the production database.** Schema reaches production through Publish, which the user starts.
10. **Time zone** is Asia/Baku on server and client.

## Decisions already taken for v2.6 (keep them consistent across tasks)

- Database enum keys `op_1c` (role) and `onec` (weight source) stay; only their labels change. Enum values may be added, never renamed or removed. Schema changes are additive.
- Scale records get a dedicated, unique receipt number; reprints and offline sync reuse it. Historical rows keep their original receipt number in a separate field.
- A new official weight exists only as an indicator reading (one stored row per reading). Weights are never typed, by any role, and there is no visible simulation mode.
- Historical Excel rows become ordinary records of their type, marked with origin "historical Excel", weight source «Tarixi Excel idxalı» and a link to the preserved source row (file, sheet, row number, original cells).
- Storage: profile photos (small, resized in the browser) and original import files live in the database; bot photos and documents live in App Storage. The server must start and keep working when App Storage or an external connection is not configured.
- No in-app backup or dump jobs, no `_backup` / `_old` tables, no copies of production data inside the database (platform rule: they slow production and can break the next publish). The cut-over reset relies on an export the user downloads plus the platform's point-in-time recovery.
- The deployment type is Autoscale: the server sleeps without traffic. Nothing may depend on a timer firing at a wall-clock time; compute schedule-dependent state at request time (planned notices, sync catch-up).
- Admin screens for cross-department features (users, device requests, notices, bot numbers) live under Tərəzi «İdarəetmə». Approve / cancel decisions (bot requests, warehouse requests, device requests) belong to Admin and Super Admin.
- The Mərkəzi Anbar tile is locked for every role until the Mərkəzi Anbar task; after it, only Anbar müdiri opens it.
- The printed receipt, Excel exports and bot messages stay Azerbaijani after Russian is added.

## Working conventions

- API changes start in `lib/api-spec/openapi.yaml`; run codegen; the generated client is committed.
- Tests run on `node:test` through `tsx`; one `_test` database label per test file; expected values are derived by hand. Read `.agents/memory/testing-conventions.md` and `.agents/memory/package-tooling.md` first.
- Real data files (`attached_assets/`) and live credentials (hauling API key, WhatsApp connection) are not available inside an isolated task environment, and the credentials exist in the main project only after the user adds them. Whatever the environment, build and test against small fixtures and the documented contract; live acceptance is a separate step in the main project, once the user has supplied the secret or connection.
- Check signed-in screens with a throw-away QA account, at desktop and at phone width.
