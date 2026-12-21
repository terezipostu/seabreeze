// Opt-in archive format. The original sheet is retained byte-for-byte by createSession.
// Never infer a missing weighing, order, plate, operator, or measurement from another row.
import type { OperationType } from "@workspace/db";
export const POST_REGISTER_SHA = "14c79381b67ebb0c62d66561fa03c1a40a7ebcea1f807e8fa3f352ae92f00a19";
export const POST_REGISTER_FLAG = "__sb_post_2026_verified__";
export const POST_REGISTER_COUNT = 102206;
const targets = [
  "",
  "operationTypeLabel",
  "operationDate",
  "entryAt",
  "exitAt",
  "vehicleMake",
  "plateNumber",
  "driverName",
  "senderCompany",
  "receiverCompany",
  "project",
  "documentNo",
  "productName",
  "tareKg",
  "grossKg",
  "netKg",
  "unit",
  "quantity",
  "registrarName",
  "note",
];
export function registerSettings(headers: string[], total: number, row: number | null, labels: string[]) {
  if (
    headers.length !== 20 ||
    total !== POST_REGISTER_COUNT ||
    row !== 3 ||
    headers[2] !== "Tarix" ||
    headers[15] !== "Netto (kq)"
  ) {
    throw Error("Tərəzi hesabatının sətir və ya sütun sayı uyğun gəlmir");
  }
  const mapping = Object.fromEntries(headers.map((h, i) => [h, targets[i]!]));
  const typeMapping: Record<string, string> = Object.fromEntries(labels.map((l) => [l, registerType(l)]));
  typeMapping[POST_REGISTER_FLAG] = "v1";
  return { mapping, typeMapping, selected: true, weightUnit: "kg" as const };
}
const types = new Map<string, OperationType>([
  ["tərəzi çəki", "scale"],
  ["tərəzi qəbzi", "scale_receipt"],
  ["qaimə", "invoice"],
  ["texnika", "machinery"],
  ["akt", "act"],
  ["akt (texnika)", "act"],
  ["təhvil-təslim aktı", "act"],
  ["malların təhvil-qəbul aktı", "act"],
  ["gömrük bəyannaməsi", "customs"],
  ["mal-materialların buraxılış aktı", "release_act"],
  ["giriş deklarasiyası", "entry_decl"],
  ["deklarasiya", "entry_decl"],
  ["deklarasiya texnika", "entry_decl"],
  ["deklarasiya (texnika)", "entry_decl"],
]);
export function registerType(raw: string): OperationType {
  return types.get(raw.trim().replace(/\s+/g, " ").toLocaleLowerCase("az")) ?? "unassigned";
}
