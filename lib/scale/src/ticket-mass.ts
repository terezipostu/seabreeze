/** Reading a form, an existing ticket or an export must not write inferred
 * weights back into the header. This mirrors the SQL in record-weights.ts. */
type Line = { documentWeightKg?: number | null; quantity?: number | null; unit?: string | null };
type Ticket = {
  operationType: string; origin?: string; weightSource?: string;
  documentWeightKg?: number | null; netKg?: number | null;
  grossKg?: number | null; tareKg?: number | null;
};
const mass = (n?: number | null) => n != null && Number.isFinite(n) && n >= 0 ? n : null;
const roundKg = (n: number) => Math.round(n * 1000) / 1000;

export function lineKg(line: Line) {
  const stated = mass(line.documentWeightKg);
  if (stated != null) return stated;
  const q = mass(line.quantity);
  if (q == null) return null;
  return line.unit === "kg" ? q : line.unit === "ton" ? mass(q * 1000) : null;
}

export function ticketMass(r: Ticket, lines: readonly Line[]) {
  const archived = r.origin === "historical_excel";
  const scale = r.operationType === "scale" || r.weightSource === "scale" || r.weightSource === "onec";
  let netKg = archived || scale ? mass(r.netKg) : null;
  if (!archived && r.operationType === "scale" && r.grossKg != null && r.tareKg != null) {
    netKg = mass(r.grossKg) != null && mass(r.tareKg) != null && r.grossKg >= r.tareKg
      ? mass(roundKg(r.grossKg - r.tareKg)) : null;
  }
  const eligible = !scale && r.operationType !== "machinery" && r.operationType !== "unassigned";
  let documentKg = archived || eligible ? mass(r.documentWeightKg) : null;
  if (eligible && !archived && documentKg == null) {
    for (const line of lines) {
      const kg = lineKg(line);
      if (kg != null) documentKg = (documentKg ?? 0) + kg;
    }
    if (documentKg != null) documentKg = roundKg(documentKg);
  }
  return { netKg, documentKg, kg: netKg ?? documentKg };
}
