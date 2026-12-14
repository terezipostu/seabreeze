/**
 * Daşınma — what the screens read about operations and their sources, and the
 * «Yoxlama» list: source rows that may repeat an operation already counted.
 *
 * A row on the list is not counted until somebody decides. The decision is
 * kept by what the row is and what it was compared with, so importing the
 * same file again does not ask twice; the day is resolved again in the same
 * transaction, so the figures follow the decision at once.
 */
import { combine, selectedRows } from "../../summary-query";
import { and, asc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  db,
  contractorReportFilesTable,
  contractorReportRowsTable,
  haulingHistoryRowsTable,
  haulingMatchDecisionsTable,
  haulingMatchReviewsTable,
  haulingOperationSourcesTable,
  haulingOperationsTable,
  haulingReceiptsTable,
  importRowsTable,
  importSessionsTable,
  importSheetsTable,
  type HaulingMatchDecision,
  type HaulingMatchReviewRow,
  type HaulingSourceKind,
  type User,
} from "@workspace/db";
import { logActivity } from "../../activity";
import { bakuDateString } from "../../time";
import { haulingReasonLabel } from "../history/parse";
import { HaulingError } from "../sync";
import { loadOperationView, serializeReceipt } from "../queries";
import { CONTRACTOR_UNIT } from "./match";
import { lockResolver, refreshDaysIn } from "./resolve";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const O = haulingOperationsTable;
const S = haulingOperationSourcesTable;
const V = haulingMatchReviewsTable;
const D = haulingMatchDecisionsTable;
const R = haulingReceiptsTable;
const H = haulingHistoryRowsTable;
const C = contractorReportRowsTable;
const F = contractorReportFilesTable;

type Ref = { kind: HaulingSourceKind; id: number };
type InsertHaulingMatchDecision = typeof haulingMatchDecisionsTable.$inferInsert;
const refKey = (r: Ref): string => `${r.kind}:${r.id}`;

/** One source row with where it was read from and its values as read. */
export type SourceRowView = {
  kind: HaulingSourceKind;
  id: number;
  primary: boolean;
  operationId: number | null;
  sessionId: number | null;
  fileId: number | null;
  fileName: string | null;
  sheetName: string | null;
  rowNo: number | null;
  day: string;
  unloadedAt: Date | null;
  receiptNo: string | null;
  plateNumber: string | null;
  driverName: string | null;
  projectName: string | null;
  pointName: string | null;
  fromPlace: string | null;
  transportTypeName: string | null;
  contractorName: string | null;
  quantity: number | null;
  unitName: string | null;
  trips: number;
};

const idsOf = (refs: Ref[], kind: HaulingSourceKind): number[] => [...new Set(refs.filter((r) => r.kind === kind).map((r) => r.id))];

/** The source rows behind the given references; a row that is gone is simply absent. */
async function loadSourceRows(refs: Ref[]): Promise<Map<string, SourceRowView>> {
  const out = new Map<string, SourceRowView>();
  const live = idsOf(refs, "live");
  const excel = idsOf(refs, "excel");
  const contractor = idsOf(refs, "contractor");
  const blank = { primary: false, operationId: null, sessionId: null, fileId: null, fileName: null, sheetName: null, rowNo: null } as const;

  if (live.length) {
    for (const r of await db.select().from(R).where(inArray(R.id, live))) {
      out.set(refKey({ kind: "live", id: r.id }), {
        ...blank,
        kind: "live",
        id: r.id,
        day: bakuDateString(r.unloadedAt),
        unloadedAt: r.unloadedAt,
        receiptNo: r.receiptNo,
        plateNumber: r.plateNumber,
        driverName: r.driverName,
        projectName: r.projectName,
        pointName: r.pointName,
        fromPlace: null,
        transportTypeName: r.transportTypeName,
        contractorName: null,
        quantity: r.quantity,
        unitName: r.unitName,
        trips: 1,
      });
    }
  }
  if (excel.length) {
    const rows = await db
      .select({ h: H, rowNo: importRowsTable.rowNo, sheetName: importSheetsTable.name, sheetNo: importSheetsTable.sheetNo, fileName: importSessionsTable.fileName })
      .from(H)
      .innerJoin(importRowsTable, eq(importRowsTable.id, H.rowId))
      .innerJoin(importSheetsTable, eq(importSheetsTable.id, H.sheetId))
      .innerJoin(importSessionsTable, eq(importSessionsTable.id, H.sessionId))
      .where(inArray(H.id, excel));
    for (const { h, rowNo, sheetName, sheetNo, fileName } of rows) {
      out.set(refKey({ kind: "excel", id: h.id }), {
        ...blank,
        kind: "excel",
        id: h.id,
        sessionId: h.sessionId,
        fileName,
        sheetName: sheetName ?? `${sheetNo}-ci vərəq`,
        rowNo,
        day: h.day,
        unloadedAt: h.unloadedAt,
        receiptNo: h.receiptNo,
        plateNumber: h.plateNumber,
        driverName: h.driverName,
        projectName: h.projectName,
        pointName: h.pointName,
        fromPlace: null,
        transportTypeName: h.transportTypeName,
        contractorName: h.contractorName,
        quantity: h.quantity,
        unitName: h.unitName,
        trips: h.trips,
      });
    }
  }
  if (contractor.length) {
    const rows = await db.select({ c: C, fileName: F.fileName }).from(C).innerJoin(F, eq(F.id, C.fileId)).where(inArray(C.id, contractor));
    for (const { c, fileName } of rows) {
      out.set(refKey({ kind: "contractor", id: c.id }), {
        ...blank,
        kind: "contractor",
        id: c.id,
        fileId: c.fileId,
        fileName,
        sheetName: c.sheetName,
        rowNo: c.rowNo,
        day: c.tripDate,
        unloadedAt: null,
        receiptNo: null,
        plateNumber: c.plateNumber,
        driverName: null,
        projectName: c.project,
        pointName: c.toPlace,
        fromPlace: c.fromPlace,
        transportTypeName: null,
        contractorName: c.contractorName,
        quantity: c.volume,
        unitName: CONTRACTOR_UNIT,
        trips: c.trips,
      });
    }
  }
  return out;
}

const KIND_ORDER: Record<HaulingSourceKind, number> = { live: 0, excel: 1, contractor: 2 };

// ---------------------------------------------------------------- one operation

/** An operation with every source row it stands for — the one its values come from first. */
export async function getOperation(id: number) {
  const view = await loadOperationView(id);
  if (!view) throw new HaulingError(404, "Əməliyyat tapılmadı");
  const links = await db.select({ kind: S.kind, id: S.sourceId }).from(S).where(eq(S.operationId, id));
  const rows = await loadSourceRows(links);
  const sources = links
    .flatMap((l) => {
      const row = rows.get(refKey(l));
      return row ? [{ ...row, operationId: id, primary: l.kind === view.primaryKind && l.id === view.primaryId }] : [];
    })
    .sort((a, b) => Number(b.primary) - Number(a.primary) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.id - b.id);
  return { operation: serializeReceipt(view), sources };
}

// ---------------------------------------------------------------- filter lists

const byName = (a: string, b: string): number => a.localeCompare(b, "az");

/** The names the operations of a period carry (all of them when no period is given), exactly as written. */
export async function listFilterNames(period: { dateFrom?: string; dateTo?: string } = {}) {
  const within = and(period.dateFrom ? gte(O.day, period.dateFrom) : undefined, period.dateTo ? lte(O.day, period.dateTo) : undefined);
  // Keep the visible options and their ADS identities in one snapshot.
  type Named = { name: string; id: string | null };
  const names = (col: AnyPgColumn, id: AnyPgColumn) => sql`(
    select coalesce(json_agg(n), '[]'::json) from (
      select distinct ${col} as name, ${id} as id from ${O} where ${and(isNotNull(col), within)!}
    ) n
  )`;
  const result = await db.execute<{
    points: Named[]; projects: Named[]; transport_types: Named[]; contractors: string[];
  }>(sql`
    select
      ${names(O.pointName, O.pointExtId)} as points,
      ${names(O.projectName, O.projectExtId)} as projects,
      ${names(O.transportTypeName, O.transportTypeExtId)} as transport_types,
      array(select distinct unnest(${O.contractorNames})
        from ${O} where ${within ?? sql`true`}) as contractors
  `);
  const row = result.rows[0]!;
  const sorted = (values: string[]) => [...new Set(values.filter(n => n.trim()))].sort(byName);
  // Unlinked imports and conflicting names for a single ID cannot prove a rename.
  const byId = (rows: Named[]) => {
    const names = new Map<string, string | null>();
    for (const { id, name } of rows) {
      if (id && name.trim()) names.set(id, names.has(id) && names.get(id) !== name ? null : name);
    }
    return Object.fromEntries([...names].filter((pair): pair is [string, string] => pair[1] !== null));
  };
  return {
    points: sorted(row.points.map(r => r.name)),
    projects: sorted(row.projects.map(r => r.name)),
    transportTypes: sorted(row.transport_types.map(r => r.name)),
    contractors: sorted(row.contractors),
    namesById: { point: byId(row.points), project: byId(row.projects), transportType: byId(row.transport_types) },
  };
}

// ---------------------------------------------------------------- «Yoxlama»

export function matchReviewCountQuery() {
  const fields = { total: sql<number>`count(*)::int` };
  return combine([selectedRows(fields, db.select(fields).from(V))], ([row]) => row?.total ?? 0);
}

export function countMatchReviews() {
  return matchReviewCountQuery().run();
}

export async function listMatchReviews(page: number, pageSize: number) {
  const total = await countMatchReviews();
  const reviews = await db
    .select()
    .from(V)
    .orderBy(asc(V.day), asc(V.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const refs: Ref[] = reviews.flatMap((r) => [{ kind: r.sourceKind, id: r.sourceId }, ...r.candidates.map((c) => ({ kind: c.kind, id: c.id }))]);
  const rows = await loadSourceRows(refs);
  // The operation a candidate row is counted as: the one whose values come from it.
  const candidates = reviews.flatMap((r) => r.candidates);
  const operationOf = new Map<string, number>();
  for (const kind of ["live", "excel", "contractor"] as const) {
    const ids = idsOf(candidates, kind);
    if (!ids.length) continue;
    for (const o of await db.select({ id: O.id, primaryId: O.primaryId }).from(O).where(and(eq(O.primaryKind, kind), inArray(O.primaryId, ids))))
      operationOf.set(refKey({ kind, id: o.primaryId }), o.id);
  }
  const items = reviews.flatMap((r) => {
    const source = rows.get(refKey({ kind: r.sourceKind, id: r.sourceId }));
    if (!source) return [];
    return [
      {
        id: r.id,
        token: r.candidatesHash,
        day: r.day,
        reasonCode: r.reasonCode,
        reason: haulingReasonLabel(r.reasonCode),
        mode: r.mode,
        source,
        candidates: r.candidates.flatMap((c) => {
          const row = rows.get(refKey(c));
          return row ? [{ ...row, primary: true, operationId: operationOf.get(refKey(c)) ?? null }] : [];
        }),
      },
    ];
  });
  return { items, total, page, pageSize };
}

const GONE = "Seçilmiş sətirlərdən bəziləri artıq bu siyahıda deyil. Siyahını yenidən açıb davam edin.";
const CHANGED = "Seçilmiş sətirlərin tutuşdurulduğu məlumat siz baxandan sonra dəyişib. Heç bir qərar yazılmadı — siyahı yeniləndi, sətirlərə yenidən baxıb qərar verin.";
const NEEDS_TARGET = "Sətrin bir neçə namizədi var: onun hansı əməliyyatla eyni olduğu seçilməlidir.";

/** The key a «same» decision points at: none for a line that is the sum of all its candidates, else the chosen operation. */
async function targetKeyOf(tx: Tx, review: HaulingMatchReviewRow, targetOperationId: number | undefined): Promise<string | null> {
  if (review.mode === "all") return null;
  if (review.candidates.length === 1) return review.candidates[0]!.key;
  if (!targetOperationId) throw new HaulingError(409, NEEDS_TARGET);
  const [op] = await tx.select({ kind: O.primaryKind, primaryId: O.primaryId }).from(O).where(eq(O.id, targetOperationId));
  const chosen = op ? review.candidates.find((c) => c.kind === op.kind && c.id === op.primaryId) : undefined;
  if (!chosen) throw new HaulingError(409, NEEDS_TARGET);
  return chosen.key;
}

/** A row on the list and the comparison it was shown with (`token` of the list). */
export type MatchDecisionRow = { id: number; token: string };
export type MatchDecisionInput = { rows: MatchDecisionRow[]; decision: HaulingMatchDecision; targetOperationId?: number };

/**
 * Applies one answer to the chosen rows. «same» — the row is an operation
 * already counted and adds nothing; «separate» — it is another operation and
 * is counted from now on.
 *
 * An answer is saved only for the comparison that was on the screen: every
 * row comes with the token it was listed with. The days are matched again
 * first, with every other resolver kept out; a row whose comparison is no
 * longer the listed one stops the whole request — nothing is saved, and the
 * list already shows the comparison as it is now.
 */
export async function decideMatchReviews(input: MatchDecisionInput, actor: User): Promise<{ decided: number; remaining: number }> {
  const tokens = new Map(input.rows.map((r) => [r.id, r.token]));
  const ids = [...tokens.keys()];
  if (!ids.length) throw new HaulingError(400, "Heç bir sətir seçilməyib");
  if (input.decision === "same" && input.targetOperationId && ids.length > 1)
    throw new HaulingError(400, "Əməliyyat seçimi yalnız bir sətir üçün verilə bilər");

  const listed = (rows: HaulingMatchReviewRow[]): boolean => rows.length === ids.length && rows.every((r) => tokens.get(r.id) === r.candidatesHash);
  const reviews = await db.transaction(async (tx): Promise<HaulingMatchReviewRow[] | null> => {
    await lockResolver(tx);
    const before = await tx.select().from(V).where(inArray(V.id, ids));
    if (before.length !== ids.length) throw new HaulingError(409, GONE);
    if (!listed(before)) return null;
    // a receipt may have changed since the day was last matched: the comparison is made again before it is answered
    await refreshDaysIn(tx, before.map((r) => r.day));
    const now = await tx.select().from(V).where(inArray(V.id, ids));
    if (!listed(now)) return null;

    const decisions: InsertHaulingMatchDecision[] = [];
    for (const r of now) {
      decisions.push({
        sourceKey: r.sourceKey,
        candidatesHash: r.candidatesHash,
        decision: input.decision,
        targetKey: input.decision === "same" ? await targetKeyOf(tx, r, input.targetOperationId) : null,
        // Super Admin leaves no trace.
        decidedById: actor.role === "super_admin" ? null : actor.id,
      });
    }
    for (const d of decisions) {
      await tx
        .insert(D)
        .values(d)
        .onConflictDoUpdate({ target: [D.sourceKey, D.candidatesHash], set: { decision: d.decision, targetKey: d.targetKey, decidedById: d.decidedById, createdAt: new Date() } });
    }
    await refreshDaysIn(tx, now.map((r) => r.day));
    return now;
  });
  // the transaction is kept: what the list shows next is the comparison as it is now
  if (!reviews) throw new HaulingError(409, CHANGED);

  const days = [...new Set(reviews.map((r) => r.day))].sort();
  await logActivity(actor, {
    action: "hauling.match.decide",
    entityType: "hauling_match",
    summary:
      input.decision === "same"
        ? `Daşınma yoxlaması: ${reviews.length} sətir artıq sayılmış əməliyyatla eyni qəbul edildi`
        : `Daşınma yoxlaması: ${reviews.length} sətir ayrı əməliyyat kimi qəbul edildi`,
    details: { decision: input.decision, rows: reviews.length, days, sources: reviews.slice(0, 50).map((r) => r.sourceKey) },
  });
  return { decided: reviews.length, remaining: await countMatchReviews() };
}
