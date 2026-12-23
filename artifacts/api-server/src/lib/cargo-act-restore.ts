import type { NodePgClient } from "drizzle-orm/node-postgres";

type Client = Extract<NodePgClient, { release: unknown }>;

// The lookup, undo, v2 correction and v2 completion marker belong to ONE
// caller-owned transaction. No permissions or target inferred from a URL.
async function firstStageRun(c: Client): Promise<boolean> {
  const [check] = (await c.query(`select current_database()='seabreeze_stage' and
    session_user=current_user and current_user='sbstage' and current_setting('port')='55458'
    and current_setting('listen_addresses')='' and inet_server_addr() is null
    and current_setting('server_version_num')::int/10000=17 and not pg_is_in_recovery()
    and exists (select from pg_namespace where nspname='sb_registration' and nspowner=current_user::regrole)
    as allowed`)).rows;
  if (!check?.allowed) throw new Error("CARGO_RESTORE_SCOPE");
  await c.query(`lock table public.records, public.record_lines, public.products,
    sb_registration.cargo_act_repair, sb_registration.cargo_act_changes in share row exclusive mode`);
  return !!(await c.query(`select 1 from sb_registration.cargo_act_repair
    where key='v1' and not exists (select from sb_registration.cargo_act_repair where key='v2')`)).rows.length;
}

/**
 * Only undo a v1 change when the line identities, values, order, note and
 * optimistic version all still match its saved outcome. Renaming the ledger
 * also protects skipped rows from v2's final snapshot refresh.
 */
export async function restoreFirstGoods(c: Client): Promise<{ restored: number; skipped: number[] }> {
  if (!await firstStageRun(c)) return { restored: 0, skipped: [] };
  const existing = (await c.query(`select h.id, a.id is not null as restored
    from sb_registration.cargo_act_changes h left join sb_registration.cargo_act_changes a
      on a.entity='goods_v1_restore' and a.id=h.id where h.entity='goods_v1' order by h.id`)).rows;
  if (existing.length) return { restored: 0, skipped: existing.filter(r => !r.restored).map(r => r.id) };

  const examined = (await c.query<{ id: number; eligible: boolean }>(`
    select h.id, (
      r.status <> 'cancelled' and r.version=(h.previous->>'version')::int+1
      and h.previous ? 'note' and jsonb_array_length(h.previous->'lines')>0
      and h.replacement=jsonb_build_object('version',r.version,'note',r.note,'lines',
        (select jsonb_agg(to_jsonb(l) order by l.sort_order,l.id) from public.record_lines l where l.record_id=r.id))
      and (select count(distinct (p->>'id')::int) from jsonb_array_elements(h.previous->'lines') p)
           = jsonb_array_length(h.previous->'lines')
      and not exists (
        select from jsonb_array_elements(h.previous->'lines') as old(item)
        cross join lateral jsonb_populate_record(null::public.record_lines,old.item) as src
        left join public.record_lines l on l.id=src.id and l.record_id=r.id
        where old.item is distinct from to_jsonb(src) or src.record_id is distinct from r.id or l.id is null
          or src.document_weight_kg is distinct from l.document_weight_kg
          or (src.product_id is not null and not exists(select from public.products p where p.id=src.product_id))
      )
      and not exists (
        select from public.record_lines l where l.record_id=r.id and l.document_weight_kg is not null
        and not exists(select from jsonb_array_elements(h.previous->'lines') p where (p->>'id')::int=l.id)
      )
    ) as eligible
    from sb_registration.cargo_act_changes h left join public.records r on r.id=h.id
    where h.entity='goods' order by h.id`)).rows;
  const ids = examined.filter(r => r.eligible === true).map(r => r.id);
  const skipped = examined.filter(r => r.eligible !== true).map(r => r.id);

  if (ids.length) {
    // The old and current lines have identical PKs for the original entries.
    // A removed ID must be present in this exact replacement, not in the
    // original, on the same ticket, and have no document weight.
    const [counts] = (await c.query(`with candidates as materialized (
      select id, previous, replacement from sb_registration.cargo_act_changes where entity='goods' and id=any($1::int[])
    ), original as materialized (
      select l.* from candidates e cross join lateral jsonb_populate_recordset(null::public.record_lines,e.previous->'lines') l
    ), additions as (
      select e.id as record_id,(item->>'id')::int as id from candidates e
      cross join lateral jsonb_array_elements(e.replacement->'lines') item
      where not exists (select 1 from original x where x.record_id=e.id and x.id=(item->>'id')::int)
    ), removed as (
      delete from public.record_lines l using additions a
      where l.id=a.id and l.record_id=a.record_id and l.document_weight_kg is null returning 1
    ), restored as (
      update public.record_lines l set product_id=o.product_id,product_name=o.product_name,
        quantity=o.quantity,unit=o.unit,unit_text=o.unit_text,sort_order=o.sort_order
      from original o where l.id=o.id and l.record_id=o.record_id returning 1
    ), bumped as (
      update public.records r set note=e.previous->>'note',version=r.version+1,updated_at=now()
      from candidates e where e.id=r.id and r.version=(e.replacement->>'version')::int
        and r.note is not distinct from (e.replacement->>'note') returning r.id
    ) select (select count(*)::int from bumped) as records,
      (select count(*) from removed)=(select count(*) from additions) as removed,
      (select count(*) from restored)=(select count(*) from original) as restored`, [ids])).rows;
    if (!counts?.restored || !counts.removed || counts.records !== ids.length) throw new Error("CARGO_RESTORE_COUNT");

    const confirmed = (await c.query(`with verified as (
      insert into sb_registration.cargo_act_changes(entity,id,previous,replacement)
      select 'goods_v1_restore',h.id,h.replacement,jsonb_set(h.previous,'{version}',to_jsonb(r.version))
      from sb_registration.cargo_act_changes h join public.records r on r.id=h.id
      where h.entity='goods' and h.id=any($1::int[]) and r.version=(h.replacement->>'version')::int+1
        and r.note is not distinct from (h.previous->>'note')
        and h.previous->'lines'=(select jsonb_agg(to_jsonb(l) order by l.sort_order,l.id)
          from public.record_lines l where l.record_id=h.id)
      returning id
    ) select id from verified`, [ids])).rows;
    if (confirmed.length !== ids.length) throw new Error("CARGO_RESTORE_VERIFY");
  }
  await c.query("update sb_registration.cargo_act_changes set entity='goods_v1' where entity='goods'");
  return { restored: ids.length, skipped };
}

/** Called after v2 has had an opportunity to reuse the same product IDs.
 * V1 stored only the new id/name. Reconstruct its initial default unit by
 * the original rule (unanimous non-null units only). Never delete catalog entries. */
export async function retireFirstGoodsProducts(c: Client): Promise<number> {
  if (!await firstStageRun(c)) return 0;
  await c.query("lock table public.registration_templates in share mode");
  const retired = (await c.query(`with uses_v1 as materialized (
    select (i->>'product_id')::int as pid, i->>'unit' as unit, restored.id is not null as undone
    from sb_registration.cargo_act_changes h
    left join sb_registration.cargo_act_changes restored on restored.entity='goods_v1_restore' and restored.id=h.id
    cross join lateral jsonb_array_elements(h.replacement->'lines') i where h.entity='goods_v1'
  ), expected as (
    select pid, case when count(*)=count(unit) and count(distinct unit)=1 then min(unit) end as default_unit
    from uses_v1 where pid is not null group by pid having bool_and(undone)
  ), changed as (
    update public.products p set is_active=false
    from sb_registration.cargo_act_changes h, sb_registration.cargo_act_repair b, expected e
    where h.entity='product' and h.id=p.id and h.previous is null and b.key='v1'
      and h.replacement=jsonb_build_object('id',p.id,'name',p.name)
      and e.pid=p.id and p.default_unit::text is not distinct from e.default_unit
      and p.created_at=b.applied_at and p.created_by_id is null and p.is_active
      and not exists(select from public.record_lines l where l.product_id=p.id)
      and not exists(select from public.record_lines l where lower(l.product_name)=lower(p.name))
      and not exists(select from public.registration_templates t where t.kind='products' and lower(t.value)=lower(p.name))
      and not exists(select from pg_constraint k where k.contype='f' and k.confrelid='public.products'::regclass
                     and k.conrelid <> 'public.record_lines'::regclass)
    returning p.id,p.name,p.default_unit
  ), logged as (
    insert into sb_registration.cargo_act_changes(entity,id,previous,replacement)
    select 'product_retired_v1',x.id,to_jsonb(x)||'{"is_active":true}'::jsonb,
      to_jsonb(x)||'{"is_active":false}'::jsonb from changed x returning id
  ) select id from logged`)).rows;
  return retired.length;
}
