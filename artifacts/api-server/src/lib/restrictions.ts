import { catalogName } from "./catalog-aliases";
import { pool } from "@workspace/db";
import { HttpError } from "./http-error";
import { identityKeys, type RegistrationIdentity, type RestrictionKind } from "./restriction-keys";

let ready: Promise<void> | undefined;

// Uses the existing app-owned, backed-up schema. Serialise cold starts across
// workers and do not cache a rejected initialization.
export function ensureRestrictions() {
  return ready ??= (async () => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local lock_timeout = '3s'");
      await c.query("select pg_advisory_xact_lock(18710,9135)");
      await c.query(`
        create table if not exists sb_registration.entry_restrictions (
          id serial primary key, kind text not null check (kind in ('plate','driver','company')),
          label text not null, search_key text not null, reason text not null,
          added_at timestamptz not null default now(), added_by int not null,
          released_at timestamptz, released_by int
        );
        create unique index if not exists entry_restrictions_active_idx
          on sb_registration.entry_restrictions(kind, search_key) where released_at is null
      `);
      await c.query("commit");
    } catch (e) {
      await c.query("rollback").catch(() => undefined);
      throw e;
    } finally { c.release(); }
  })().catch(err => { ready = undefined; throw err; });
}

export async function blockedKinds(record: RegistrationIdentity): Promise<RestrictionKind[]> {
  const keys = identityKeys(record);
  const canonical = identityKeys({senderCompanyName:catalogName(record.senderCompanyName),
    receiverCompanyName:catalogName(record.receiverCompanyName)});
  for (const item of canonical) if (!keys.some(k=>k[0]===item[0]&&k[1]===item[1])) keys.push(item);
  if (!keys.length) return [];
  await ensureRestrictions();
  const { rows } = await pool.query<{ kind: RestrictionKind }>(`
    select distinct r.kind from sb_registration.entry_restrictions r
    join unnest($1::text[], $2::text[]) as k(kind,search_key) using(kind,search_key)
    where r.released_at is null`, [keys.map(k => k[0]), keys.map(k => k[1])]);
  return rows.map(r => r.kind);
}

// Always re-evaluate resolved directory names when writing, including a
// queued create, even if the advisory form request failed or is out of date.
export async function enforceRestrictions(record: RegistrationIdentity) {
  const kinds = await blockedKinds(record);
  if (kinds.length) {
    const labels = { plate: "Avtomobil", driver: "Sürücü", company: "Şirkət" };
    throw new HttpError(403, kinds.map(k => labels[k] + " qara siyahıdadır.").join(" ") +
      " Qeydiyyat mümkün deyil.", { code: "entry_restricted", blocked: kinds });
  }
}
