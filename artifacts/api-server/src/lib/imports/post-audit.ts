import { db, type ImportStatus } from "@workspace/db";
import { constructionNumbers } from "@workspace/scale";
import { sql, type SQL } from "drizzle-orm";
import { HttpError } from "../http-error";
import { POST_REGISTER_COUNT, POST_REGISTER_FLAG, POST_REGISTER_SHA } from "./post-register";
import { verifyPostTarget } from "./post-job";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const skyline = [...constructionNumbers]
  .filter(([, id]) => id === constructionNumbers.get("skyline"))
  .map(([name]) => name);

// Match the exact names used by automaticCargoDirection, including plain
// keyboard spellings and spaces copied from Excel. Never search free text.
function central(field: SQL) {
  return sql`case when ${field} ilike '%anbar%' then
    lower(translate(btrim(regexp_replace(normalize(${field}, NFC), '[[:space:]\u00a0\u202f]+', ' ', 'g')),
      'İIıƏə', 'iiiee') collate "C") in ('merkezi anbar', 'merkezianbar') else false end`;
}

// No user-supplied file name, session ID or sheet selector. Read progress
// cheaply during the run. Only aggregate the finished, verified worksheet.
export async function readPostAudit(tx: Tx) {
  const {
    rows: [job],
  } = await tx.execute<{
    id: number;
    status: ImportStatus;
    progress: number;
    sheet: number | null;
    mapped: boolean;
  }>(sql`
    select s.id, s.status, s.progress, sh.id as sheet,
      coalesce(sh.selected and sh.header_row_no=3 and sh.total_rows=${POST_REGISTER_COUNT}
        and sh.type_mapping->>${POST_REGISTER_FLAG}::text = 'v1', false) as mapped
    from import_files f join import_sessions s on s.id=f.session_id
    left join import_sheets sh on sh.session_id=s.id and sh.sheet_no=1
    where f.sha256=${POST_REGISTER_SHA} and s.department='scale'
  `);
  const expected = POST_REGISTER_COUNT;
  if (!job) return { status: "absent", expected };
  const { id, status, progress, sheet, mapped } = job;
  if (!mapped || !sheet) return { status: "mapping", expected, id };
  if (status !== "done") return { status, expected, progress, id };

  // Import rows and linked records must point back to one another. A row
  // marked as a duplicate/review is not a second independent registration.
  // Each record can have at most one warehouse link (unique record_id).
  const {
    rows: [counts],
  } = await tx.execute(sql`
    with checks as materialized (
      select i.row_no, r.id, r.operation_type, r.status, r.operation_date,
        case when r.operation_type='unassigned' then
          coalesce(i.cells->>1, '') ~ '^[[:space:]\u00a0\u202f]*$'
        end as empty_type,
        lower(translate(btrim(regexp_replace(coalesce(nullif(btrim(p.name), ''), r.project_name),
          '[[:space:]\u00a0\u202f]+', ' ', 'g')), 'İIıƏəÇçĞğÖöŞşÜü–—', 'iiieeccggoossuu--') collate "C") as project_key,
        c.id as cargo, c.direction as actual,
        case
          when ${central(sql`r.receiver_company_name`)} then case when r.direction='out' then 'outgoing' else 'incoming' end
          when ${central(sql`r.sender_company_name`)} then 'outgoing'
          when ${central(sql`r.project_name`)} then case when r.direction='out' then 'outgoing' else 'incoming' end
        end as required
      from import_rows i
      left join records r on i.outcome='record' and r.id=i.record_id and r.import_row_id=i.id
        and r.import_row_no=i.row_no and r.import_session_id=i.session_id and r.origin='historical_excel'
      left join projects p on p.id=r.project_id
      left join warehouse_cargo_records l on l.record_id=r.id
      left join warehouse_cargo c on c.id=l.cargo_id
      where i.session_id=${id} and i.sheet_id=${sheet} and i.row_no>3
    )
    select count(*)::int as source, count(distinct row_no)::int as "uniqueRows",
      count(distinct id)::int as linked,
      count(*) filter (where operation_type='unassigned')::int as unassigned,
      count(*) filter (where empty_type)::int as "unassignedBlank",
      count(*) filter (where not empty_type)::int as "unassignedOther",
      count(*) filter (where status='cancelled')::int as cancelled,
      count(*) filter (where id is not null and operation_date is null)::int as undated,
      to_char(min(operation_date) at time zone 'Asia/Baku','DD.MM.YYYY') as "firstDate",
      to_char(max(operation_date) at time zone 'Asia/Baku','DD.MM.YYYY') as "lastDate",
      count(*) filter (where status<>'cancelled' and project_key=any(${sql.param(skyline)}::text[]))::int as skyline,
      count(*) filter (where status<>'cancelled' and required is not null)::int as "warehouseExpected",
      count(*) filter (where status<>'cancelled' and required is not null and cargo is not null)::int as "warehouseLinked",
      count(*) filter (where status<>'cancelled' and required is not null and cargo is null)::int as "warehouseMissing",
      count(*) filter (where status<>'cancelled' and required is not null and cargo is not null
        and actual is distinct from required)::int as "warehouseWrong",
      count(*) filter (where status<>'cancelled' and required is null and cargo is not null)::int as "warehouseOther"
    from checks
  `);
  return { status, expected, progress, id, counts };
}

export async function verifiedRegisterStatus() {
  await verifyPostTarget();
  return db.transaction(
    async (tx) => {
      const {
        rows: [target],
      } = await tx.execute<{ allowed: boolean }>(sql`
      select current_database()='seabreeze_stage' and current_user='sbstage' and session_user=current_user
        and current_setting('port')='55458' and inet_server_addr() is null
        and current_setting('listen_addresses')='' as allowed
    `);
      if (!target?.allowed) throw new HttpError(403, "Sınaq bazası təsdiqlənmədi");
      return readPostAudit(tx);
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
