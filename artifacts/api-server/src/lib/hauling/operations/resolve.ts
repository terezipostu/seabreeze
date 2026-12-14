/**
 * Daşınma — keeping the unified operation layer equal to its sources.
 *
 * The unit of work is a Baku calendar day: its receipts, workbook rows and
 * contractor lines are read, grouped by vehicle, matched (`./match`) and the
 * operations, their sources and the doubtful matches of that day are written.
 * Running it again for the same day changes nothing.
 *
 * It runs only where a source changed: at the end of a read of the live
 * source, after a historical import is processed or withdrawn, after a
 * contractor report is imported or deleted, after a decision on «Yoxlama»,
 * and once at start-up for anything those left unfinished. Nothing is written
 * while a screen or a report is being read.
 */
import { and, eq, getTableColumns, gte, inArray, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import {
  db,
  contractorReportFilesTable,
  contractorReportRowsTable,
  haulingHistoryRowsTable,
  haulingMatchDecisionsTable,
  haulingMatchReviewsTable,
  haulingOperationSourcesTable,
  haulingOperationsTable,
  haulingPointsTable,
  haulingProjectsTable,
  haulingTransportTypesTable,
  haulingReceiptsTable,
  importRowsTable,
  importSheetsTable,
  type ContractorReportRowRow,
  type HaulingHistoryRowRow,
  type HaulingReceiptRow,
  type HaulingSourceKind,
  type InsertHaulingMatchReview,
  type InsertHaulingOperation,
} from "@workspace/db";
import { logger } from "../../logger";
import { addDays, bakuDayStart } from "../../time";
import { normalizePlate } from "../../text";
import { catalogName } from "../catalog-name";
import { haulingReasonLabel } from "../history/parse";
import {
  CONTRACTOR_UNIT,
  FINGERPRINT_PREFIX,
  resolveBucket,
  type BucketInput,
  type ContractorSource,
  type Decision,
  type DecisionLookup,
  type ExcelSource,
  type LiveSource,
  type SourceRef,
  type SourceVerdict,
} from "./match";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const R = haulingReceiptsTable;
const P = haulingProjectsTable;
const A = haulingPointsTable;
const T = haulingTransportTypesTable;
const H = haulingHistoryRowsTable;
const C = contractorReportRowsTable;
const F = contractorReportFilesTable;
const O = haulingOperationsTable;
const S = haulingOperationSourcesTable;
const V = haulingMatchReviewsTable;
const D = haulingMatchDecisionsTable;

/** One resolver at a time: the lock is held to the end of the transaction that takes it. */
const LOCK_KEY = 29060001;
const WRITE_CHUNK = 500;
const DAYS_PER_TRANSACTION = 10;

// The operation follows the ADS catalogs even for retained receipts. Source
// details, matching, review fingerprints and LIVE_STAMP use the original text.
const LIVE_NAMES = {
  projectName: catalogName(R.projectName, P.name),
  pointName: catalogName(R.pointName, A.name),
  transportTypeName: catalogName(R.transportTypeName, T.name),
};
const CATALOG_JOINS = sql`
  left join ${P} on ${P.extId} = ${R.projectExtId}
  left join ${A} on ${A.extId} = ${R.pointExtId}
  left join ${T} on ${T.extId} = ${R.transportTypeExtId}`;
const LABEL_CHANGED = sql`(${O.projectName} is distinct from ${LIVE_NAMES.projectName}
  or ${O.pointName} is distinct from ${LIVE_NAMES.pointName}
  or ${O.transportTypeName} is distinct from ${LIVE_NAMES.transportTypeName})`;

/** Everything of a receipt an operation is written from; when it changes, the day is resolved again. */
const LIVE_STAMP = sql<string>`md5(row(${R.receiptNo}, ${R.unloadedAt}, ${R.plateNumber}, ${R.driverName}, ${R.isCardless}, ${R.cardNo}, ${R.projectExtId}, ${R.projectName}, ${R.transportTypeExtId}, ${R.transportTypeName}, ${R.quantity}, ${R.unitName}, ${R.pointExtId}, ${R.pointName}, ${R.shiftExtId}, ${R.shiftNo}, ${R.operatorName}, ${R.peredokExtId}, ${R.peredokName}, ${R.printCount}, ${R.note}, ${R.missingSince})::text)`;

export const liveKey = (extId: string): string => `l:${extId}`;
export const excelKey = (fileSha: string, sheetNo: number, rowNo: number): string => `x:${fileSha}:${sheetNo}:${rowNo}`;
export const contractorKey = (fileSha: string | null, fileId: number, sheetName: string, rowNo: number): string =>
  `c:${fileSha ?? `f${fileId}`}:${sheetName}:${rowNo}`;

const refKey = (kind: HaulingSourceKind, id: number): string => `${kind}:${id}`;
const byName = (a: string, b: string): number => a.localeCompare(b, "az");

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// ---------------------------------------------------------------- decisions

async function loadDecisions(ex: Tx | typeof db): Promise<DecisionLookup> {
  const rows = await ex.select({ sourceKey: D.sourceKey, hash: D.candidatesHash, decision: D.decision, targetKey: D.targetKey }).from(D);
  const map = new Map<string, Decision>();
  for (const r of rows) map.set(`${r.sourceKey}\n${r.hash}`, { decision: r.decision, targetKey: r.targetKey });
  return (sourceKey, hash) => map.get(`${sourceKey}\n${hash}`);
}

// ---------------------------------------------------------------- one day

type DaySources = {
  live: Map<number, { row: HaulingReceiptRow; stamp: string }>;
  excel: Map<number, HaulingHistoryRowRow>;
  contractor: Map<number, ContractorReportRowRow>;
};

function liveValues(r: HaulingReceiptRow, stamp: string, day: string): InsertHaulingOperation {
  return {
    primaryKind: "live",
    primaryId: r.id,
    day,
    unloadedAt: r.unloadedAt,
    receiptNo: r.receiptNo,
    plateNumber: r.plateNumber,
    plateNormalized: normalizePlate(r.plateNumber ?? ""),
    driverName: r.driverName,
    isCardless: r.isCardless,
    cardNo: r.cardNo,
    projectExtId: r.projectExtId,
    projectName: r.projectName,
    transportTypeExtId: r.transportTypeExtId,
    transportTypeName: r.transportTypeName,
    quantity: r.quantity,
    unitName: r.unitName,
    trips: 1,
    pointExtId: r.pointExtId,
    pointName: r.pointName,
    fromPlace: null,
    shiftExtId: r.shiftExtId,
    shiftNo: r.shiftNo,
    shiftLabel: null,
    operatorName: r.operatorName,
    peredokExtId: r.peredokExtId,
    peredokName: r.peredokName,
    printCount: r.printCount,
    note: r.note,
    contractorName: null,
    missingSince: r.missingSince,
    liveStamp: stamp,
  };
}

/** The values of an operation no source of its kind gives are written empty, so a changed primary leaves nothing behind. */
const EMPTY_LIVE_ONLY = {
  isCardless: null,
  cardNo: null,
  projectExtId: null,
  transportTypeExtId: null,
  pointExtId: null,
  shiftExtId: null,
  shiftNo: null,
  peredokExtId: null,
  peredokName: null,
  printCount: null,
  missingSince: null,
  liveStamp: null,
} as const;

function excelValues(h: HaulingHistoryRowRow): InsertHaulingOperation {
  return {
    ...EMPTY_LIVE_ONLY,
    primaryKind: "excel",
    primaryId: h.id,
    day: h.day,
    unloadedAt: h.unloadedAt,
    receiptNo: h.receiptNo,
    plateNumber: h.plateNumber,
    plateNormalized: h.plateNormalized,
    driverName: h.driverName,
    projectName: h.projectName,
    transportTypeName: h.transportTypeName,
    quantity: h.quantity,
    unitName: h.unitName,
    trips: h.trips,
    pointName: h.pointName,
    fromPlace: null,
    shiftLabel: h.shiftLabel,
    operatorName: h.operatorName,
    note: h.note,
    contractorName: h.contractorName,
  };
}

function contractorValues(c: ContractorReportRowRow): InsertHaulingOperation {
  return {
    ...EMPTY_LIVE_ONLY,
    primaryKind: "contractor",
    primaryId: c.id,
    day: c.tripDate,
    unloadedAt: null,
    receiptNo: null,
    plateNumber: c.plateNumber,
    plateNormalized: c.plateNormalized,
    driverName: null,
    projectName: c.project,
    transportTypeName: null,
    quantity: c.volume,
    unitName: CONTRACTOR_UNIT,
    trips: c.trips,
    pointName: c.toPlace,
    fromPlace: c.fromPlace,
    shiftLabel: null,
    operatorName: null,
    note: null,
    contractorName: c.contractorName,
  };
}

const OP_UPDATE: Record<string, SQL> = (() => {
  const set: Record<string, SQL> = {};
  for (const [key, col] of Object.entries(getTableColumns(O))) {
    if (key === "id" || key === "primaryKind" || key === "primaryId") continue;
    set[key] = sql`excluded.${sql.identifier(col.name)}`;
  }
  return set;
})();

type Buckets = Map<string, BucketInput>;

function bucketOf(buckets: Buckets, plate: string): BucketInput {
  let b = buckets.get(plate);
  if (!b) {
    b = { plate, live: [], excel: [], contractor: [] };
    buckets.set(plate, b);
  }
  return b;
}

/** Everything the three sources hold for one day, grouped by vehicle. Reads only. */
async function loadDay(tx: Tx | typeof db, day: string): Promise<{ src: DaySources; buckets: Buckets }> {
  const from = bakuDayStart(day);
  const to = bakuDayStart(addDays(day, 1));
  const src: DaySources = { live: new Map(), excel: new Map(), contractor: new Map() };
  const buckets: Buckets = new Map();
  const bucket = (plate: string): BucketInput => bucketOf(buckets, plate);

  const receipts = await tx.select({ row: R, stamp: LIVE_STAMP, ...LIVE_NAMES })
    .from(R)
    .leftJoin(P, eq(P.extId, R.projectExtId))
    .leftJoin(A, eq(A.extId, R.pointExtId))
    .leftJoin(T, eq(T.extId, R.transportTypeExtId))
    .where(and(gte(R.unloadedAt, from), lt(R.unloadedAt, to)));
  for (const { row, stamp, ...names } of receipts) {
    src.live.set(row.id, { row: { ...row, ...names }, stamp });
    const source: LiveSource = {
      kind: "live",
      id: row.id,
      key: liveKey(row.extId),
      receiptNo: row.receiptNo,
      project: row.projectName,
      point: row.pointName,
      quantity: row.quantity,
      unit: row.unitName,
    };
    bucket(normalizePlate(row.plateNumber ?? "")).live.push(source);
  }

  const excelRows = await tx
    .select({ row: H, sheetNo: importSheetsTable.sheetNo, rowNo: importRowsTable.rowNo })
    .from(H)
    .innerJoin(importSheetsTable, eq(importSheetsTable.id, H.sheetId))
    .innerJoin(importRowsTable, eq(importRowsTable.id, H.rowId))
    .where(eq(H.day, day));
  for (const { row, sheetNo, rowNo } of excelRows) {
    src.excel.set(row.id, row);
    const source: ExcelSource = {
      kind: "excel",
      id: row.id,
      key: row.sourceKey,
      sheetId: row.sheetId,
      order: [row.sessionId, sheetNo, rowNo],
      receiptNo: row.receiptNo,
      project: row.projectName,
      point: row.pointName,
      quantity: row.quantity,
      unit: row.unitName,
      trips: row.trips,
    };
    bucket(row.plateNormalized).excel.push(source);
  }

  for (const { row, sha } of await tx.select({ row: C, sha: F.sha256 }).from(C).innerJoin(F, eq(F.id, C.fileId)).where(eq(C.tripDate, day))) {
    src.contractor.set(row.id, row);
    const source: ContractorSource = {
      kind: "contractor",
      id: row.id,
      key: contractorKey(sha, row.fileId, row.sheetName, row.rowNo),
      fileId: row.fileId,
      sheetName: row.sheetName,
      rowNo: row.rowNo,
      contractor: row.contractorName,
      project: row.project,
      fromPlace: row.fromPlace,
      toPlace: row.toPlace,
      trips: row.trips,
      volume: row.volume,
    };
    bucket(row.plateNormalized).contractor.push(source);
  }
  return { src, buckets };
}

async function refreshDay(tx: Tx, day: string, decisions: DecisionLookup): Promise<void> {
  const { src, buckets } = await loadDay(tx, day);

  // ---- match
  const operations: { values: InsertHaulingOperation; sources: SourceRef[] }[] = [];
  const reviews: InsertHaulingMatchReview[] = [];
  const excelVerdicts = new Map<string, number[]>(); // "outcome|code" → import row ids
  for (const plate of [...buckets.keys()].sort()) {
    const input = buckets.get(plate)!;
    const result = resolveBucket(input, decisions);
    for (const op of result.operations) {
      const p = op.primary;
      const values =
        p.kind === "live"
          ? liveValues(src.live.get(p.id)!.row, src.live.get(p.id)!.stamp, day)
          : p.kind === "excel"
            ? excelValues(src.excel.get(p.id)!)
            : contractorValues(src.contractor.get(p.id)!);
      // Every contractor whose line is a source — in a fixed order, so one more source never swaps the name shown.
      const reported = op.sources.filter((s) => s.kind === "contractor").map((s) => src.contractor.get(s.id)!.contractorName);
      const workbook = op.sources.find((s) => s.kind === "excel" && src.excel.get(s.id)?.contractorName);
      const written = values.contractorName ?? (workbook ? src.excel.get(workbook.id)!.contractorName : null);
      const names = reported.length ? [...new Set(reported)].sort(byName) : written ? [written] : [];
      values.contractorNames = names;
      values.contractorName = names.length ? names.join(", ") : null;
      values.hasLive = op.sources.some((s) => s.kind === "live");
      values.hasExcel = op.sources.some((s) => s.kind === "excel");
      values.hasContractor = reported.length > 0;
      operations.push({ values, sources: op.sources });
    }
    for (const r of result.reviews) {
      reviews.push({
        sourceKind: r.source.kind,
        sourceId: r.source.id,
        sourceKey: r.source.key,
        day,
        plateNormalized: plate,
        reasonCode: r.reasonCode,
        mode: r.mode,
        candidates: r.candidates,
        candidatesHash: r.hash,
      });
    }
    for (const x of input.excel) {
      const v = result.verdicts.get(x.key);
      if (!v) continue;
      const k = `${v.outcome}|${v.code}`;
      const ids = excelVerdicts.get(k) ?? [];
      ids.push(src.excel.get(x.id)!.rowId);
      excelVerdicts.set(k, ids);
    }
  }

  // ---- operations
  const existing = await tx.select({ id: O.id, kind: O.primaryKind, primaryId: O.primaryId }).from(O).where(eq(O.day, day));
  const wanted = new Set(operations.map((o) => refKey(o.values.primaryKind, o.values.primaryId)));
  const stale = existing.filter((e) => !wanted.has(refKey(e.kind, e.primaryId))).map((e) => e.id);
  for (const ids of chunks(stale, WRITE_CHUNK)) await tx.delete(O).where(inArray(O.id, ids));

  const idOf = new Map<string, number>();
  for (const part of chunks(operations, WRITE_CHUNK)) {
    const written = await tx
      .insert(O)
      .values(part.map((o) => o.values))
      .onConflictDoUpdate({ target: [O.primaryKind, O.primaryId], set: OP_UPDATE as never })
      .returning({ id: O.id, kind: O.primaryKind, primaryId: O.primaryId });
    for (const w of written) idOf.set(refKey(w.kind, w.primaryId), w.id);
  }
  const opIds = [...idOf.values()];
  for (const ids of chunks(opIds, WRITE_CHUNK)) await tx.delete(S).where(inArray(S.operationId, ids));
  const links = operations.flatMap((o) => {
    const operationId = idOf.get(refKey(o.values.primaryKind, o.values.primaryId))!;
    return o.sources.map((s) => ({ operationId, kind: s.kind, sourceId: s.id }));
  });
  for (const part of chunks(links, WRITE_CHUNK * 2)) await tx.insert(S).values(part);

  // ---- doubtful matches
  const held = await tx.select({ id: V.id, kind: V.sourceKind, sourceId: V.sourceId }).from(V).where(eq(V.day, day));
  const waiting = new Set(reviews.map((r) => refKey(r.sourceKind, r.sourceId)));
  const settled = held.filter((h) => !waiting.has(refKey(h.kind, h.sourceId))).map((h) => h.id);
  for (const ids of chunks(settled, WRITE_CHUNK)) await tx.delete(V).where(inArray(V.id, ids));
  for (const part of chunks(reviews, WRITE_CHUNK)) {
    await tx
      .insert(V)
      .values(part)
      .onConflictDoUpdate({
        target: [V.sourceKind, V.sourceId],
        set: {
          sourceKey: sql`excluded.source_key`,
          day: sql`excluded.day`,
          plateNormalized: sql`excluded.plate_normalized`,
          reasonCode: sql`excluded.reason_code`,
          mode: sql`excluded.mode`,
          candidates: sql`excluded.candidates`,
          candidatesHash: sql`excluded.candidates_hash`,
        },
      });
  }

  // ---- what became of the workbook rows
  for (const [k, rowIds] of excelVerdicts) {
    const [outcome, code] = k.split("|") as ["record" | "duplicate" | "review", string];
    for (const ids of chunks(rowIds, WRITE_CHUNK * 2)) {
      await tx
        .update(importRowsTable)
        .set({ outcome, reasonCode: code, reason: haulingReasonLabel(code) })
        .where(
          and(
            inArray(importRowsTable.id, ids),
            or(sql`${importRowsTable.outcome} is distinct from ${outcome}`, sql`${importRowsTable.reasonCode} is distinct from ${code}`),
          ),
        );
    }
  }
}

// ---------------------------------------------------------------- trial

/** A workbook row that is not stored yet, as the matcher would see it once it is. */
export type TrialRow = Omit<ExcelSource, "kind"> & { day: string; plate: string };

/**
 * What rows that are not stored yet would become beside everything their days
 * already hold: an operation of their own, one more source of an existing
 * one, or a doubtful match. Nothing is written.
 */
export async function tryRows(rows: TrialRow[]): Promise<Map<string, SourceVerdict>> {
  const out = new Map<string, SourceVerdict>();
  if (!rows.length) return out;
  const byDay = new Map<string, TrialRow[]>();
  for (const r of rows) {
    const list = byDay.get(r.day) ?? [];
    list.push(r);
    byDay.set(r.day, list);
  }
  const decisions = await loadDecisions(db);
  for (const day of [...byDay.keys()].sort()) {
    const { buckets } = await loadDay(db, day);
    const touched = new Set<string>();
    for (const { day: _day, plate, ...row } of byDay.get(day)!) {
      bucketOf(buckets, plate).excel.push({ kind: "excel", ...row });
      touched.add(plate);
    }
    for (const plate of touched) {
      const input = buckets.get(plate)!;
      const result = resolveBucket(input, decisions);
      for (const x of input.excel) {
        if (x.id >= 0) continue;
        const v = result.verdicts.get(x.key);
        if (v) out.set(x.key, v);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- entry points

function uniqueDays(days: Iterable<string | null | undefined>): string[] {
  return [...new Set([...days].filter((d): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
}

/** Keeps every other resolver out until the transaction ends. Taking it twice in one transaction is harmless. */
export async function lockResolver(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_KEY})`);
}

/** Resolves the given days inside a transaction the caller holds (an import, a withdrawal). */
export async function refreshDaysIn(tx: Tx, days: Iterable<string | null | undefined>): Promise<void> {
  const list = uniqueDays(days);
  if (!list.length) return;
  await lockResolver(tx);
  const decisions = await loadDecisions(tx);
  for (const day of list) await refreshDay(tx, day, decisions);
}

/** Resolves the given days, a few per transaction. */
export async function refreshDays(days: Iterable<string | null | undefined>): Promise<number> {
  const list = uniqueDays(days);
  for (const part of chunks(list, DAYS_PER_TRANSACTION)) await db.transaction((tx) => refreshDaysIn(tx, part));
  return list.length;
}

const LOCAL_DAY = sql<string>`to_char(${R.unloadedAt} at time zone 'UTC' + interval '4 hours', 'YYYY-MM-DD')`;

/** One snapshot, at most one row per pair of affected Baku days and change kind. */
async function scanLiveChanges() {
  const result = await db.execute<{ day: string | null; old_day: string | null; labels_only: boolean }>(sql`
    select ${LOCAL_DAY} as day, to_char(${O.day}, 'YYYY-MM-DD') as old_day,
      ${O.liveStamp} is not distinct from ${LIVE_STAMP} as labels_only
    from ${R}
    left join ${O} on ${O.primaryKind} = 'live' and ${O.primaryId} = ${R.id}
    ${CATALOG_JOINS}
    where ${O.id} is null or ${O.liveStamp} is distinct from ${LIVE_STAMP} or ${LABEL_CHANGED}
    union
    select null, to_char(${O.day}, 'YYYY-MM-DD'), false
    from ${O}
    where ${O.primaryKind} = 'live'
      and not exists (select 1 from ${R} where ${R.id} = ${O.primaryId})
  `);
  const rebuild: string[] = [], relabel: string[] = [];
  for (const row of result.rows) {
    const days = row.labels_only ? relabel : rebuild;
    if (row.day) days.push(row.day);
    if (row.old_day) days.push(row.old_day);
  }
  return { rebuild, relabel };
}

export async function liveChangedDays(): Promise<string[]> {
  const { rebuild, relabel } = await scanLiveChanges();
  return uniqueDays([...rebuild, ...relabel]);
}

/** A catalog rename can affect thousands of receipts. Update just the derived
 * names together, without recomputing matches for every day in the history. */
async function refreshChanges(extraDays: string[]) {
  const { rebuild, relabel } = await scanLiveChanges();
  if (relabel.length) {
    await db.transaction(async (tx) => {
      await lockResolver(tx);
      await tx.execute(sql`
        update ${O} set project_name = ${LIVE_NAMES.projectName},
          point_name = ${LIVE_NAMES.pointName}, transport_type_name = ${LIVE_NAMES.transportTypeName}
        from ${R} ${CATALOG_JOINS}
        where ${O.primaryKind} = 'live' and ${O.primaryId} = ${R.id}
          and ${LABEL_CHANGED} and ${O.liveStamp} is not distinct from ${LIVE_STAMP}
      `);
    });
  }
  await refreshDays([...rebuild, ...extraDays]);
  return uniqueDays([...rebuild, ...relabel, ...extraDays]).length;
}

export async function refreshLiveChanges(): Promise<number> {
  return refreshChanges([]);
}

/**
 * Days with an operation whose contractors are not the ones its sources give.
 * The list is compared with the source links themselves: it has to hold the
 * contractors of the operation's contractor lines — all of them and no other —
 * or, with no such line, at most the one name a workbook writes; and the name
 * shown has to be that list, joined.
 *
 * A refresh always writes both that way, so a difference means the row was
 * written before operations had a list: a haul two contractors were decided
 * to share then kept the name of one of them, and a list filled from that
 * name leaves the other contractor out of every filter.
 */
function daysWithAnotherContractorList() {
  const reported = db
    .select({ operationId: S.operationId, names: sql<string[]>`array_agg(distinct ${C.contractorName})`.as("names") })
    .from(S)
    .innerJoin(C, eq(C.id, S.sourceId))
    .where(eq(S.kind, "contractor"))
    .groupBy(S.operationId)
    .as("reported");
  return db
    .selectDistinct({ day: O.day })
    .from(O)
    .leftJoin(reported, eq(reported.operationId, O.id))
    .where(
      sql`(case
          when ${reported.names} is not null
            then not (${O.contractorNames} @> ${reported.names} and ${O.contractorNames} <@ ${reported.names})
          else cardinality(${O.contractorNames}) > 1
        end)
        or ${O.contractorName} is distinct from nullif(array_to_string(${O.contractorNames}, ', '), '')`,
    );
}

/**
 * Days where the layer and its sources disagree in a way a finished refresh
 * never leaves: a source row that is neither in an operation nor waiting on
 * «Yoxlama», or an operation, a source link or a review whose row is gone;
 * days with a row waiting under a fingerprint of an older make-up, which no
 * answer given now could be found under; and days with an operation whose
 * contractors are not the ones its sources give.
 */
export async function unsettledDays(): Promise<string[]> {
  const placed = (kind: HaulingSourceKind, id: SQL): SQL =>
    sql`(exists (select 1 from ${S} where ${S.kind} = ${kind} and ${S.sourceId} = ${id})
      or exists (select 1 from ${V} where ${V.sourceKind} = ${kind} and ${V.sourceId} = ${id}))`;
  const [excel, contractor, live, orphanOps, orphanLinks, orphanReviews, oldPrints, otherLists] = await Promise.all([
    db.selectDistinct({ day: H.day }).from(H).where(sql`not ${placed("excel", sql`${H.id}`)}`),
    db.selectDistinct({ day: C.tripDate }).from(C).where(sql`not ${placed("contractor", sql`${C.id}`)}`),
    db.selectDistinct({ day: LOCAL_DAY }).from(R).where(sql`not ${placed("live", sql`${R.id}`)}`),
    db.selectDistinct({ day: O.day }).from(O).where(
      or(
        and(eq(O.primaryKind, "excel"), sql`not exists (select 1 from ${H} where ${H.id} = ${O.primaryId})`),
        and(eq(O.primaryKind, "contractor"), sql`not exists (select 1 from ${C} where ${C.id} = ${O.primaryId})`),
      ),
    ),
    db
      .selectDistinct({ day: O.day })
      .from(S)
      .innerJoin(O, eq(O.id, S.operationId))
      .where(
        or(
          and(eq(S.kind, "excel"), sql`not exists (select 1 from ${H} where ${H.id} = ${S.sourceId})`),
          and(eq(S.kind, "contractor"), sql`not exists (select 1 from ${C} where ${C.id} = ${S.sourceId})`),
        ),
      ),
    db.selectDistinct({ day: V.day }).from(V).where(
      or(
        and(eq(V.sourceKind, "excel"), sql`not exists (select 1 from ${H} where ${H.id} = ${V.sourceId})`),
        and(eq(V.sourceKind, "contractor"), sql`not exists (select 1 from ${C} where ${C.id} = ${V.sourceId})`),
      ),
    ),
    db.selectDistinct({ day: V.day }).from(V).where(sql`left(${V.candidatesHash}, ${FINGERPRINT_PREFIX.length}) <> ${FINGERPRINT_PREFIX}`),
    daysWithAnotherContractorList(),
  ]);
  return uniqueDays([...excel, ...contractor, ...live, ...orphanOps, ...orphanLinks, ...orphanReviews, ...oldPrints, ...otherLists].map((r) => r.day));
}

/** Everything a previous run of the server may have left unfinished. */
export async function refreshUnsettled(): Promise<number> {
  return refreshChanges(await unsettledDays());
}

/** Every day any source or operation has — after the one-time reset, and in tests. */
export async function refreshAll(): Promise<number> {
  const [live, excel, contractor, ops, reviews] = await Promise.all([
    db.selectDistinct({ day: LOCAL_DAY }).from(R),
    db.selectDistinct({ day: H.day }).from(H),
    db.selectDistinct({ day: C.tripDate }).from(C),
    db.selectDistinct({ day: O.day }).from(O),
    db.selectDistinct({ day: V.day }).from(V),
  ]);
  return refreshDays([...live, ...excel, ...contractor, ...ops, ...reviews].map((r) => r.day));
}

/**
 * The cheap half of bringing older operations level. One written before an
 * operation carried a list of contractors has its one name only as text, and
 * the list a filter looks in is filled from it — in one statement, so a
 * database of any size is searchable by contractor at once.
 *
 * That name is the whole list for all but a haul two contractors were decided
 * to share, which kept the name of one of them. Such a list — filled here or
 * by an earlier start — is found beside its sources by `unsettledDays`, and
 * the day is resolved again; run this before it, never instead of it.
 */
export async function fillContractorNames(): Promise<number> {
  const done = await db
    .update(O)
    .set({ contractorNames: sql`array[${O.contractorName}]` })
    .where(and(isNotNull(O.contractorName), sql`cardinality(${O.contractorNames}) = 0`))
    .returning({ id: O.id });
  return done.length;
}

/**
 * Start-up work, in the background: the layer is brought level with its
 * sources. The lists of contractors are filled first, so that only the days
 * where a list still disagrees with its sources are resolved again. Both
 * steps look at what is stored, not at whether they ran before: a start that
 * finds nothing to put right changes nothing.
 */
export async function startHaulingOperations(): Promise<void> {
  try {
    const named = await fillContractorNames();
    if (named) logger.info({ operations: named }, "contractor lists of hauling operations filled");
    const days = await refreshUnsettled();
    if (days) logger.info({ days }, "hauling operations resolved at start-up");
  } catch (err) {
    logger.error({ err }, "Resolving the hauling operations at start-up failed");
  }
}
