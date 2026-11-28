/**
 * Daşınma — which source rows are the same operation.
 *
 * Pure: the sources of one day and one vehicle go in, the operations they
 * make and the doubtful matches come out. The same input always gives the
 * same output, so running it again changes nothing.
 *
 * The rules, in the order they are applied:
 *  1. Every live receipt is an operation of its own.
 *  2. Workbook rows, sheet by sheet. Two rows of one sheet are two trips and
 *     are never joined with each other.
 *     - A row with a receipt number is the operation that carries the same
 *       number. Different figures under one number, several operations with
 *       it, or the number repeated inside the sheet go to review.
 *     - A row whose number no operation carries is never joined with an
 *       operation that carries another number.
 *     - Otherwise the row is paired with an operation of exactly the same
 *       content (place, quantity, unit, trips), one to one.
 *     - Rows left over while operations of the bucket are left over too may
 *       be those operations with other figures: review. Rows left over alone
 *       are operations of their own.
 *     - Without a vehicle number nothing is paired by content: review.
 *  3. Contractor lines, sheet by sheet of every file.
 *     - The same line of the same contractor in another file is the same
 *       line. Another contractor, or other figures, for the same vehicle and
 *       day go to review — also when the first contractor's line is not an
 *       operation of its own but a source of receipts or workbook rows: two
 *       contractors never share a trip without a decision.
 *     - Against receipts and workbook rows a line is compared by trips and
 *       volume: per place when every operation falls under exactly one line,
 *       else by the totals of the bucket. Equal — the lines are sources of
 *       those operations and add nothing; different (or the volume cannot be
 *       compared) — review.
 *     - With nothing to compare with, a line is an operation of its own.
 *
 * A row in review is not counted. A decision is looked up by the key of the
 * row and the fingerprint of the comparison: the values of the row and of
 * every operation it was compared with that a match is judged by. A receipt
 * printed again or the same file imported again leaves the fingerprint as it
 * was; a quantity, unit, place, project, trip count or receipt number that
 * changed on either side makes it another comparison, and the row is asked
 * about again.
 */
import { createHash } from "node:crypto";
import type { HaulingMatchMode, HaulingSourceKind } from "@workspace/db";
import { normText } from "../../imports/parse";

export type SourceRef = { kind: HaulingSourceKind; id: number; key: string };

export type LiveSource = SourceRef & {
  kind: "live";
  receiptNo: string | null;
  project: string | null;
  point: string | null;
  quantity: number | null;
  unit: string | null;
};

export type ExcelSource = SourceRef & {
  kind: "excel";
  sheetId: number;
  /** session id, sheet number, row number — the order rows are taken in */
  order: [number, number, number];
  receiptNo: string | null;
  project: string | null;
  point: string | null;
  quantity: number | null;
  unit: string | null;
  trips: number;
};

export type ContractorSource = SourceRef & {
  kind: "contractor";
  fileId: number;
  sheetName: string;
  rowNo: number;
  contractor: string;
  project: string | null;
  fromPlace: string | null;
  toPlace: string | null;
  trips: number;
  volume: number;
};

export type Source = LiveSource | ExcelSource | ContractorSource;

export type Decision = { decision: "same" | "separate"; targetKey: string | null };
export type DecisionLookup = (sourceKey: string, candidatesHash: string) => Decision | undefined;

export type PlannedOperation = { primary: SourceRef; sources: SourceRef[] };
export type PlannedReview = {
  source: SourceRef;
  reasonCode: string;
  mode: HaulingMatchMode;
  /** primary sources of the operations the row may repeat, by key */
  candidates: SourceRef[];
  hash: string;
};
/** `record` — the row made an operation; `duplicate` — it is one more source of an existing one; `review` — it waits. */
export type SourceVerdict = { outcome: "record" | "duplicate" | "review"; code: string };

export type BucketInput = {
  /** Normalised vehicle number; empty — the sources have none. */
  plate: string;
  live: LiveSource[];
  excel: ExcelSource[];
  contractor: ContractorSource[];
};
export type BucketResult = {
  operations: PlannedOperation[];
  reviews: PlannedReview[];
  /** by source key; live receipts are always `record` and are not listed */
  verdicts: Map<string, SourceVerdict>;
};

/** The unit a contractor volume is in. */
export const CONTRACTOR_UNIT = "m³";

const CUBIC = new Set(["m³", "m3", "м³", "м3", "kub", "kub m", "kub metr", "kubmetr", "kub.m", "куб", "куб.м", "кубометр"]);

/** Whether a unit, as written, is the cubic metre. Used for comparing only — the spelling is kept. */
export function isCubicUnit(unit: string | null | undefined): boolean {
  return CUBIC.has(normText(unit).replace(/\s+/g, " "));
}

/** Marks what a fingerprint is made of. An answer kept under an older make-up is not found: the row is asked about again. */
export const FINGERPRINT_PREFIX = "v2:";

const refOf = (s: SourceRef): SourceRef => ({ kind: s.kind, id: s.id, key: s.key });
const normNo = (no: string | null): string => normText(no).replace(/\s+/g, "");
const thousandths = (n: number | null): string => (n === null ? "" : String(Math.round(n * 1000)));

/** The values of a source a match is judged by — as written, apart from case and spacing. */
function valuesOf(s: Source): string {
  if (s.kind === "contractor") return ["contractor", normText(s.contractor), contractorContent(s)].join("|");
  return [s.kind, normNo(s.receiptNo), normText(s.project), normText(s.point), thousandths(s.quantity), normText(s.unit), s.kind === "excel" ? s.trips : 1].join("|");
}

/** The fingerprint of one comparison: the row, the operations it may repeat and the values both sides were judged by. */
export function comparisonHash(source: { key: string; values: string }, candidates: { key: string; values: string }[]): string {
  const lines = [`${source.key}=${source.values}`, ...candidates.map((c) => `${c.key}=${c.values}`).sort()];
  return FINGERPRINT_PREFIX + createHash("sha1").update(lines.join("\n")).digest("hex");
}
const same = (a: number, b: number): boolean => Math.abs(a - b) < 0.0005;
const byKey = (a: SourceRef, b: SourceRef): number => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

type Op = {
  primary: SourceRef;
  sources: SourceRef[];
  origin: HaulingSourceKind;
  receiptNos: Set<string>;
  project: string;
  point: string;
  quantity: number | null;
  unit: string | null;
  trips: number;
  /** workbook sheets that already have a row in the operation */
  sheets: Set<number>;
  /** contractor file sheets that already have a line in the operation */
  groups: Set<string>;
  /** set for an operation made from a contractor line */
  contractor: string | null;
  contractorContent: string | null;
  /** contractors whose lines are sources of the operation, whatever it was made from */
  claims: Set<string>;
  /** the values of the primary source, for the fingerprint of a comparison */
  values: string;
};

/** Two readings agree on a value when both give it and it is equal; a value one of them lacks decides nothing. */
function textAgrees(a: string, b: string): boolean {
  return !a || !b || a === b;
}

/** Exactly the same content: place, quantity, unit and trips. */
function sameContent(x: ExcelSource, o: Op): boolean {
  if (x.trips !== o.trips) return false;
  if (x.quantity === null || o.quantity === null ? x.quantity !== o.quantity : !same(x.quantity, o.quantity)) return false;
  if (!textAgrees(normText(x.unit), normText(o.unit))) return false;
  return textAgrees(normText(x.project), o.project) && textAgrees(normText(x.point), o.point);
}

/** Under one receipt number: the figures both sides give must be equal. */
function sameFigures(x: ExcelSource, o: Op): boolean {
  if (x.trips !== o.trips) return false;
  if (x.quantity !== null && o.quantity !== null && !same(x.quantity, o.quantity)) return false;
  return textAgrees(normText(x.unit), normText(o.unit));
}

const contractorContent = (c: ContractorSource): string =>
  [normText(c.project), normText(c.fromPlace), normText(c.toPlace), c.trips, Math.round(c.volume * 1000)].join("|");
const groupOf = (c: ContractorSource): string => `${c.fileId}:${c.sheetName}`;

export function resolveBucket(input: BucketInput, decisions: DecisionLookup): BucketResult {
  const ops: Op[] = [];
  const reviews: PlannedReview[] = [];
  const verdicts = new Map<string, SourceVerdict>();

  const blank = (s: Source): Op => ({
    primary: refOf(s),
    sources: [refOf(s)],
    origin: s.kind,
    receiptNos: new Set(),
    project: "",
    point: "",
    quantity: null,
    unit: null,
    trips: 1,
    sheets: new Set(),
    groups: new Set(),
    contractor: null,
    contractorContent: null,
    claims: new Set(),
    values: valuesOf(s),
  });

  const ownExcel = (x: ExcelSource, code: string): void => {
    const op = blank(x);
    const no = normNo(x.receiptNo);
    if (no) op.receiptNos.add(no);
    op.project = normText(x.project);
    op.point = normText(x.point);
    op.quantity = x.quantity;
    op.unit = x.unit;
    op.trips = x.trips;
    op.sheets.add(x.sheetId);
    ops.push(op);
    verdicts.set(x.key, { outcome: "record", code });
  };
  const attachExcel = (x: ExcelSource, op: Op, code: string): void => {
    op.sources.push(refOf(x));
    op.sheets.add(x.sheetId);
    const no = normNo(x.receiptNo);
    if (no) op.receiptNos.add(no);
    verdicts.set(x.key, { outcome: "duplicate", code });
  };
  const ownContractor = (c: ContractorSource, code: string): void => {
    const op = blank(c);
    op.project = normText(c.project);
    op.point = normText(c.toPlace);
    op.quantity = c.volume;
    op.unit = CONTRACTOR_UNIT;
    op.trips = c.trips;
    op.groups.add(groupOf(c));
    op.contractor = normText(c.contractor);
    op.contractorContent = contractorContent(c);
    op.claims.add(op.contractor);
    ops.push(op);
    verdicts.set(c.key, { outcome: "record", code });
  };
  const linkContractor = (c: ContractorSource, targets: Op[], code: string): void => {
    for (const op of targets) {
      op.sources.push(refOf(c));
      op.groups.add(groupOf(c));
      op.claims.add(normText(c.contractor));
    }
    verdicts.set(c.key, { outcome: "duplicate", code });
  };

  /** A doubtful match: the kept decision is applied, else the row waits and is not counted. */
  const doubt = (s: ExcelSource | ContractorSource, candidates: Op[], reasonCode: string, mode: HaulingMatchMode): void => {
    const list = candidates.map((o) => o.primary).sort(byKey);
    const hash = comparisonHash(
      { key: s.key, values: valuesOf(s) },
      candidates.map((o) => ({ key: o.primary.key, values: o.values })),
    );
    const decided = decisions(s.key, hash);
    if (decided?.decision === "separate") {
      if (s.kind === "excel") ownExcel(s, "decided_separate");
      else ownContractor(s, "decided_separate");
      return;
    }
    if (decided?.decision === "same") {
      if (s.kind === "contractor" && mode === "all") return linkContractor(s, candidates, "decided_same");
      const target = candidates.find((o) => o.primary.key === decided.targetKey) ?? (candidates.length === 1 ? candidates[0] : undefined);
      if (target) {
        if (s.kind === "excel") attachExcel(s, target, "decided_same");
        else linkContractor(s, [target], "decided_same");
        return;
      }
    }
    reviews.push({ source: refOf(s), reasonCode, mode, candidates: list, hash });
    verdicts.set(s.key, { outcome: "review", code: reasonCode });
  };

  // ---- 1. live receipts
  for (const l of [...input.live].sort(byKey)) {
    const op = blank(l);
    const no = normNo(l.receiptNo);
    if (no) op.receiptNos.add(no);
    op.project = normText(l.project);
    op.point = normText(l.point);
    op.quantity = l.quantity;
    op.unit = l.unit;
    ops.push(op);
  }

  // ---- 2. workbook rows, sheet by sheet
  const sheets = new Map<number, ExcelSource[]>();
  for (const x of [...input.excel].sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || a.order[2] - b.order[2] || byKey(a, b))) {
    const rows = sheets.get(x.sheetId) ?? [];
    rows.push(x);
    sheets.set(x.sheetId, rows);
  }
  for (const [sheetId, rows] of sheets) {
    const outside = (o: Op): boolean => !o.sheets.has(sheetId);
    const byContent: ExcelSource[] = [];
    for (const x of rows) {
      const no = normNo(x.receiptNo);
      const withNo = no ? ops.filter((o) => o.receiptNos.has(no)) : [];
      if (!withNo.length) {
        byContent.push(x);
        continue;
      }
      const free = withNo.filter(outside);
      if (!free.length) doubt(x, withNo, "receipt_repeats", "one_of");
      else if (withNo.length > 1) doubt(x, withNo, "receipt_several", "one_of");
      else if (sameFigures(x, free[0]!)) attachExcel(x, free[0]!, "same_receipt");
      else doubt(x, free, "receipt_figures_differ", "one_of");
    }

    /** An operation that carries another receipt number is not the row; one without a number may be. */
    const comparable = (x: ExcelSource, o: Op): boolean => outside(o) && (!normNo(x.receiptNo) || o.receiptNos.size === 0);
    const leftover: ExcelSource[] = [];
    for (const x of byContent) {
      const equal = ops.filter((o) => comparable(x, o) && sameContent(x, o));
      if (!input.plate) {
        if (equal.length) doubt(x, equal, "no_plate", "one_of");
        else leftover.push(x);
      } else if (equal.length) attachExcel(x, equal[0]!, "same_content");
      else leftover.push(x);
    }
    // operations of the bucket that got no row of this sheet, as they are before the leftovers are placed
    const open = ops.filter(outside);
    for (const x of leftover) {
      const candidates = input.plate ? open.filter((o) => comparable(x, o)) : [];
      if (candidates.length) doubt(x, candidates, "figures_differ", "one_of");
      else ownExcel(x, "own_operation");
    }
  }

  // ---- 3. contractor lines, sheet by sheet of every file
  const groups = new Map<string, ContractorSource[]>();
  for (const c of [...input.contractor].sort((a, b) => a.fileId - b.fileId || (a.sheetName < b.sheetName ? -1 : a.sheetName > b.sheetName ? 1 : 0) || a.rowNo - b.rowNo || byKey(a, b))) {
    const rows = groups.get(groupOf(c)) ?? [];
    rows.push(c);
    groups.set(groupOf(c), rows);
  }
  for (const [group, rows] of groups) {
    const outside = (o: Op): boolean => !o.groups.has(group);
    // the same line of the same contractor in another file
    const rest: ContractorSource[] = [];
    for (const c of rows) {
      const twin = ops.find(
        (o) => o.origin === "contractor" && outside(o) && o.contractor === normText(c.contractor) && o.contractorContent === contractorContent(c),
      );
      if (twin) linkContractor(c, [twin], "same_contractor_row");
      else rest.push(c);
    }
    if (!rest.length) continue;

    // other contractor lines for the same vehicle and day that are not this sheet's own
    const others = ops.filter((o) => o.origin === "contractor" && outside(o));
    if (others.length) {
      for (const c of rest) {
        const sameContractor = others.some((o) => o.contractor === normText(c.contractor));
        doubt(c, others, sameContractor ? "contractor_figures_differ" : "other_contractor", "one_of");
      }
      continue;
    }

    const counted = ops.filter((o) => o.origin !== "contractor");
    if (!counted.length) {
      for (const c of rest) ownContractor(c, "own_operation");
      continue;
    }

    // receipts or workbook rows another contractor's line is already a source of: the same trips are not
    // given to a second contractor on equal figures alone
    const disputed = rest.filter((c) => counted.some((o) => [...o.claims].some((name) => name !== normText(c.contractor))));
    if (disputed.length) {
      const claimed = [...counted];
      for (const c of disputed) doubt(c, claimed, "other_contractor", "all");
      if (disputed.length === rest.length) continue;
      rest.splice(0, rest.length, ...rest.filter((c) => !disputed.includes(c)));
    }

    const measurable = counted.every((o) => o.quantity !== null && isCubicUnit(o.unit));
    const totals = (list: Op[]) => ({ trips: list.reduce((a, o) => a + o.trips, 0), volume: list.reduce((a, o) => a + (o.quantity ?? 0), 0) });
    const equals = (c: { trips: number; volume: number }, list: Op[]): boolean => {
      const t = totals(list);
      return list.length > 0 && c.trips === t.trips && same(c.volume, t.volume);
    };

    if (measurable) {
      // per place: every operation falls under exactly one line and every line equals its operations
      const under = (c: ContractorSource, o: Op): boolean =>
        (!!o.project && o.project === normText(c.project)) || (!!o.point && o.point === normText(c.toPlace));
      const split = new Map<ContractorSource, Op[]>(rest.map((c) => [c, []]));
      let clean = rest.length > 1;
      for (const o of counted) {
        const lines = rest.filter((c) => under(c, o));
        if (lines.length !== 1) {
          clean = false;
          break;
        }
        split.get(lines[0]!)!.push(o);
      }
      if (clean && rest.every((c) => equals(c, split.get(c)!))) {
        for (const c of rest) linkContractor(c, split.get(c)!, "within_totals");
        continue;
      }
      const sum = { trips: rest.reduce((a, c) => a + c.trips, 0), volume: rest.reduce((a, c) => a + c.volume, 0) };
      if (equals(sum, counted)) {
        for (const c of rest) linkContractor(c, counted, "within_totals");
        continue;
      }
    }
    // the candidates are fixed before any decision of this sheet is applied
    const candidates = [...counted];
    for (const c of rest) doubt(c, candidates, measurable ? "totals_differ" : "unit_differs", "all");
  }

  return {
    operations: ops.map((o) => ({ primary: o.primary, sources: [...o.sources].sort(byKey) })),
    reviews,
    verdicts,
  };
}
