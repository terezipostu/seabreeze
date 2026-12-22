import { drizzle, type NodePgClient } from "drizzle-orm/node-postgres";
import type { CargoDirection, Direction, User } from "@workspace/db";
import type { Tx } from "./cargo-links";
import { linkCentralWarehouseBatch } from "./cargo-reconcile";
import { automaticCargoDirection } from "./cargo-registration";
import { HttpError } from "./http-error";

type PoolClient = Extract<NodePgClient, { release: unknown }>;
type Actor = Pick<User, "id" | "fullName"> & Partial<Pick<User, "role">>;
type Candidate = {
  id: number;
  direction: Direction | null;
  projectName: string | null;
  senderCompanyName: string | null;
  receiverCompanyName: string | null;
  historical: boolean;
  day: string;
  eventEpoch: string;
  cargo: number | null;
  actual: CargoDirection | null;
  cargoDay: string | null;
  cancelled: boolean | null;
  detached: boolean;
};

// Only correct an import timestamp on a single, unmodified automatic
// header. A manually combined cargo, bot request or act keeps its own date.
// The original ticket, document, link time and journal never change.
async function historicalDates(c: PoolClient, ids: number[], apply: boolean) {
  if (ids.length === 0) return 0;
  const sources = `
    select w.id, coalesce(r.entry_at,r.exit_at,r.operation_date) as event_at
    from public.records r
    join public.warehouse_cargo_records l on l.record_id=r.id
    join public.warehouse_cargo w on w.id=l.cargo_id
    where r.id=any($1::int[]) and r.origin='historical_excel' and r.status <> 'cancelled'
      and w.origin='panel' and w.dispatch_request_id is null and w.status is null
      and w.status_at is null and w.sender is null and w.last_page_at is null
      and w.created_at=r.created_at
      and coalesce(r.entry_at,r.exit_at,r.operation_date) is not null
      and not exists (select from public.warehouse_cargo_records x where x.cargo_id=w.id and x.id<>l.id)
      and not exists (select from public.bot_media b where b.cargo_id=w.id)
      and not exists (select from public.warehouse_cargo_history h where h.cargo_id=w.id
        and (h.action not in ('created','record_linked') or (h.record_id is not null and h.record_id<>r.id)))
  `;
  const result = await c.query(apply
    ? `with fix as (${sources} order by w.id for update of w)
       update public.warehouse_cargo w set created_at=fix.event_at from fix where fix.id=w.id`
    : sources, [ids]);
  return result.rowCount ?? 0;
}

/**
 * Run after canonicalizing catalog names and their record snapshots, on the
 * same checked-out connection and in the caller's transaction. Counters
 * except created and datesFixed describe the situation before repairs.
 */
export async function repairWarehouse(c: PoolClient, actor: Actor, apply: boolean) {
  // LOCK also prevents accidental use of the mutating path in autocommit.
  if (apply) await c.query("lock table public.records in row share mode");
  const { rows } = await c.query<Candidate>(`
    select r.id, r.direction,
      coalesce(nullif(btrim(r.project_name), ''), p.name) as "projectName",
      coalesce(nullif(btrim(r.sender_company_name), ''), s.name) as "senderCompanyName",
      coalesce(nullif(btrim(r.receiver_company_name), ''), d.name) as "receiverCompanyName",
      r.origin='historical_excel' as historical,
      extract(epoch from coalesce(r.entry_at, r.exit_at, r.operation_date, r.created_at))::text as "eventEpoch",
      to_char(coalesce(r.entry_at, r.exit_at, r.operation_date, r.created_at)
        at time zone 'Asia/Baku','YYYY-MM-DD') as day,
      l.cargo_id as cargo, w.direction as actual,
      to_char(w.created_at at time zone 'Asia/Baku','YYYY-MM-DD') as "cargoDay",
      w.status='cancelled' as cancelled, u.record_id is not null as detached
    from public.records r
    left join public.projects p on p.id=r.project_id
    left join public.companies s on s.id=r.sender_company_id
    left join public.companies d on d.id=r.receiver_company_id
    left join public.warehouse_cargo_records l on l.record_id=r.id
    left join public.warehouse_cargo w on w.id=l.cargo_id
    left join (select distinct record_id from public.warehouse_cargo_history
               where action='record_unlinked') u on u.record_id=r.id
    where r.status <> 'cancelled' and (
      r.project_name ilike '%anbar%' or p.name ilike '%anbar%'
      or r.sender_company_name ilike '%anbar%' or s.name ilike '%anbar%'
      or r.receiver_company_name ilike '%anbar%' or d.name ilike '%anbar%')
    order by r.id ${apply ? "for update of r" : ""}
  `);
  const report = {
    eligible: 0, linked: 0, missing: 0, created: 0, unlinked: 0,
    directionMismatch: 0, cancelledCargo: 0,
    historical: 0, historicalMissing: 0, historicalDateMismatch: 0, dateFixable: 0, datesFixed: 0,
    earliest: null as string | null, latest: null as string | null,
  };
  const missing: Candidate[] = [];
  const dateCandidates: number[] = [];
  for (const row of rows) {
    // ILIKE is only a prefilter. Use the same exact match and direction
    // precedence as registration, offline delivery and the Excel importer.
    const expected = automaticCargoDirection(row);
    if (!expected) continue;
    report.eligible++;
    if (row.historical) report.historical++;
    if (!report.earliest || row.day < report.earliest) report.earliest = row.day;
    if (!report.latest || row.day > report.latest) report.latest = row.day;
    if (row.cargo !== null) {
      report.linked++;
      // Explicit assignments, bot requests and cancelled cargo must never
      // be silently reassigned. Let an administrator review discrepancies.
      if (row.actual !== expected) report.directionMismatch++;
      if (row.cancelled) report.cancelledCargo++;
      if (row.historical && row.cargoDay !== row.day) {
        report.historicalDateMismatch++;
        if (row.actual === expected && !row.cancelled && !row.detached) dateCandidates.push(row.id);
      }
    } else if (row.detached) {
      report.unlinked++;
    } else {
      missing.push(row);
      report.missing++;
      if (row.historical) report.historicalMissing++;
    }
  }
  report.dateFixable = await historicalDates(c, dateCandidates, apply);
  if (apply) report.datesFixed = report.dateFixable;
  if (!apply || !missing.length) return report;
  // Bind Drizzle to the already open pg transaction. Its batch writer uses
  // only execute(), the shared numbering lock and the original ticket date.
  const tx: Pick<Tx, "execute"> = drizzle(c);
  report.created = await linkCentralWarehouseBatch(tx as Tx, missing, {
    role: actor.role ?? "admin", fullName: actor.fullName,
  });
  // Reuse the locked tickets. Rejoining the entire archive here can force
  // a scan per link before PostgreSQL has statistics for the new cargo.
  const { rows: linked } = await c.query<{ id: number; direction: CargoDirection; epoch: string }>(`
    select l.record_id as id, w.direction, extract(epoch from w.created_at)::text as epoch
    from public.warehouse_cargo_records l
    join public.warehouse_cargo w on w.id=l.cargo_id
    where l.record_id=any($1::int[]) and w.origin='panel'
      and w.status is null and w.dispatch_request_id is null
  `, [missing.map(row => row.id)]);
  const byRecord = new Map(linked.map(row => [row.id, row]));
  if (report.created !== report.missing || linked.length !== report.missing || missing.some(row => {
    const cargo = byRecord.get(row.id);
    return !cargo || cargo.direction !== automaticCargoDirection(row) || cargo.epoch !== row.eventEpoch;
  }))
    throw new HttpError(409, "Mərkəzi Anbar bağlantıları dəyişib. Yenidən yoxlayın.");
  return report;
}
