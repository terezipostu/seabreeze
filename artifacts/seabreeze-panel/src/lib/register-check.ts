// Baseline for the one SHA-verified original post workbook. Never infer that
// two matching DB counts mean the source has been fully routed.
const original = {
  source: 102206, uniqueRows: 102206, linked: 102206,
  unassigned: 1241, unassignedBlank: 1027, unassignedOther: 214,
  cancelled: 0, undated: 0, firstDate: "01.01.2026", lastDate: "19.12.2026",
  skyline: 288, warehouseExpected: 3587, warehouseLinked: 3587,
  warehouseMissing: 0, warehouseWrong: 0, warehouseOther: 0,
};

export type RegisterCounts = Omit<typeof original, "firstDate" | "lastDate"> & {
  firstDate: string | null;
  lastDate: string | null;
};

export function matchesOriginalRegister(expected: number, counts: RegisterCounts) {
  return expected === original.source &&
    (Object.keys(original) as (keyof RegisterCounts)[]).every(key => counts[key] === original[key]);
}
