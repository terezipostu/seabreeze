/*
 * The goods lines of a record while it is being edited, and what is sent
 * back when the edit is saved. Saving replaces every line of the record, so
 * a line has to carry along what the form does not show: the unit exactly as
 * a historical source writes it.
 */
import type { RecordLine, RecordLineInput } from "@workspace/api-client-react";

export type EditLine = {
  productName: string;
  quantity: string;
  /** A unit of the panel's list, or "" when none is chosen. */
  unit: string;
  documentWeightKg: string;
  /** The unit the line had when the form was opened ("" — none). */
  sourceUnit: string;
  /** The unit as the source writes it (historical records); null for a line made in the panel or added in the form. */
  unitText: string | null;
};

const text = (v: string | number | null | undefined): string => (v === null || v === undefined ? "" : String(v));

const number = (v: string): number | null => (v.trim() ? Number(v.replace(/\s/g, "").replace(",", ".")) : null);

/** JSON would silently turn NaN/Infinity into null. Reject invalid input
 * before a save, while allowing spaces as thousands separators. */
export function validAmount(value: string) {
  const s = value.trim();
  return !s || (/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d+)?$/.test(s) && Number.isFinite(number(s)));
}

export const emptyEditLine = (): EditLine => ({ productName: "", quantity: "", unit: "", documentWeightKg: "", sourceUnit: "", unitText: null });

export function toEditLines(lines: Pick<RecordLine, "productName" | "quantity" | "unit" | "unitText" | "documentWeightKg">[]): EditLine[] {
  return lines.map((l) => ({
    productName: l.productName,
    quantity: text(l.quantity),
    unit: text(l.unit),
    documentWeightKg: text(l.documentWeightKg),
    sourceUnit: text(l.unit),
    unitText: l.unitText,
  }));
}

/** The source spelling still belongs to the line: its unit is the one it was opened with. */
export const keepsSourceUnit = (l: EditLine): boolean => l.unitText !== null && l.unit === l.sourceUnit;

/** The lines as the save request carries them; lines without a product name are left out. */
export function linesPayload(lines: EditLine[]): RecordLineInput[] {
  return lines
    .filter((l) => l.productName.trim())
    .map((l) => ({
      productName: l.productName.trim(),
      quantity: number(l.quantity),
      unit: (l.unit || null) as RecordLineInput["unit"],
      unitText: keepsSourceUnit(l) ? l.unitText : null,
      documentWeightKg: number(l.documentWeightKg),
    }));
}
