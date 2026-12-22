import type { NodePgClient } from "drizzle-orm/node-postgres";
import { HttpError } from "./http-error";
import { restrictionKey } from "./restriction-keys";

type PoolClient = Extract<NodePgClient, { release: unknown }>;
type Actor = { id: number; fullName: string; role: string };
type Alias = { source: string; target: string };
type Catalog = "companies" | "projects";
type Entry = { id: number; name: string; is_active: boolean };
type Ref = { project: boolean; id: number | null; name: string | null };
type Template = { id: number; kind: string; value: string; match_key: string };
type Plan = { target: string; domain: Catalog; items: Entry[]; refs: Ref[] };
type Patch = Ref & { target: string; destination: number | null };
type Counter = { records: number; companies: number; projects: number; templates: number; vehicles: number };
const empty = (): Counter => ({ records: 0, companies: 0, projects: 0, templates: 0, vehicles: 0 });
const tidy = (s: string) => s.normalize("NFC").trim().replace(/\s+/gu, " ");
const key = (s: string) => tidy(s).toLocaleLowerCase("az");
const conflict = (message: string): never => { throw new HttpError(409, message); };

// No fuzzy, punctuation or suffix matching. Resolve distinct spellings here,
// including the exact case rules of the registration template importer, even
// if the server was initialized with a C collation.
function validatedNames(input: Alias[]) {
  const labels = new Map<string, string>();
  for (const { source, target } of input) {
    const canonical = tidy(target);
    if (!canonical || canonical.length > 150 || !key(source) || /[\p{Cc}\p{Cf}]/u.test(canonical))
      throw new HttpError(400, "Ad siyahısında yararsız yazılış var.");
    for (const label of [key(source), key(canonical)]) {
      if (labels.has(label) && labels.get(label) !== canonical)
        conflict("Eyni yazılış üçün fərqli yekun adlar verilib.");
      labels.set(label, canonical);
    }
  }
  return labels;
}

// These optional modules are installed on first use. A reassignment must
// never expose an account's documents to another login, orphan a booking
// or cause an active restriction to stop matching.
async function checkAccess(c: PoolClient, ids: number[], names: string[]) {
  if (!names.length) return;
  const { rows: [tables] } = await c.query(`
    select to_regclass('sb_registration.contractor_accounts') as accounts,
           to_regclass('sb_registration.load_reservations') as bookings,
           to_regclass('sb_registration.entry_restrictions') as restrictions`);
  for (const table of [
    tables.accounts && "contractor_accounts", tables.bookings && "load_reservations",
  ]) {
    if (!table || !ids.length) continue;
    await c.query(`lock table sb_registration.${table} in share mode`);
    if ((await c.query(`select 1 from sb_registration.${table} where company_id=any($1::int[]) limit 1`, [ids])).rowCount)
      conflict("Birləşdiriləcək şirkətə podratçı hesabı və ya rezervasiya bağlıdır. Giriş hüquqlarını yoxlayın.");
  }
  if (tables.restrictions) {
    await c.query("lock table sb_registration.entry_restrictions in share mode");
    const keys = names.map(name => restrictionKey("company", name));
    if ((await c.query(`select 1 from sb_registration.entry_restrictions where kind='company'
      and released_at is null and search_key=any($1::text[]) limit 1`, [keys])).rowCount)
      conflict("Birləşdiriləcək şirkət üçün aktiv qadağa var. Qara siyahını yoxlayın.");
  }
}

// One statement and one version increment per changed ticket, even when
// both parties and the project change. Original Excel cells, deduplication
// signatures, cancellation flags, ticket lines and weights stay untouched.
async function patchTickets(c: PoolClient, patches: Patch[], actor: Actor, preview: boolean) {
  if (!patches.length) return [];
  // Null and empty text share a lookup key. Preserve the actual old value
  // in the reversible field delta. IDs themselves are always positive.
  const unique = new Map(patches.map(p => [JSON.stringify([p.project, p.id, p.name ?? ""]), p]));
  const history = preview ? "" : `,
    recovery as (
      insert into sb_registration.catalog_merge_history(entity, item_id, details)
      select 'records', id, jsonb_build_object('version', version, 'changes', changes) from changed
    )` + (actor.role === "super_admin" ? "" : `,
    journal as (
      insert into public.record_versions(record_id,version,change_type,changed_by_id,changed_by_name,reason,changes)
      select id, version, 'update', $2::int, $3::text, 'Soraqça adlarının birləşdirilməsi', changes from changed
    )`);
  const args: unknown[] = [JSON.stringify([...unique.values()])];
  if (!preview && actor.role !== "super_admin") args.push(actor.id, actor.fullName);
  const result = await c.query<{ targets: string[] }>(`
    with mapping as materialized (
      select project, coalesce(id,0) as old_id, coalesce(name,'') as old_name, target, destination
        from jsonb_to_recordset($1::jsonb) m(project bool,id int,name text,target text,destination int)
    ), edits as materialized (
      select r.id,
        case when s.target is null then r.sender_company_id else s.destination end as sid,
        case when d.target is null then r.receiver_company_id else d.destination end as did,
        case when p.target is null then r.project_id else p.destination end as pid,
        coalesce(s.target,r.sender_company_name) as sender,
        coalesce(d.target,r.receiver_company_name) as receiver,
        coalesce(p.target,r.project_name) as project,
        array_remove(array[s.target,d.target,p.target],null) as targets,
        (select jsonb_agg(jsonb_build_object('field',field,'before',old_value,'after',new_value))
          from (values
            ('senderCompany',r.sender_company_name,s.target,s.target is not null),
            ('receiverCompany',r.receiver_company_name,d.target,d.target is not null),
            ('project',r.project_name,p.target,p.target is not null),
            ('senderCompanyId',r.sender_company_id::text,s.destination::text,s.target is not null),
            ('receiverCompanyId',r.receiver_company_id::text,d.destination::text,d.target is not null),
            ('projectId',r.project_id::text,p.destination::text,p.target is not null)
          ) delta(field, old_value, new_value, matched)
          where matched and old_value is distinct from new_value) as changes
      from public.records r
      left join mapping s on not s.project and s.old_id=coalesce(r.sender_company_id,0)
        and s.old_name=coalesce(r.sender_company_name,'')
      left join mapping d on not d.project and d.old_id=coalesce(r.receiver_company_id,0)
        and d.old_name=coalesce(r.receiver_company_name,'')
      left join mapping p on p.project and p.old_id=coalesce(r.project_id,0)
        and p.old_name=coalesce(r.project_name,'')
      where s.target is not null or d.target is not null or p.target is not null
    ), changed as (
      update public.records r set
        sender_company_id=e.sid, receiver_company_id=e.did, project_id=e.pid,
        sender_company_name=e.sender, receiver_company_name=e.receiver, project_name=e.project,
        version=r.version+1, updated_at=now()
      from edits e where e.id=r.id returning r.id,r.version,e.targets,e.changes
    ) ${history}
    select targets from changed`, args);
  return result.rows;
}

/**
 * Requires a transaction on this single connection. Preview must end with
 * ROLLBACK: the warehouse check needs to see the prospective ticket names.
 * Preview writes no audit rows and allocates no serial numbers.
 */
export async function mergeCatalog(c: PoolClient, actor: Actor, aliases: Alias[], preview = false, keepTemplates = false) {
  const labels = validatedNames(aliases);
  const targets = [...new Set(labels.values())].map(target => ({ target, ...empty() }));
  const counts = new Map(targets.map(t => [t.target, t]));
  const total = empty();
  if (!targets.length) return { ...total, targets };
  function count(target: string, field: keyof Counter, n = 1) {
    total[field] += n;
    counts.get(target)![field] += n;
  }
  // Lock before reading distinct pairs. New/edited rows cannot be silently
  // lost between validation and the set-based update. Readers may continue.
  await c.query(`lock table public.records, public.companies, public.projects, public.vehicles,
    public.registration_templates in share row exclusive mode`);
  const refs = (await c.query<Ref>(`
    select false as project, sender_company_id as id, sender_company_name as name from public.records
    union select false, receiver_company_id, receiver_company_name from public.records
    union select true, project_id, project_name from public.records`)).rows;
  const plans: Plan[] = [];
  for (const domain of ["companies", "projects"] as const) {
    const entries = (await c.query<Entry>(`select id,name,is_active from public.${domain} order by id`)).rows;
    const byId = new Map<number, string>();
    const byTarget = new Map<string, Plan>();
    function plan(target: string) {
      if (!byTarget.has(target)) byTarget.set(target, { domain, target, items: [], refs: [] });
      return byTarget.get(target)!;
    }
    for (const entry of entries) {
      const target = labels.get(key(entry.name));
      if (!target) continue;
      byId.set(entry.id, target);
      plan(target).items.push(entry);
    }
    for (const ref of refs) {
      if (ref.project !== (domain === "projects")) continue;
      const name = key(ref.name ?? "");
      const byName = labels.get(name);
      const catalog = ref.id === null ? undefined : byId.get(ref.id);
      const target = byName ?? catalog;
      if (!target) continue;
      if ((name && byName !== target) || (ref.id !== null && catalog !== target))
        conflict("Qeyddəki ad və soraqça fərqli tərəflərə aiddir. Uyğunsuzluğu yoxlayın.");
      plan(target).refs.push(ref);
    }
    plans.push(...byTarget.values());
  }

  // The Excel operator lists have their own spelling, independent of reporting aliases.
  const templates = keepTemplates || (await c.query("select to_regclass('sb_registration.template_seed_history') as log")).rows[0].log
    ? [] : (await c.query<Template>(`select id,kind,match_key,value from public.registration_templates
    where kind in ('senders','receivers','projects') order by id`)).rows;
  const groups = new Map<string, { target: string; rows: Template[] }>();
  for (const row of templates) {
    const target = labels.get(key(row.value));
    if (!target) continue;
    if (key(row.value) !== key(row.match_key))
      conflict("Şablonun adı ilə axtarış açarı uyğun deyil.");
    const bucket = row.kind + "/" + target;
    if (!groups.has(bucket)) groups.set(bucket, { target, rows: [] });
    groups.get(bucket)!.rows.push(row);
  }
  const affected = new Set<string>();
  const patches: Patch[] = [];
  const audit: { entity: string; item_id: number; details: unknown }[] = [];
  if (!preview) await c.query(`
    create table if not exists sb_registration.catalog_merge_history (
      batch text not null default pg_current_xact_id()::text,
      at timestamptz not null default now(), entity text not null, item_id int not null, details jsonb not null
    )`);
  for (const { domain, target, items, refs } of plans) {
    // Prefer the canonical row, then an existing active ID. Never reactivate
    // a disabled company or create a project solely from a company template.
    const exact = items.find(x => x.name === target);
    const active = items.find(x => x.is_active);
    if (exact && !exact.is_active && active)
      conflict("Yekun ad deaktivdir. Soraqçada onun vəziyyətini yoxlayın.");
    const leader = exact ?? active ?? items[0];
    let destination: number | null = leader?.id ?? null;
    if (!leader) {
      if (!preview) {
        destination = (await c.query<{ id: number }>(`insert into public.${domain}(name,created_by_id)
          values ($1,$2) returning id`, [target, actor.role === "super_admin" ? null : actor.id])).rows[0]!.id;
        audit.push({ entity: domain, item_id: destination, details: { created: target } });
      }
      count(target, domain);
    } else {
      if (leader.name !== target) {
        await c.query(`update public.${domain} set name=$1 where id=$2`, [target, leader.id]);
        audit.push({ entity: domain, item_id: leader.id, details: { before: leader, target } });
        count(target, domain);
      }
      const others = items.filter(x => x.id !== leader.id);
      const retired = others.filter(x => x.is_active);
      if (retired.length) {
        await c.query(`update public.${domain} set is_active=false where id=any($1::int[])`, [retired.map(x => x.id)]);
        for (const item of retired) audit.push({ entity: domain, item_id: item.id, details: { before: item, mergedInto: leader.id } });
        count(target, domain, retired.length);
      }
      if (domain === "companies" && others.length) {
        const moved = await c.query<{ id: number; previous: number }>(`
          with old as materialized (select id, owner_company_id from public.vehicles where owner_company_id=any($1::int[]))
          update public.vehicles v set owner_company_id=$2, updated_at=now() from old
          where v.id=old.id returning v.id, old.owner_company_id as previous`, [others.map(x => x.id), leader.id]);
        for (const row of moved.rows) audit.push({ entity: "vehicles", item_id: row.id, details: { before: row.previous, after: leader.id } });
        count(target, "vehicles", moved.rows.length);
      }
    }
    for (const ref of refs) {
      if (ref.name === target && destination !== null && ref.id === destination) continue;
      patches.push({ ...ref, target, destination });
      if (!ref.project) affected.add(target);
    }
    if (domain === "companies" && (counts.get(target)!.companies || counts.get(target)!.vehicles))
      affected.add(target);
  }

  for (const { target, rows } of groups.values()) {
    const k = key(target);
    const keep = rows.find(x => x.match_key === k) ?? rows[0]!;
    const extra = rows.filter(x => x.id !== keep.id);
    if (!extra.length && keep.value === target && keep.match_key === k) continue;
    if (keep.kind !== "projects") affected.add(target);
    // Templates have no active flag. Save every removed spelling and its
    // original ID in the same transaction before the merge can commit.
    if (extra.length) {
      for (const row of extra) audit.push({ entity: "registration_templates", item_id: row.id, details: { before: row, mergedInto: keep.id } });
      await c.query("delete from public.registration_templates where id=any($1::int[])", [extra.map(x => x.id)]);
      count(target, "templates", extra.length);
    }
    if (keep.value !== target || keep.match_key !== k) {
      await c.query("update public.registration_templates set match_key=$1,value=$2 where id=$3", [k, target, keep.id]);
      audit.push({ entity: "registration_templates", item_id: keep.id, details: { before: keep, target } });
      count(target, "templates");
    }
  }
  const ids = plans.flatMap(p => p.domain === "companies" && affected.has(p.target) ? p.items.map(x => x.id) : []);
  // A restricted spelling may exist only in the blacklist. It would
  // still be rewritten on future registrations after the aliases persist.
  await checkAccess(c, ids, [...labels.keys()]);
  if (!preview && audit.length) {
    await c.query(`insert into sb_registration.catalog_merge_history(entity,item_id,details)
      select entity,item_id,details from jsonb_to_recordset($1::jsonb) m(entity text,item_id int,details jsonb)`, [JSON.stringify(audit)]);
  }
  const updated = await patchTickets(c, patches, actor, preview);
  total.records = updated.length;
  for (const row of updated) {
    for (const target of new Set(row.targets)) counts.get(target)!.records++;
  }
  return { ...total, targets };
}
