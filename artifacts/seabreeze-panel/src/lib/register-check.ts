// Baseline for the one SHA-verified original post workbook. Never infer that
// two matching DB counts mean the source has been fully routed.
const original = {
  source: 102206, uniqueRows: 102206, linked: 102206,
  unassigned: 1241, unassignedBlank: 1027, unassignedOther: 214,
  cancelled: 0, undated: 0, firstDate: "01.01.2026", lastDate: "19.12.2026",
  skyline: 288, warehouseExpected: 3587, warehouseLinked: 3587,
  warehouseMissing: 0, warehouseWrong: 0, warehouseOther: 0,
};

export const originalWarehouseTotal = original.warehouseExpected;

export type RegisterCounts = Omit<typeof original, "firstDate" | "lastDate"> & {
  firstDate: string | null;
  lastDate: string | null;
};

export function matchesOriginalRegister(expected: number, counts: RegisterCounts) {
  return expected === original.source &&
    (Object.keys(original) as (keyof RegisterCounts)[]).every(key => counts[key] === original[key]);
}

/** An alias can add warehouse movements to a verified worksheet. Preserve
 * the original control total and independently check today's required links. */
export function matchesExpandedWarehouse(expected: number, counts: RegisterCounts) {
  if (!Number.isSafeInteger(counts.warehouseExpected) ||
      counts.warehouseExpected <= originalWarehouseTotal ||
      counts.warehouseExpected > counts.linked ||
      counts.warehouseLinked !== counts.warehouseExpected) return false;
  return matchesOriginalRegister(expected, {
    ...counts, warehouseExpected: original.warehouseExpected, warehouseLinked: original.warehouseLinked,
  });
}
