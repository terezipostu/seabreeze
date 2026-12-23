import { restoreFirstGoods, retireFirstGoodsProducts } from "./cargo-act-restore";
import type { NodePgClient } from "drizzle-orm/node-postgres";
import { pool, type Unit } from "@workspace/db";
import { archiveGoods } from "./warehouse-archive";
import { POST_REGISTER_SHA } from "./imports/post-register";
import { FIELD_MAX } from "./field-limits";
import { goodsKey, splitCargoGoods, type CargoGoods } from "./cargo-goods";

type Client = Extract<NodePgClient, { release: unknown }>;
type Review = { kind: "cargo" | "line"; id: number; recordId?: number; reason: string };
type Stored = CargoGoods & {
  sheetRow: number | null;
  id: number; recordId: number; note: string | null; version: number;
  productId: number | null; weight: number | null; order: number; operation: string;
};
type Edit = { id: number; version: number; note: string | null; lines: (CargoGoods & { id: number | null; productId: number | null })[] };
type Product = { id: number; name: string; active: boolean };
const conflict = (): never => { throw new Error("CARGO_REPAIR_CONFLICT"); };

async function repairLines(c: Client, reviews: Review[], skippedIds: number[] = []) {
  const catalog = (await c.query<Product>("select id,name,is_active as active from public.products")).rows;
  const names = new Map<string,Product|null>();
  const ids = new Map<number,string>();
  const exact = new Map(catalog.map(p => [p.name,p]));
  // Exact spelling takes precedence over a case-insensitive collision.
  const lookup = (name: string) => {
    const match = exact.get(name) ?? names.get(goodsKey(name));
    return match?.active === false ? null : match;
  };
  for (const p of catalog) {
    const k = goodsKey(p.name);
    names.set(k, names.has(k) || !p.active ? null : p);
    ids.set(p.id, k);
  }
  // The original record lines are the canonical source in BOTH departments.
  // Never find a cargo from a plate, copied product string, or document number.
  const lines = (await c.query<Stored>(`
    select l.id,l.record_id as "recordId",l.product_id as "productId",l.product_name as name,
      case when r.origin='historical_excel' and r.import_session_id in
        (select session_id from public.import_files where sha256=$1) then r.import_row_no end as "sheetRow",
      l.quantity,l.unit,l.unit_text as "unitText",l.document_weight_kg as weight,
      l.sort_order as "order",r.note,r.version,r.operation_type as operation
    from public.warehouse_cargo_records x
    join public.records r on r.id=x.record_id
    join public.record_lines l on l.record_id=r.id
    where r.status <> 'cancelled'
    order by r.id,l.sort_order,l.id`, [POST_REGISTER_SHA])).rows;
  const groups = new Map<number, Stored[]>();
  for (const l of lines) {
    let group = groups.get(l.recordId);
    if (!group) groups.set(l.recordId, group = []);
    group.push(l);
  }
  const edits: Edit[] = [];
  let goodsChanged = 0, goodsAdded = 0, totalsPreserved = 0;
  const missing = new Map<string, { name: string; unit: Unit | null }>();
  for (const [id, group] of groups) {
    if (skippedIds.includes(id)) {
      reviews.push({kind:"line", id:group[0]!.id, recordId:id, reason:"changed_source"});
      continue;
    }
    // This source wrapped the quantity onto the next line. Accept only the
    // original neighbouring pair, with both catalog references still intact.
    const pair = group.filter(l => {
      if (l.sheetRow !== 623 || l.weight !== null || l.operation === "machinery" ||
          (l.productId !== null && ids.get(l.productId) !== goodsKey(l.name))) return false;
      const plan = archiveGoods(l, true);
      return plan && "parts" in plan && !plan.parts.some(p => lookup(p.name) === null);
    });
    const adjacent = pair.length === 2 && pair[0]!.quantity === 1.5 && pair[1]!.quantity === 50 &&
      group.indexOf(pair[1]!) === group.indexOf(pair[0]!) + 1;
    const edit: Edit = { id, version: group[0]!.version, note: group[0]!.note, lines: [] };
    let changed = false;
    for (const l of group) {
      const assessed = archiveGoods(l,adjacent);
      const next = assessed === undefined ? splitCargoGoods(l, n => !!lookup(n)) : assessed;
      const issue = !next ? null : "review" in next ? next.review :
        l.operation === "machinery" && (next.parts.length > 1 || next.parts[0]?.unit !== "pcs") ? "machinery_rule" :
        next.parts.length > 1 && l.weight !== null ? "line_weight" :
        l.productId !== null && ids.get(l.productId) !== goodsKey(l.name) ? "linked_product" :
        next.parts.some(p => lookup(p.name) === null) ? "ambiguous_product" : null;
      const note = next && "note" in next && next.note ?
        [edit.note, next.note].filter(Boolean).join("\n") : edit.note;
      const tooLong = note && note !== edit.note && note.length > FIELD_MAX.note;
      if (!next || "review" in next || issue || tooLong) {
        if (issue || tooLong) reviews.push({ kind: "line", id: l.id, recordId: id, reason: issue || "note_limit" });
        edit.lines.push({ id: l.id, productId: l.productId, name: l.name, quantity: l.quantity, unit: l.unit, unitText: l.unitText });
        continue;
      }
      changed = true;
      if (assessed && "flag" in assessed && assessed.flag)
        reviews.push({kind:"line", id:l.id, recordId:id, reason:assessed.flag});
      goodsChanged++;
      goodsAdded += next.parts.length - 1;
      if (note !== edit.note && next.note?.startsWith("Ümumi miqdar")) totalsPreserved++;
      edit.note = note;
      for (const [i, p] of next.parts.entries()) {
        const k = goodsKey(p.name);
        if (!names.has(k)) {
          const known = missing.get(k);
          if (!known) missing.set(k, { name: p.name, unit: p.unit });
          else if (known.unit !== p.unit) known.unit = null;
        }
        edit.lines.push({ ...p, id: i === 0 ? l.id : null, productId: lookup(p.name)?.id ?? null });
      }
    }
    if (changed) edits.push(edit);
  }
  // Avoid changing existing products, even when a combined spelling is now unused.
  if (missing.size) {
    const created = (await c.query<Product>(`
      with added as (
        insert into public.products(name,default_unit)
        select name,unit from jsonb_to_recordset($1::jsonb) as m(name text,unit public.unit)
        order by name returning id,name
      ), logged as (
        insert into sb_registration.cargo_act_changes(entity,id,previous,replacement)
        select 'product',id,null,to_jsonb(a) from added a
      ) select * from added`, [JSON.stringify([...missing.values()])])).rows;
    if (created.length !== missing.size) conflict();
    const createdIds = new Map(created.map(p => [goodsKey(p.name), p.id]));
    for (const edit of edits) for (const l of edit.lines) {
      if (l.productId === null && missing.has(goodsKey(l.name)) &&
          (l.id === null || groups.get(edit.id)!.find(original => original.id === l.id)?.name !== l.name)) {
        l.productId = createdIds.get(goodsKey(l.name)) ?? conflict();
      }
    }
  }
  if (edits.length) {
    const json = JSON.stringify(edits);
    const [counts] = (await c.query(`
      with edits as materialized (
        select * from jsonb_to_recordset($1::jsonb) as t(id int,version int,note text,lines jsonb)
      ), items as materialized (
        select e.id as rid, v.id,v."productId" as pid,v.name,v.quantity,v.unit,v."unitText" as label,(o-1)::int as pos
        from edits e cross join lateral jsonb_array_elements(e.lines) with ordinality a(item,o)
        cross join lateral jsonb_to_record(item) as v(id int,"productId" int,name text,quantity float8,unit public.unit,"unitText" text)
      ), saved as (
        insert into sb_registration.cargo_act_changes(entity,id,previous,replacement)
        select 'goods',r.id,jsonb_build_object('version',r.version,'note',r.note,'lines',
          (select jsonb_agg(to_jsonb(l) order by l.sort_order,l.id) from public.record_lines l where l.record_id=r.id)),to_jsonb(e)
        from edits e join public.records r on r.id=e.id returning 1
      ), existing as (
        update public.record_lines l set product_name=i.name,product_id=i.pid,quantity=i.quantity,unit=i.unit,
             unit_text=i.label,sort_order=i.pos from items i where l.id=i.id and l.record_id=i.rid returning 1
      ), new_lines as (
        insert into public.record_lines(record_id,product_id,product_name,quantity,unit,unit_text,sort_order)
        select rid,pid,name,quantity,unit,label,pos from items where id is null order by rid,pos returning 1
      ), bumped as (
        update public.records r set note=e.note, version=r.version+1, updated_at=now()
        from edits e where r.id=e.id and r.version=e.version and r.status <> 'cancelled' returning 1
      ) select (select count(*)::int from existing) as changed, (select count(*)::int from new_lines) as added,
        (select count(*)::int from bumped) as bumped, (select count(*)::int from saved) as saved`, [json])).rows;
    if (!counts || counts.bumped !== edits.length || counts.saved !== edits.length || counts.added !== goodsAdded ||
      counts.changed + counts.added !== edits.reduce((n, edit) => n + edit.lines.length, 0)) conflict();
    await c.query(`update sb_registration.cargo_act_changes h set replacement=jsonb_build_object(
      'version',r.version,'note',r.note,'lines',(select jsonb_agg(to_jsonb(l) order by l.sort_order,l.id)
        from public.record_lines l where l.record_id=r.id))
      from public.records r where h.entity='goods' and h.id=r.id`);
  }
  return { goodsExamined: lines.length, goodsChanged, goodsAdded, totalsPreserved, goodsRecords: edits.length };
}

async function repairDirections(c: Client, reviews: Review[]) {
  // Change only the direction discriminator. Never touch signatures, raw
  // WhatsApp text, the PDF, the approval trail, or the source Excel rows.
  const [counts] = (await c.query(`
    with acts as (
      update public.records set direction='out',version=version+1,updated_at=now()
      where operation_type='release_act' and direction='in' returning id,version
    ), bots as (
      update public.bot_requests set kind='exit'
      where request_type in ('release_act','leadership_act') and kind='entry' returning id
    ), saved as (
      insert into sb_registration.cargo_act_changes(entity,id,previous,replacement)
      select 'direction',id,jsonb_build_object('direction','in','version',version-1),
             jsonb_build_object('direction','out','version',version) from acts
      union all select 'bot',id,'{"kind":"entry"}'::jsonb,'{"kind":"exit"}'::jsonb from bots returning 1
    ) select (select count(*)::int from acts) as records, (select count(*)::int from bots) as bot`)).rows;
  const candidates = (await c.query<{ id:number; mixed:boolean }>(`
    select w.id,exists(select from public.warehouse_cargo_records x join public.records r on r.id=x.record_id
      where x.cargo_id=w.id and r.status <> 'cancelled' and r.direction is distinct from 'out') as mixed
    from public.warehouse_cargo w
    where w.direction is distinct from 'outgoing' and (
      exists(select from public.bot_requests b where b.id=w.dispatch_request_id and
        b.request_type in ('release_act','leadership_act') and b.kind='exit')
      or exists(select from public.warehouse_cargo_records l join public.records r on r.id=l.record_id
        where l.cargo_id=w.id and r.operation_type='release_act' and r.direction='out' and r.status <> 'cancelled')
    ) order by w.id`)).rows;
  const safe: number[] = [];
  for (const w of candidates) {
    if (w.mixed) reviews.push({ kind:"cargo", id:w.id, reason:"mixed_directions" });
    else safe.push(w.id);
  }
  if (safe.length) {
    const changed = (await c.query(`
      with saved as (
        insert into sb_registration.cargo_act_changes(entity,id,previous,replacement)
        select 'cargo',id,jsonb_build_object('direction',direction),'{"direction":"outgoing"}'::jsonb
        from public.warehouse_cargo where id=any($1::int[]) returning id
      ), changed as (
        update public.warehouse_cargo w set direction='outgoing' from saved s where w.id=s.id returning w.id
      ), logged as (
        insert into public.warehouse_cargo_history(cargo_id,action,actor_name,direction)
        select id,'direction_set','Sistem','outgoing' from changed returning cargo_id
      ) select * from logged`, [safe])).rows;
    if (changed.length !== safe.length) conflict();
  }
  return { recordsChanged: counts!.records as number, botChanged: counts!.bot as number, cargoChanged: safe.length };
}

export async function repairCargoActs(scope: "stage" | "live") {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local statement_timeout='85s'; set local lock_timeout='5s'; set local idle_in_transaction_session_timeout='60s'");
    const [env] = (await c.query(`select current_database() as db,current_user as owner,
      session_user=current_user and inet_server_addr() is null and current_setting('server_version_num')::int/10000=17
        and not pg_is_in_recovery() as local,current_setting('port') as port,current_setting('listen_addresses') as listen,
      exists(select from pg_namespace where nspname='sb_registration' and nspowner=current_user::regrole) as owned`)).rows;
    if (scope !== "stage" || !env?.local || !env.owned || env.listen !== "" ||
        env.db !== "seabreeze_stage" || env.owner !== "sbstage" || env.port !== "55458") throw new Error("CARGO_REPAIR_SCOPE");
    await c.query("select pg_advisory_xact_lock(760056)");
    await c.query(`create table if not exists sb_registration.cargo_act_repair (
      key text primary key, applied_at timestamptz not null default now(), summary jsonb not null, reviews jsonb not null)`);
    const already = (await c.query("select summary from sb_registration.cargo_act_repair where key='v2'")).rows[0];
    if (already) {
      await c.query("commit");
      return already.summary;
    }
    await c.query("lock table public.import_sessions in share mode");
    if ((await c.query("select 1 from public.import_sessions where status='running' limit 1")).rows.length) throw new Error("CARGO_REPAIR_IMPORT_BUSY");
    await c.query("select pg_advisory_xact_lock(760033)");
    await c.query(`lock table public.records,public.record_lines,public.products,public.bot_requests,
      public.warehouse_cargo,public.warehouse_cargo_records,public.warehouse_cargo_history in share row exclusive mode`);
    await c.query(`create table if not exists sb_registration.cargo_act_changes (
      entity text not null, id int not null, previous jsonb, replacement jsonb not null, primary key(entity,id))`);
    const first = await restoreFirstGoods(c);
    const reviews: Review[] = [];
    const directions = await repairDirections(c, reviews);
    const goods = await repairLines(c, reviews, first.skipped);
    await retireFirstGoodsProducts(c);
    const summary = { restored: first.restored, ...directions, ...goods, review: reviews.length };
    await c.query("insert into sb_registration.cargo_act_repair(key,summary,reviews) values ('v2',$1::jsonb,$2::jsonb)",
      [JSON.stringify(summary),JSON.stringify(reviews)]);
    await c.query("commit");
    return summary;
  } catch (err) {
    await c.query("rollback").catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}
