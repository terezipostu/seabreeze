import { after, test } from "node:test";
import assert from "node:assert/strict";
import { prepareTestDatabase } from "@workspace/db/testing";
import { POST_REGISTER_COUNT, POST_REGISTER_FLAG, POST_REGISTER_SHA } from "./post-register";

process.env.DATABASE_URL = await prepareTestDatabase({ label: "postaudit" });
const { db, pool, usersTable, importSessionsTable, importFilesTable, importSheetsTable } =
  await import("@workspace/db");
const { readPostAudit, verifiedRegisterStatus } = await import("./post-audit");
after(async () => {
  await pool.end();
});
const read = () => db.transaction(readPostAudit, { isolationLevel: "repeatable read", accessMode: "read only" });

test("verified sheet summary is scoped, read only, and checks both ends of each link", async () => {
  await assert.rejects(verifiedRegisterStatus, /Yalnız sınaq bazası|Sınaq bazası təsdiqlənmədi/);
  const [user] = await db
    .insert(usersTable)
    .values({
      username: "mockadmin",
      fullName: "Demo",
      role: "super_admin",
      passwordHash: "unusable",
    })
    .returning();
  const [job] = await db
    .insert(importSessionsTable)
    .values({
      fileName: "fixture.xlsx",
      uploadedById: user!.id,
      status: "running",
      progress: 42,
    })
    .returning();
  const id = job!.id;
  await db.insert(importFilesTable).values({ sessionId: id, sha256: "other", sizeBytes: 1, data: Buffer.from("X") });
  assert.equal((await read()).status, "absent");
  await pool.query("update import_files set sha256=$1 where session_id=$2", [POST_REGISTER_SHA, id]);
  assert.equal((await read()).status, "mapping");
  const [sheet] = await db
    .insert(importSheetsTable)
    .values({
      sessionId: id,
      sheetNo: 1,
      headerRowNo: 3,
      totalRows: POST_REGISTER_COUNT,
      typeMapping: { [POST_REGISTER_FLAG]: "v1" },
    })
    .returning();
  assert.deepEqual(await read(), { id, status: "running", progress: 42, expected: POST_REGISTER_COUNT });
  await pool.query(
    `
    insert into import_rows(session_id,sheet_id,row_no,cells,outcome)
    select $1,$2,n,case when n=7 then '["","OTHER"]'::jsonb else '[]'::jsonb end,
      case when n=10 then 'review' else 'record' end from generate_series(1,10) n
  `,
    [id, sheet!.id],
  );
  await pool.query(`
    insert into records(operation_type,origin,plate_number,operation_date,project_name,sender_company_name,
      receiver_company_name,import_session_id,import_row_id,import_row_no)
    select (case when row_no in (7,8) then 'unassigned' else 'invoice' end)::operation_type,'historical_excel','DEMO',
      '2026-01-01 00:00:00+04',case row_no when 4 then 'Sky Line' when 5 then 'Skyline'
        when 6 then 'MerkeziAnbar' when 7 then 'Skyline 2' when 8 then 'Mərkəzi anbar MMC' end,
      case when row_no=4 then 'MƏRKƏZİ  ANBAR' end, case when row_no=5 then 'Mərkəzi anbar' end,
      session_id,id,row_no from import_rows where row_no between 4 and 9
  `);
  await pool.query(`
    update import_rows i set record_id=r.id from records r where r.import_row_id=i.id and i.row_no<>9;
    insert into warehouse_cargo(number,direction,origin) values (4,'outgoing','panel'),(5,'outgoing','panel'),(8,'incoming','panel');
    insert into warehouse_cargo_records(record_id,cargo_id)
    select r.id,c.id from records r join warehouse_cargo c on c.number=r.import_row_no;
    update import_sessions set status='done',progress=100;
  `);
  const report = await read();
  assert.deepEqual(report, {
    status: "done",
    expected: POST_REGISTER_COUNT,
    id,
    progress: 100,
    counts: {
      source: 7,
      uniqueRows: 7,
      linked: 5,
      unassigned: 2,
      unassignedBlank: 1,
      unassignedOther: 1,
      cancelled: 0,
      undated: 0,
      firstDate: "01.01.2026",
      lastDate: "01.01.2026",
      skyline: 2,
      warehouseExpected: 3,
      warehouseLinked: 2,
      warehouseMissing: 1,
      warehouseWrong: 1,
      warehouseOther: 1,
    },
  });
  assert.deepEqual(await read(), report);
});
