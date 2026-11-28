/**
 * Source (ADS API v1) → panel field mapping. **This is the only file that
 * knows the shape of the source's answers.** The contract is the schema kept
 * in `docs/ads-api/ADS_API_v1_OpenAPI.json`:
 *
 *  - seven read-only resources, each a plain `GET {base}{path}`;
 *  - receipts and the five catalogs answer with a JSON array and take no
 *    query parameters; shifts answer with `{ total, page, pageSize, rows }`
 *    and take `from` / `to` (YYYY-MM-DD), `page` and `pageSize`;
 *  - the key travels in one header, `X-Api-Key`;
 *  - ids and counters come as numbers or as numeric strings — both are brought
 *    to one form here, before anything is compared or added up;
 *  - a name or a link that comes as null stays null: nothing is made up.
 *
 * A row that cannot be identified or placed in time (no id, no unloading
 * time, no quantity …) is refused with a `RowError`; the reason names the
 * field only, never a value.
 */
import type { HaulingResource, HaulingUnitQuantity } from "@workspace/db";

export const SOURCE_PATHS: Record<HaulingResource, string> = {
  points: "/api/v1/points",
  units: "/api/v1/units",
  transportTypes: "/api/v1/goods-types",
  peredoks: "/api/v1/axle-types",
  projects: "/api/v1/projects",
  shifts: "/api/v1/shifts",
  receipts: "/api/v1/receipts",
};

export const SOURCE_KEY_HEADER = "X-Api-Key";

/** The source's own default page size for shifts; sent explicitly. */
export const SHIFT_PAGE_SIZE = 100;

export function sourceHeaders(apiKey: string): Record<string, string> {
  return { Accept: "application/json", [SOURCE_KEY_HEADER]: apiKey };
}

/** Query of one shifts page. Receipts and catalogs have no query at all. */
export function shiftsQuery(window: { from: string | null; to: string }, page: number): Record<string, string> {
  const q: Record<string, string> = {};
  if (window.from) q["from"] = window.from;
  q["to"] = window.to;
  q["page"] = String(page);
  q["pageSize"] = String(SHIFT_PAGE_SIZE);
  return q;
}

export class RowError extends Error {}

export class ContractError extends Error {}

/** Receipts and catalogs: the answer must be a JSON array. */
export function asList(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  throw new ContractError("cavab JSON siyahısı deyil");
}

export type ShiftPage = { total: number | null; page: number | null; pageSize: number | null; rows: unknown[] };

/** Shifts: the answer must be `{ total, page, pageSize, rows }`. */
export function asShiftPage(body: unknown): ShiftPage {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ContractError("cavab səhifə obyekti deyil");
  const o = body as Obj;
  if (!Array.isArray(o["rows"])) throw new ContractError("cavabda «rows» siyahısı yoxdur");
  return { total: int(o["total"]), page: int(o["page"]), pageSize: int(o["pageSize"]), rows: o["rows"] };
}

// ---------------------------------------------------------------- values

type Obj = Record<string, unknown>;

/** Text as it came, outer blanks removed; null for nothing, an empty string or a non-text value. */
export function str(v: unknown): string | null {
  if (v === undefined || v === null || typeof v === "object" || typeof v === "boolean") return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

/**
 * One form for an id: `7`, `"7"` and `" 007 "` are all `"7"`. A text that is
 * not a whole number is kept as it is; anything else is no id.
 */
export function sourceId(v: unknown): string | null {
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : null;
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (s === "") return null;
  if (/^-?\d+$/.test(s)) return BigInt(s).toString();
  return s;
}

/** A number or a numeric text (`"25.5"`); anything else is null — never 0. */
export function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.trim();
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

/** A whole number (32-bit, what the counters are stored as) or its text; anything else (also `3.5`) is null. */
export function int(v: unknown): number | null {
  const n = num(v);
  return n !== null && Number.isInteger(n) && Math.abs(n) <= 2_147_483_647 ? n : null;
}

export function bool(v: unknown): boolean | null {
  return typeof v === "boolean" ? v : null;
}

const DATE_TIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * A date-time of the source. A value without its own offset is Baku time
 * (UTC+4) — the source works on Baku time, and reading such a value on the
 * server's clock would move it by four hours.
 */
export function date(v: unknown): Date | null {
  if (typeof v !== "string") return null;
  const m = DATE_TIME.exec(v.trim());
  if (!m) return null;
  const ms = (m[4] ?? "").slice(0, 3);
  const zone = m[5] ? (m[5].toUpperCase() === "Z" ? "Z" : m[5].length === 5 ? `${m[5].slice(0, 3)}:${m[5].slice(3)}` : m[5]) : "+04:00";
  const d = new Date(`${m[1]}T${m[2]}:${m[3] ?? "00"}${ms ? `.${ms}` : ""}${zone}`);
  return isNaN(d.getTime()) ? null : d;
}

/** A calendar day (`YYYY-MM-DD`, with or without a time after it). */
export function day(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(v.trim());
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  return isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== `${m[1]}-${m[2]}-${m[3]}` ? null : `${m[1]}-${m[2]}-${m[3]}`;
}

/** Lower case that survives the dotted «İ» (it would otherwise become «i» + a combining dot). */
function fold(s: string): string {
  return s.trim().replace(/İ/g, "i").toLowerCase();
}

const ACTIVE_WORDS = new Set(["active", "aktiv", "enabled"]);
const INACTIVE_WORDS = new Set(["inactive", "passive", "passiv", "deaktiv", "qeyri-aktiv", "disabled", "blocked", "deleted"]);

/** What a catalog status means when its wording is known; null when it is not — nothing is assumed. */
export function activeFromStatus(status: string | null): boolean | null {
  if (status === null) return null;
  const s = fold(status);
  if (ACTIVE_WORDS.has(s)) return true;
  if (INACTIVE_WORDS.has(s)) return false;
  return null;
}

// «AÇIQ» and «BAĞLI» in capitals lower-case to «açiq» and «bağli» outside an Azerbaijani locale.
const OPEN_WORDS = new Set(["open", "opened", "active", "açıq", "açiq", "aciq"]);
const CLOSED_WORDS = new Set(["closed", "close", "ended", "finished", "bağlı", "bağli", "bagli"]);

/** Open or closed: by the status wording when it is known, otherwise by whether the shift has an end time. */
export function shiftStatus(status: string | null, endedAt: Date | null): "open" | "closed" {
  if (status !== null) {
    const s = fold(status);
    if (OPEN_WORDS.has(s)) return "open";
    if (CLOSED_WORDS.has(s)) return "closed";
  }
  return endedAt ? "closed" : "open";
}

function obj(raw: unknown): Obj {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new RowError("sətir obyekt deyil");
  return raw as Obj;
}

function requireId(o: Obj): string {
  const id = sourceId(o["id"]);
  if (id === null) throw new RowError("«id» yoxdur");
  return id;
}

// ---------------------------------------------------------------- mapped shapes

type Status = { status: string | null; isActive: boolean | null };

export type MappedPoint = Status & { extId: string; name: string | null; phone: string | null; address: string | null };
export type MappedUnit = Status & { extId: string; name: string | null };
export type MappedTransportType = Status & {
  extId: string; name: string | null; unitExtId: string | null; unitName: string | null; pointExtIds: string[]; allPoints: boolean | null;
};
export type MappedPeredok = Status & { extId: string; name: string | null; standardQuantity: number | null };
export type MappedProject = Status & { extId: string; name: string | null; transportTypeExtId: string | null };
export type MappedShift = {
  extId: string; shiftNo: number | null; shiftDate: string | null; title: string | null;
  pointExtId: string | null; pointName: string | null; operatorName: string | null;
  startedAt: Date; endedAt: Date | null; statusText: string | null; status: "open" | "closed";
  unloadCount: number | null; totals: HaulingUnitQuantity[];
};
export type MappedReceipt = {
  extId: string; receiptNo: string | null; unloadedAt: Date; createdAtExt: Date | null;
  pointExtId: string | null; pointName: string | null; shiftExtId: string | null; shiftNo: number | null;
  isCardless: boolean | null; cardExtId: string | null; cardlessCardExtId: string | null; cardNo: string | null;
  plateNumber: string | null; driverName: string | null; driverPhone: string | null;
  peredokExtId: string | null; peredokName: string | null;
  projectExtId: string | null; projectName: string | null; transportTypeExtId: string | null; transportTypeName: string | null;
  unitName: string | null; quantity: number; tripNo: number | null; printCount: number | null; lastPrintedAt: Date | null;
  note: string | null; operatorName: string | null;
};

function status(o: Obj): Status {
  const s = str(o["status"]);
  return { status: s, isActive: activeFromStatus(s) };
}

// ---------------------------------------------------------------- the seven resources

/** GET /api/v1/points — id, name, address, phone, status */
export const mapPoint = (raw: unknown): MappedPoint => {
  const o = obj(raw);
  return { extId: requireId(o), name: str(o["name"]), phone: str(o["phone"]), address: str(o["address"]), ...status(o) };
};

/** GET /api/v1/units — id, name, status */
export const mapUnit = (raw: unknown): MappedUnit => {
  const o = obj(raw);
  return { extId: requireId(o), name: str(o["name"]), ...status(o) };
};

/** GET /api/v1/goods-types — id, name, unitId, unit, status, allPoints, pointIds */
export const mapTransportType = (raw: unknown): MappedTransportType => {
  const o = obj(raw);
  const points = Array.isArray(o["pointIds"]) ? o["pointIds"].map(sourceId).filter((x): x is string => x !== null) : [];
  return {
    extId: requireId(o),
    name: str(o["name"]),
    unitExtId: sourceId(o["unitId"]),
    unitName: str(o["unit"]),
    pointExtIds: [...new Set(points)],
    allPoints: bool(o["allPoints"]),
    ...status(o),
  };
};

/** GET /api/v1/axle-types — id, name, quantity, status */
export const mapPeredok = (raw: unknown): MappedPeredok => {
  const o = obj(raw);
  return { extId: requireId(o), name: str(o["name"]), standardQuantity: num(o["quantity"]), ...status(o) };
};

/** GET /api/v1/projects — id, name, goodsTypeId, status */
export const mapProject = (raw: unknown): MappedProject => {
  const o = obj(raw);
  return { extId: requireId(o), name: str(o["name"]), transportTypeExtId: sourceId(o["goodsTypeId"]), ...status(o) };
};

function unitTotals(v: unknown): HaulingUnitQuantity[] {
  if (!Array.isArray(v)) throw new RowError("«totals» siyahı deyil");
  // One line per unit: lines of the same unit are added together, different units never are.
  const byUnit = new Map<string | null, number>();
  for (const line of v) {
    const l = obj(line);
    const quantity = num(l["quantity"]);
    if (quantity === null) throw new RowError("«totals» sətrində miqdar yoxdur");
    const unit = str(l["unit"]);
    byUnit.set(unit, (byUnit.get(unit) ?? 0) + quantity);
  }
  return [...byUnit].map(([unit, quantity]) => ({ unit, quantity }));
}

/** One row of GET /api/v1/shifts — id, number, date, title, status, startedAt, endedAt, pointId, pointName, operator, receiptCount, totals */
export const mapShift = (raw: unknown): MappedShift => {
  const o = obj(raw);
  const extId = requireId(o);
  const startedAt = date(o["startedAt"]);
  if (!startedAt) throw new RowError("«startedAt» yoxdur");
  const endedAt = date(o["endedAt"]);
  const statusText = str(o["status"]);
  return {
    extId,
    shiftNo: int(o["number"]),
    shiftDate: day(o["date"]),
    title: str(o["title"]),
    pointExtId: sourceId(o["pointId"]),
    pointName: str(o["pointName"]),
    operatorName: str(o["operator"]),
    startedAt,
    endedAt,
    statusText,
    status: shiftStatus(statusText, endedAt),
    unloadCount: int(o["receiptCount"]),
    totals: unitTotals(o["totals"]),
  };
};

/**
 * One row of GET /api/v1/receipts. `receiptNumber`, `tripNumber`,
 * `printCount`, `createdAt` and `unloadedAt` are five separate facts and stay
 * separate. `publicUrl` is deliberately not taken: it carries the source's
 * address.
 */
export const mapReceipt = (raw: unknown): MappedReceipt => {
  const o = obj(raw);
  const extId = requireId(o);
  const unloadedAt = date(o["unloadedAt"]);
  if (!unloadedAt) throw new RowError("«unloadedAt» yoxdur");
  const quantity = num(o["quantity"]);
  if (quantity === null) throw new RowError("«quantity» yoxdur");
  return {
    extId,
    receiptNo: typeof o["receiptNumber"] === "number" ? sourceId(o["receiptNumber"]) : str(o["receiptNumber"]),
    unloadedAt,
    createdAtExt: date(o["createdAt"]),
    pointExtId: sourceId(o["pointId"]),
    pointName: str(o["pointName"]),
    shiftExtId: sourceId(o["shiftId"]),
    shiftNo: int(o["shiftNumber"]),
    isCardless: bool(o["isCardless"]),
    cardExtId: sourceId(o["cardId"]),
    cardlessCardExtId: sourceId(o["cardlessCardId"]),
    cardNo: str(o["cardNumber"]),
    plateNumber: str(o["plateNumber"]),
    driverName: str(o["driverName"]),
    driverPhone: str(o["driverPhone"]),
    peredokExtId: sourceId(o["axleTypeId"]),
    peredokName: str(o["axleType"]),
    projectExtId: sourceId(o["projectId"]),
    projectName: str(o["projectName"]),
    transportTypeExtId: sourceId(o["goodsTypeId"]),
    transportTypeName: str(o["goodsType"]),
    unitName: str(o["unit"]),
    quantity,
    tripNo: int(o["tripNumber"]),
    printCount: int(o["printCount"]),
    lastPrintedAt: date(o["lastPrintedAt"]),
    note: str(o["note"]),
    operatorName: str(o["operator"]),
  };
};
