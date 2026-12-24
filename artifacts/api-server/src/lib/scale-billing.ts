import { pool } from "@workspace/db";

// Install only from the deployment's DB bootstrap, after ensureRecordProjects.
// Registration can be one data-modifying CTE (including offline uploads), and
// edits can replace extra projects later in their transaction. Deferred hooks
// see the final ticket and commit or roll back with it. No historical scan.
export async function ensureScaleBilling() {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local lock_timeout = '5s'");
    await client.query("select pg_advisory_xact_lock(18710,9136)");
    await client.query(tables);
    await client.query(charges);
    await client.query(hooks);
    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// All money fields are integral qəpik. Replacement prices are new versions;
// editing or restoring a trip always looks up its original rate.
const tables = `
  create table if not exists sb_registration.billing_rules (
    id serial primary key,
    company_id integer not null references public.companies(id),
    project_id integer not null references public.projects(id),
    side text not null check (side in ('sender','receiver')),
    rate integer not null check (rate > 0),
    starts_at timestamptz not null default now(),
    ends_at timestamptz,
    created_by integer not null,
    closed_by integer,
    check ((ends_at is null) = (closed_by is null)),
    check (ends_at >= starts_at)
  );
  create unique index if not exists billing_rules_live
    on sb_registration.billing_rules(company_id,project_id) where ends_at is null;
  create index if not exists billing_rules_history
    on sb_registration.billing_rules(company_id,project_id,side,starts_at);
  create index if not exists billing_rules_project on sb_registration.billing_rules(project_id);

  create table if not exists sb_registration.billing_tickets (
    record_id integer primary key references public.records(id) on delete cascade
  );

  create table if not exists sb_registration.billing_entries (
    id serial primary key,
    kind text not null check (kind in ('opening','payment','charge')),
    company_id integer not null references public.companies(id),
    project_id integer not null references public.projects(id),
    amount bigint not null check (amount > 0),
    day date not null,
    note text not null default '',
    record_id integer references public.records(id) on delete restrict,
    receipt_no text,
    plate_number text,
    actor_id integer,
    voided_at timestamptz,
    void_reason text,
    voided_by integer,
    request_id uuid unique,
    rule_id integer references sb_registration.billing_rules(id),
    created_at timestamptz not null default now(),
    check ((voided_at is null and void_reason is null and voided_by is null)
      or (voided_at is not null and nullif(btrim(void_reason), '') is not null
          and (kind = 'charge' or voided_by is not null))),
    check (case when kind = 'charge' then
        record_id is not null and rule_id is not null and request_id is null
      else record_id is null and rule_id is null and request_id is not null end)
  );
  create unique index if not exists billing_one_charge on sb_registration.billing_entries(record_id,company_id,project_id)
    where kind = 'charge' and voided_at is null;
  create index if not exists billing_company_entries
    on sb_registration.billing_entries(company_id,project_id,day desc,id desc);
  create index if not exists billing_active_balances
    on sb_registration.billing_entries(company_id,project_id) include (kind,amount) where voided_at is null;
  create index if not exists billing_entry_days on sb_registration.billing_entries(day desc,id desc);
  create index if not exists billing_project_entries on sb_registration.billing_entries(project_id);
  create index if not exists billing_record_entries on sb_registration.billing_entries(record_id)
    where record_id is not null;
`;

const charges = `
  create or replace function sb_registration.reconcile_billing(ticket_id integer)
  returns void language plpgsql set search_path = pg_catalog as $$
  declare
    rec public.records%rowtype;
    applicable integer[] := '{}';
    service_day date;
  begin
    if not exists (select from sb_registration.billing_tickets where record_id = ticket_id)
      then return; end if;
    select * into rec from public.records where id = ticket_id for update;
    if not found then return; end if;

    if rec.origin = 'panel' and rec.operation_type = 'scale' and rec.status = 'active'
        and rec.cancelled_at is null and rec.import_session_id is null
        and rec.entry_at <= rec.exit_at and rec.weight_source = 'scale'
        and rec.receipt_no <> '' and rec.gross_reading_id <> rec.tare_reading_id
        and rec.gross_kg < 'Infinity'::float8 and rec.gross_kg >= rec.tare_kg and rec.tare_kg >= 0
        and rec.net_kg::numeric = round(rec.gross_kg::numeric - rec.tare_kg::numeric, 3) then
      service_day := (rec.exit_at at time zone 'Asia/Baku')::date;
      -- The record (including offline capture) fixes the effective price.
      -- Each distinct matching pair earns one fee regardless of how often
      -- that project appears or how many goods or printouts the trip has.
      applicable := array(
        select distinct on (b.company_id,b.project_id) b.id
        from sb_registration.billing_rules b
        where ((b.side = 'sender' and b.company_id = rec.sender_company_id)
            or (b.side = 'receiver' and b.company_id = rec.receiver_company_id))
          and (b.project_id = rec.project_id or exists (
            select from sb_registration.record_projects extra
              where extra.record_id = ticket_id and extra.project_id = b.project_id))
          and b.starts_at <= rec.created_at and (b.ends_at is null or rec.created_at < b.ends_at)
        order by b.company_id,b.project_id,b.starts_at desc,b.id desc);
    end if;

    -- Preserve unchanged charges even when other projects are corrected.
    -- Never alter the original amount or resurrect a voided entry in place.
    update sb_registration.billing_entries
       set voided_at = now(), voided_by = rec.cancelled_by_id,
           void_reason = case when rec.status = 'cancelled' then 'Tərəzi qeydi ləğv edilib'
             else 'Tərəzi qeydinin məlumatları dəyişib' end
     where record_id = ticket_id and kind = 'charge' and voided_at is null
       and (not (rule_id = any(applicable))
         or (day,receipt_no,plate_number) is distinct from (service_day,rec.receipt_no,rec.plate_number));

    insert into sb_registration.billing_entries
      (kind,company_id,project_id,amount,day,record_id,receipt_no,plate_number,actor_id,rule_id)
    select 'charge',b.company_id,b.project_id,b.rate,service_day,ticket_id,
           rec.receipt_no,rec.plate_number,rec.created_by_id,b.id
      from sb_registration.billing_rules b
     where b.id = any(applicable) and not exists (
       select from sb_registration.billing_entries e where e.record_id = ticket_id
         and e.kind = 'charge' and e.voided_at is null and e.rule_id = b.id
     )
     order by b.company_id,b.project_id;
  end
  $$;
`;

const hooks = `
  create or replace function sb_registration.track_billing()
  returns trigger language plpgsql set search_path = pg_catalog as $$
  declare ticket_id integer;
  begin
    if tg_table_name = 'records' then
      ticket_id := new.id;
      -- Eligibility is fixed at insertion, including the role at the time.
      -- Never pick up pre-installation rows on a later unrelated update.
      if tg_op = 'INSERT' then
        if not exists (select from public.users where id = new.created_by_id and role = 'op_1c')
          then return null; end if;
        insert into sb_registration.billing_tickets(record_id) values (ticket_id);
        if new.exit_at is null then return null; end if;
      end if;
    else
      if tg_op = 'UPDATE' and old.record_id <> new.record_id then
        perform sb_registration.reconcile_billing(old.record_id);
      end if;
      ticket_id := case when tg_op = 'DELETE' then old.record_id else new.record_id end;
    end if;
    perform sb_registration.reconcile_billing(ticket_id);
    return null;
  end
  $$;

  create or replace function sb_registration.close_billing_rule()
  returns trigger language plpgsql set search_path = pg_catalog as $$
  begin
    if tg_op = 'UPDATE' and old.ends_at is null and new.ends_at is not null
      and (old.id, old.company_id, old.project_id, old.side, old.rate, old.starts_at, old.created_by)
        = (new.id, new.company_id, new.project_id, new.side, new.rate, new.starts_at, new.created_by)
      then return new; end if;
    raise exception 'Tarifi dəyişmək üçün əvvəlki tarifi bağlayın';
  end
  $$;
  create or replace trigger billing_rule_close before update or delete on sb_registration.billing_rules
    for each row execute function sb_registration.close_billing_rule();

  create or replace function sb_registration.void_billing_entry()
  returns trigger language plpgsql set search_path = pg_catalog as $$
  begin
    if tg_op = 'UPDATE' and old.voided_at is null and new.voided_at is not null
      and (to_jsonb(old) - '{voided_at,voided_by,void_reason}'::text[])
        = (to_jsonb(new) - '{voided_at,voided_by,void_reason}'::text[])
      then return new; end if;
    raise exception 'Maliyyə qeydini dəyişmək üçün əvvəlki əməliyyatı ləğv edin';
  end
  $$;
  create or replace trigger billing_entry_void before update or delete on sb_registration.billing_entries
    for each row execute function sb_registration.void_billing_entry();

  do $ddl$
  begin
    if not exists (select from pg_trigger where tgrelid = 'public.records'::regclass and tgname = 'billing_insert') then
      create constraint trigger billing_insert after insert on public.records
        deferrable initially deferred for each row
        when (new.origin = 'panel' and new.operation_type = 'scale' and new.import_session_id is null)
        execute function sb_registration.track_billing();
    end if;
    if not exists (select from pg_trigger where tgrelid = 'public.records'::regclass and tgname = 'billing_update') then
      create constraint trigger billing_update after update on public.records
        deferrable initially deferred for each row
        when ((old.origin = 'panel' and old.operation_type = 'scale')
            or (new.origin = 'panel' and new.operation_type = 'scale'))
        execute function sb_registration.track_billing();
    end if;
    if not exists (select from pg_trigger where tgrelid = 'sb_registration.record_projects'::regclass
        and tgname = 'billing_extra') then
      create constraint trigger billing_extra after insert or update or delete on sb_registration.record_projects
        deferrable initially deferred for each row execute function sb_registration.track_billing();
    end if;
  end
  $ddl$;
`;
