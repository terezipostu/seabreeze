# Threat Model

## Project Overview

SeaBreeze "Tərəzi postu" is an internal, single-organization weighbridge checkpoint
management panel. A React (Vite) SPA talks to an Express 5 API (mounted at `/api`)
backed by PostgreSQL via Drizzle ORM. Authentication is username/password with a
signed, httpOnly session cookie (`sb_session`). Seven fixed roles (1C Operator, Excel
Operator, Audit, Admin, Rəhbər/manager, Üst Rəhbər/top_manager, Super Admin) gate
access through a server-side permission matrix. There is **no multi-tenancy**: all
authenticated staff operate on one shared dataset of trip records, vehicles, drivers,
catalogs, and the activity log.

## Assets

- **User credentials & sessions** — bcrypt password hashes, `sb_session` cookies.
- **Trip records** — weighbridge records, lines, versions, correction requests. Business-sensitive but internal.
- **Activity log** — audit trail of staff actions.
- **Staff profile data** — per account: first and last name, job title, contact phone number (E.164) and a small profile photo (`users` profile columns, `user_photos`). Personal data of employees; shown to every signed-in colleague by design (requirements v2.6 §2), never to the public.
- **Application secrets** — `DATABASE_URL`, `SESSION_SECRET` (server-side only; not exposed to the client).

## Trust Boundaries

- **Browser → API** — every request crosses this; the client is untrusted. Enforced by `attachUser` + `requireAuth`/`requirePermission`. CORS is an explicit allow-list (`lib/cors.ts`: the app's own Replit domains plus `CORS_ALLOWED_ORIGINS`); other origins receive no CORS headers, so cross-origin credentialed reads are impossible even if the cookie's `SameSite` policy were relaxed.
- **API → PostgreSQL** — Drizzle parameterized queries throughout; no string-concatenated SQL observed.
- **Role boundaries** — operators vs admin vs super_admin, enforced server-side via `permissions.ts` and `requirePermission(...)`.
- **Public vs authenticated** — only `/api/healthz` is public. Everything else requires a valid session, including profile photos (`GET /api/users/:id/photo` is not a static file: it runs the same session + permission check as any other route).

## Scan Anchors

- Production entry points: `artifacts/api-server/src/routes/*` (registered in `routes/index.ts`), app setup in `artifacts/api-server/src/app.ts`.
- AuthZ core: `artifacts/api-server/src/lib/auth.ts`, `artifacts/api-server/src/lib/permissions.ts`.
- Highest-risk areas reviewed: `lib/imports.ts` (xlsx upload/parse via exceljs streaming — admin-only), `lib/records.ts` (record lifecycle; no mass-assignment of `status`/`createdById`), `lib/excel.ts` (export).
- Profiles: `artifacts/api-server/src/routes/users.ts` + `lib/profiles.ts` — profile fields and the one user-supplied binary the app stores and serves back (profile photo: base64 data URL in a JSON body → size limit → type decided by leading bytes → `bytea`). Panel side: `artifacts/seabreeze-panel/src/components/sb/profile.tsx` (WhatsApp / `tel:` links built from the stored number).
- Client bundle: `artifacts/seabreeze-panel/src` — no embedded secrets; only `import.meta.env.BASE_URL`.
- Dev-only / ignore: `artifacts/mockup-sandbox/` (Phase 0 design mockups, not production-reachable).

## Threat Categories

### Spoofing / Authentication
Sessions are random 32-byte ids, httpOnly, signed, 30-day TTL, validated against the DB with active-user and expiry checks. Login is throttled per username (8 failures → 5-min lock). Seeded accounts no longer have fixed passwords: `lib/seed.ts` generates a random 16-char password per account on each fresh install and prints it once to the server log, so an attacker who knows the repository gains nothing. Residual risks: the one-time log banner must be read and handled like any other credential delivery (deployment logs are visible to project collaborators); there is still no forced password change on first login, and no per-IP throttle (only per-username).

### Tampering
Record writes recompute `createdById`/`status` server-side and use optimistic locking (`version`). Operators cannot edit directly; they file correction requests reviewed by Admin. No client-trusted pricing/weight overrides observed. Profile fields and photos are written only through `users.manage` routes (Admin, Super Admin) — there is no self-service profile edit, so a user cannot change their own displayed name, job title or number; the display name is derived on the server from the two name parts and the contact number is normalised to `+` and digits before it is stored. The journal entry of a profile change names the account and the changed fields, never the new values.

### Information Disclosure
Read access is an explicit, deliberate decision (approved plan v1.2: every role may view all records, vehicle/driver cards and catalogs); it is enforced through the `records.view` / `vehicles.view` / `catalogs.view` permissions on every read endpoint, so a future role is denied by default until granted. Only bulk Excel export is narrowed per role (`records.export.full` vs `records.export.own7d`). Accepted for a single-org tool with internal business data. No stack traces leaked (generic 500). No secrets in client bundle.

Staff directory (v2.6 §2): `profiles.view` is held by every role and opens `GET /users/:id/profile` and `GET /users/:id/photo`. The profile response is a fixed projection (`serializeProfile`: id, name parts, display name, job title, contact number, photo version, role) — never the login name, the active flag or login dates, which stay behind `users.manage`. Ids are sequential, so any signed-in user can walk the whole directory; that is the intended behaviour of an internal contact card, and the accepted residual risk is that one compromised low-privilege account exposes all colleagues' names and phone numbers. Deactivated accounts stay readable (their names still appear on old records). Super Admin accounts answer 404 to everyone except a Super Admin, on the card and the photo alike, matching the user list. Photos are served with `Cache-Control: private, no-cache` plus an ETag, so a cached copy is only reused after a request that passed the session check.

### Elevation of Privilege
Function-level authz is enforced with `requirePermission` on every mutating/privileged route; super_admin-only actions (physical delete, journal hide/purge, journal visibility) are gated correctly. Role assignment to `super_admin` is restricted to super_admin.

Stored content (profile photo): the upload is the only place where bytes chosen by a user are later served from the app's own origin, so a disguised HTML/SVG file would be a stored-XSS path. Mitigations: only JPEG, PNG and WebP are accepted; the stored and served type is the one recognised from the file's leading bytes, never the type declared in the data URL; the response carries that type with `X-Content-Type-Options: nosniff`; uploading is limited to Admin / Super Admin. The image is never parsed or resized on the server (the browser shrinks it before upload), so there is no server-side image-decoder attack surface. In the panel the contact number is reduced to its digits before it is placed in the `https://wa.me/…` and `tel:+…` links, and the chat opens in a new window with the opener detached.

### Denial of Service
Upload limit 80 MB (imports), JSON body 2 MB. Import parsing is admin-only and streamed. Login throttle present. No general per-IP rate limiting. Profile photos are capped at 256 KB of image bytes, one per account (a new upload replaces the old one), and live in their own table so the per-request session lookup never loads them.
