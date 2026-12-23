import { extraProjectRows, type ExtraProject } from "./record-projects";
import { and, asc, eq, ilike, isNull, ne, or, sql } from "drizzle-orm";
import {
  db, recordsTable as records, warehouseCargoRecordsTable as links,
  type RecordRow, type User,
} from "@workspace/db";
import { automaticCargoDirection } from "./cargo-registration";
import { addCargoHistory, nextCargoNumber, type Tx } from "./cargo-links";
import { HttpError } from "./http-error";

// Use the exact same name matching as online and offline registration. A truck,
// a document number, the goods and free text can never establish a match.
type WarehouseSource = Parameters<typeof automaticCargoDirection>[0] & { id: number };

/**
 * The importer owns freshly inserted rows, edits hold their row lock, and
 * backfill selects FOR UPDATE. Allocate all numbers under the same lock as
 * newCargoWrites and the bot. Re-check links in a fresh statement after the
 * lock, then write headers, links and history together. Never copy a weight
 * or a document: the warehouse always reads the original ticket and lines.
 */
export async function linkCentralWarehouseBatch(
  tx: Tx, rows: WarehouseSource[], actor: Pick<User, "role" | "fullName"> | null,
): Promise<number> {
  const matches = rows.flatMap(r => {
    const direction = automaticCargoDirection(r);
    return direction ? [{ id: r.id, direction }] : [];
  });
  if (!matches.length) return 0;
  const first = await nextCargoNumber(tx);
  const visible = actor?.role !== "super_admin";
  const name = visible ? actor?.fullName ?? "Sistem" : null;
  const { rows: [result] } = await tx.execute<{ n: number }>(sql`
    with candidates as (
      select r.id, m.direction, coalesce(r.entry_at, r.exit_at, r.operation_date, r.created_at) as event_at
      from jsonb_to_recordset(${JSON.stringify(matches)}::jsonb) as m(id int, direction text)
      join records r on r.id=m.id
      where r.status <> 'cancelled'
        and not exists (select from warehouse_cargo_records l where l.record_id=r.id)
        and not exists (select from warehouse_cargo_history h where h.record_id=r.id and h.action='record_unlinked')
    ), numbered as materialized (
      select *, (${first}::int + row_number() over (order by event_at, id) - 1)::int as number from candidates
    ), created as (
      insert into warehouse_cargo (number, direction, origin, opened_by_name, created_at)
      select number, direction, 'panel', ${name}::text, event_at from numbered order by number
      returning id, number, direction
    ), linked as (
      insert into warehouse_cargo_records (cargo_id, record_id, linked_by_name)
      select c.id, n.id, ${name}::text from created c join numbered n using (number)
      returning cargo_id, record_id
    ), journal as (
      insert into warehouse_cargo_history (cargo_id, action, actor_name, record_id, direction)
      select l.cargo_id, a.action, ${name}::text,
        case when a.action='record_linked' then l.record_id end,
        case when a.action='created' then c.direction end
      from linked l join created c on c.id=l.cargo_id
      cross join (values ('created', 1), ('record_linked', 2)) a(action, ord)
      where ${visible}::boolean order by c.number, a.ord
    ) select count(*)::int as n from linked
  `);
  return result!.n;
}

/** An edit/restore may identify a previously unassigned warehouse ticket.
 * An existing link, including an explicit act, is never reassigned here. */
export async function reconcileEditedWarehouseRecord(tx: Tx, row: RecordRow, before: RecordRow, actor: User, extraProjects?: ExtraProject[]) {
  if (row.status === "cancelled") return;
  // Restores have no submitted project list. Read the retained links in the same transaction.
  const projects = extraProjects ?? (await tx.select({ extras: extraProjectRows }).from(records)
    .where(eq(records.id, row.id)))[0]?.extras ?? [];
  const source = { ...row, extraProjects: projects };
  const automatic = automaticCargoDirection(source);
  const desired = automatic ?? (row.direction === "out" ? "outgoing" : row.direction === "in" ? "incoming" : null);
  if (desired && (before.status === "cancelled" || before.operationType !== row.operationType ||
      before.direction !== row.direction || (automatic && automatic !== automaticCargoDirection(before)))) {
    // A conversion and its warehouse direction switch atomically. checkLinkedDispatch
    // protects approved exits. Never rewrite another ticket on a mixed load.
    await tx.execute(sql`select pg_advisory_xact_lock(760033)`);
    const { rows: [cargo] } = await tx.execute<{ id: number; mixed: boolean }>(sql`
      select w.id, (w.dispatch_request_id is not null and ${desired}::text <> 'outgoing') or exists (
        select from warehouse_cargo_records x join records r on r.id=x.record_id
        where x.cargo_id=w.id and r.id<>${row.id} and r.status <> 'cancelled'
          and r.direction::text is distinct from ${desired === "outgoing" ? "out" : "in"}::text
      ) as mixed
      from warehouse_cargo w join warehouse_cargo_records l on l.cargo_id=w.id
      where l.record_id=${row.id} and w.direction is distinct from ${desired}::text for update of w`);
    if (cargo?.mixed) throw new HttpError(409, "Bu yükə başqa istiqamətli qeydlər bağlıdır. Əvvəlcə Mərkəzi Anbarda əlaqələri yoxlayın.");
    if (cargo) {
      await tx.execute(sql`update warehouse_cargo set direction=${desired} where id=${cargo.id}`);
      await addCargoHistory(tx, cargo.id, "direction_set", actor, { direction: desired });
    }
  }
  if (!automatic) return;
  if (!projects.length && before.status !== "cancelled" && row.projectName === before.projectName &&
      row.direction === before.direction && row.operationType === before.operationType &&
      row.senderCompanyName === before.senderCompanyName && row.receiverCompanyName === before.receiverCompanyName) return;
  await linkCentralWarehouseBatch(tx, [source], actor);
}

/** Candidates must stay locked until linkCentralWarehouseBatch is finished. */
export function unassignedWarehouseRows(tx: Tx) {
  return tx.select({
    id: records.id, direction: records.direction, projectName: records.projectName, extraProjects: extraProjectRows,
    senderCompanyName: records.senderCompanyName, receiverCompanyName: records.receiverCompanyName,
  }).from(records).leftJoin(links, eq(links.recordId, records.id))
    .where(and(isNull(links.id), ne(records.status, "cancelled"),
      or(ilike(records.projectName, "%anbar%"), ilike(records.senderCompanyName, "%anbar%"),
        ilike(records.receiverCompanyName, "%anbar%"),
        sql`exists (select 1 from sb_registration.record_projects rp join public.projects p on p.id=rp.project_id
          where rp.record_id=records.id and p.name ilike '%anbar%')`)))
    .orderBy(asc(records.id)).for("update", { of: records });
}

/** Called only after the private staging DB check. Repeated starts cannot
 * double-link records or revive manually detached tickets with a history.
 * ILIKE merely filters down the input; exact matching is always done in JS. */
export async function reconcileStagingWarehouse() {
  if (process.env.PUBLIC_APP_URL !== "https://test.sbconstruction.az") return { linked: 0 };
  return db.transaction(async tx => {
    const { rows: [check] } = await tx.execute<{ allowed: boolean }>(sql`
      select current_database()='seabreeze_stage' and current_user='sbstage' and session_user=current_user
        and current_setting('port')='55458' and inet_server_addr() is null
        and current_setting('listen_addresses')='' as allowed
    `);
    if (!check?.allowed) throw new Error("STAGE_WAREHOUSE_DATABASE");
    const candidates = await unassignedWarehouseRows(tx);
    return { linked: await linkCentralWarehouseBatch(tx, candidates, null) };
  });
}
