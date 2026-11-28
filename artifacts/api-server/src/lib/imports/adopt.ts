/**
 * Sessions uploaded before v2.6 describe their single sheet on the session
 * itself, and the rows they imported became «arxiv (idxal)» records. This
 * start-up step gives every such session its sheet — with the settings its
 * rows were imported with —, links each row to the record made from it and
 * marks those records as taken from the historical Excel. No record is
 * added, removed or given another type. It is done once per session.
 */
import { and, asc, eq, gt, sql } from "drizzle-orm";
import {
  db,
  importSessionsTable,
  importSheetsTable,
  importRowsTable,
  type ImportSessionRow,
  type ImportSheetRow,
} from "@workspace/db";
import { logger } from "../logger";
import type { Tx } from "../readings";
import { buildPlan, classifyRow, isTarget, normHeader, targetLimit, type ImportOperationType } from "./parse";
import { alignCells, buildHeaders } from "./workbook";
import { distinctTypeLabels, sheetSettings, tryImportLock, type ImportLock } from "./sessions";

const PAGE = 2000;

/**
 * How the import before v2.6 read a type cell: the first wording that
 * matched, in this order. Kept as it was, so the sheet carries the choices
 * its records were made with; a cell it could not read stays undecided.
 */
function legacyType(label: string): ImportOperationType | null {
  const l = label.toLowerCase().trim();
  if (!l) return null;
  if (l.includes("buraxılış") || l.includes("buraxilis")) return "release_act";
  if (l.includes("giriş dek") || l.includes("giris dek") || l.includes("deklarasiya")) return "entry_decl";
  if (l.includes("gömrük") || l.includes("gomruk") || l.includes("bəyannam")) return "customs";
  if (l.includes("texnika")) return "machinery";
  if (l.includes("qaim") || l.includes("qayim") || l.includes("invoice")) return "invoice";
  if (l.includes("tərəzi") || l.includes("terezi")) return "scale";
  if (l.includes("akt")) return "act";
  return null;
}

const DAY_HEADER = /^(tarix|date|g[üu]n)$/;

/**
 * The old column choices as today's targets. The old import had no target
 * for the day alone, so a «Tarix» column was given to the entry (or exit)
 * time next to the column with the hour; it is the day of the operation.
 * A choice that is no target any more is left out.
 */
function legacyMapping(session: ImportSessionRow, headers: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  const used = new Map<string, number>();
  headers.forEach((header, i) => {
    const old = session.headers[i];
    // the old mapping was kept by column name: a name that repeats belonged to its first column
    let key = old !== undefined && session.headers.indexOf(old) === i ? (session.mapping[old] ?? "") : "";
    if ((key === "entryAt" || key === "exitAt") && DAY_HEADER.test(normHeader(header)) && !used.has("operationDate"))
      key = "operationDate";
    const n = used.get(key) ?? 0;
    if (key && (!isTarget("detail", key) || n >= targetLimit("detail", key))) key = "";
    if (key) used.set(key, n + 1);
    mapping[header] = key;
  });
  return mapping;
}

async function adoptSession(tx: Tx, session: ImportSessionRow): Promise<{ rows: number; linked: number }> {
  const ownRows = and(eq(importRowsTable.sessionId, session.id), gt(importRowsTable.rowNo, session.headerRowNo));
  const [stat] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      width: sql<number>`coalesce(max(jsonb_array_length(${importRowsTable.cells})), 0)::int`,
    })
    .from(importRowsTable)
    .where(ownRows);
  const rows = stat?.n ?? 0;
  const headers = buildHeaders(session.headers, stat?.width ?? 0);
  const mapping = legacyMapping(session, headers);

  const [created] = await tx
    .insert(importSheetsTable)
    .values({
      sessionId: session.id,
      sheetNo: 1,
      name: null, // the old upload did not keep it
      headerRowNo: session.headerRowNo,
      headers,
      sampleRows: session.sampleRows.map((r) => alignCells(r, headers.length)),
      totalRows: rows,
      kind: "detail",
      selected: true,
      mapping,
      typeMapping: {},
      defaultType: null,
      weightUnit: "kg",
      totalUnit: null,
    })
    .returning();
  let sheet: ImportSheetRow = created!;
  await tx.update(importRowsTable).set({ sheetId: sheet.id }).where(eq(importRowsTable.sessionId, session.id));

  const typeMapping: Record<string, string> = {};
  for (const label of (await distinctTypeLabels(sheet, tx)).keys()) {
    if (label !== "") typeMapping[label] = legacyType(label) ?? "";
  }
  const [withTypes] = await tx
    .update(importSheetsTable)
    .set({ typeMapping })
    .where(eq(importSheetsTable.id, sheet.id))
    .returning();
  sheet = withTypes!;

  // Every row the old import made a record from. A row number that two records claim links neither.
  const linked = await tx.execute(sql`
    update import_rows r
       set outcome = 'record', record_id = rec.id
      from (select import_row_no, min(id) as id
              from records
             where import_session_id = ${session.id} and import_row_no is not null
             group by import_row_no
            having count(*) = 1) rec
     where r.sheet_id = ${sheet.id} and r.row_no = rec.import_row_no and r.outcome is null`);

  // What each of those rows is compared by when another file repeats it.
  const plan = buildPlan(sheetSettings(sheet));
  let lastId = 0;
  for (;;) {
    const page = await tx
      .select({ id: importRowsTable.id, cells: importRowsTable.cells, fixes: importRowsTable.fixes })
      .from(importRowsTable)
      .where(and(eq(importRowsTable.sheetId, sheet.id), eq(importRowsTable.outcome, "record"), gt(importRowsTable.id, lastId)))
      .orderBy(asc(importRowsTable.id))
      .limit(PAGE);
    if (!page.length) break;
    lastId = page[page.length - 1]!.id;
    const keys: { id: number; signature: string; identity_key: string | null }[] = [];
    for (const r of page) {
      const result = classifyRow(plan, r.cells, r.fixes);
      if (result.outcome === "record" && result.signature)
        keys.push({ id: r.id, signature: result.signature, identity_key: result.identityKey });
    }
    if (keys.length) {
      await tx.execute(sql`
        update import_rows r
           set signature = v.signature, identity_key = v.identity_key
          from jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) as v(id int, signature text, identity_key text)
         where r.id = v.id`);
    }
    if (page.length < PAGE) break;
  }

  // The records themselves, last: their rows stay locked only until the end of this step.
  // A historical weight is never an indicator reading — the same rule a new historical record gets.
  const weightSource = sql`(case
      when rec.tare_kg is not null or rec.gross_kg is not null or rec.net_kg is not null then 'onec'
      when rec.document_weight_kg is not null then 'document'
      else 'none' end)::weight_source`;
  await tx.execute(sql`
    update records rec
       set origin = 'historical_excel', import_row_id = r.id, weight_source = ${weightSource}
      from import_rows r
     where r.sheet_id = ${sheet.id} and r.outcome = 'record' and r.record_id = rec.id`);
  await tx.execute(sql`
    update records rec
       set origin = 'historical_excel', weight_source = ${weightSource}
     where rec.import_session_id = ${session.id} and rec.origin <> 'historical_excel'`);

  await tx
    .update(importSessionsTable)
    .set({
      totalRows: rows,
      preview: null,
      // a check made under the old rules says nothing about the new ones
      ...(session.status === "validated" ? { status: "uploaded" as const } : {}),
    })
    .where(eq(importSessionsTable.id, session.id));
  return { rows, linked: linked.rowCount ?? 0 };
}

/**
 * Adopts every session that has no sheet yet. Answers how many were adopted.
 * `held` — the import lock when the caller already has it; otherwise it is
 * taken here and given back at the end.
 */
export async function adoptLegacySessions(held?: ImportLock): Promise<number> {
  const legacy = await db
    .select()
    .from(importSessionsTable)
    .where(sql`not exists (select 1 from ${importSheetsTable} where ${importSheetsTable.sessionId} = ${importSessionsTable.id})`)
    .orderBy(asc(importSessionsTable.id));
  if (!legacy.length) return 0;
  // Held by another server process: it is doing the same step.
  const lock = held ?? (await tryImportLock());
  if (!lock) return 0;
  let adopted = 0;
  try {
    for (const session of legacy) {
      const done = await db.transaction(async (tx) => {
        const [has] = await tx
          .select({ id: importSheetsTable.id })
          .from(importSheetsTable)
          .where(eq(importSheetsTable.sessionId, session.id))
          .limit(1);
        return has ? null : adoptSession(tx, session);
      });
      if (!done) continue;
      adopted += 1;
      logger.info({ sessionId: session.id, ...done }, "Import session uploaded before v2.6 adopted");
    }
  } finally {
    if (!held) await lock.release();
  }
  return adopted;
}
