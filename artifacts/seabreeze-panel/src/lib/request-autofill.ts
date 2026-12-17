import type { BotRequest, OperationType } from "@workspace/api-client-react";
import { isReleaseLike, formatQuantity } from "./bot-document";
import { normalizePlate } from "./offline/local-trip";
import type { TKey } from "../i18n";

type Line = {
  productName: string; unit: string; quantity: string; documentWeightKg: string;
  sourceTag?: string;
};
type Field = "plateNumber" | "senderCompany" | "receiverCompany" | "project" | "driverName" | "driverPhone" | "documentNo" | "note";
type Fields = Partial<Record<Field, string>>;
type Options = {
  op: OperationType; direction: string;
  units: readonly { key: string; label: string }[];
  available: (key: Field | "productName" | "quantity" | "unit") => boolean;
};
export type FillResult = { error: TKey } | {
  changed: boolean; checkUnits: string[]; longNote: boolean;
};
type Plan = { error: TKey } | {
  fields: Fields; rows?: Line[]; checkUnits: string[]; longNote: boolean;
};

const fold = (text: string) => text.trim().replace(/\s+/g, " ").toLocaleLowerCase("az");
// Source units are free text and can be in a different language from the panel.
const aliases: Record<string, string> = {
  "ədəd": "pcs", eded: "pcs", "əd": "pcs", ed: "pcs", "шт": "pcs",
  kq: "kg", "кг": "kg", t: "ton", tn: "ton", "т": "ton",
  kub: "m3", "kub metr": "m3", "kub.m": "m3", kubmetr: "m3", "м3": "m3",
  "kv.m": "m2", "kv m": "m2", kvm: "m2", "kvadrat metr": "m2", "м2": "m2",
  metr: "m", "метр": "m", mt: "m", mtr: "m", palet: "pallet", "паллета": "pallet",
  "kisə": "sack", kise: "sack", "мешок": "sack", litr: "l", "литр": "l", lt: "l", ltr: "l",
  "dəst": "set", dest: "set", "комплект": "set", rulon: "roll", "рулон": "roll",
  "paçka": "pack", packa: "pack", "пачка": "pack",
};
function matchUnit(text: string, units: Options["units"]) {
  const input = fold(text).normalize("NFKC").replace(/\.+$/, "");
  return units.find(u => u.key === input || fold(u.label).normalize("NFKC").replace(/\.+$/, "") === input ||
    u.key === aliases[input])?.key;
}

/** Only fill editable gaps. Internal row tags survive operator edits, but never enter RecordInput. */
export function requestAutofill(r: BotRequest, v: Fields & { lines: Line[] }, opts: Options): Plan {
  const { op, direction, units, available } = opts;
  const doc = r.document;
  const vehicle = doc?.plate || r.plate;
  if (vehicle && v.plateNumber?.trim() && normalizePlate(vehicle) !== normalizePlate(v.plateNumber)) {
    return { error: "reqFill.vehicle" };
  }
  if (direction !== (r.kind === "exit" ? "out" : "in")) return { error: "reqFill.direction" };
  if (op === "machinery") return { error: "reqFill.operation" };

  const act = isReleaseLike(r.requestType);
  const declaration = r.requestType === "declaration";
  const fields: Fields = {};
  const put = (key: Field, value?: string | null) => {
    if (available(key) && value?.trim() && !v[key]?.trim()) fields[key] = value.trim();
  };
  put("plateNumber", vehicle);
  put("driverName", doc?.driverName);
  put("driverPhone", doc?.driverPhone);
  if (r.documentNumber != null && ((act && op === "release_act") || (declaration && op === "entry_decl"))) {
    put("documentNo", String(r.documentNumber));
  }
  if (act) {
    put("senderCompany", r.dispatchCargoId != null ? "Mərkəzi Anbar" : r.sender.company);
    put("receiverCompany", doc?.organization);
    put("project", r.destination);
  } else if (declaration) {
    put("senderCompany", doc?.organization || r.sender.company);
    put("project", doc?.area || r.project);
  } else {
    put("senderCompany", r.project);
    put("receiverCompany", r.destination);
    if (r.destination && !fold(r.destination).includes("anbar")) put("project", r.destination);
  }

  const notes = [r.purpose, ...(doc?.items ?? []).map(item => {
    const detail = [item.serial && "Seriya № " + item.serial, item.note].filter(Boolean).join(" · ");
    return detail && [item.name, detail].join(" — ");
  })].filter(Boolean).join("\n");
  // Do not cut an item or serial number in half to fit the record service's note limit.
  const longNote = notes.length > 1000 && available("note") && !v.note?.trim();
  if (!longNote) put("note", notes);

  const checkUnits: string[] = [];
  const rows = v.lines.map(l => ({ ...l }));
  const used = new Set<number>();
  let changed = false;
  const items: { name: string; unit?: string; quantity?: number }[] = doc?.items.length
    ? doc.items : r.material ? [{ name: r.material }] : [];
  if (available("productName")) items.forEach((item, index) => {
    if (!item.name.trim()) return;
    const tag = r.id + "-" + index;
    const key = item.unit ? matchUnit(item.unit, units) : undefined;
    const find = (matches: (row: Line) => boolean) => rows.findIndex((row, i) => !used.has(i) && matches(row));
    let i = find(row => row.sourceTag === tag);
    if (i < 0) i = find(row => !row.sourceTag && fold(row.productName) === fold(item.name));
    if (i < 0) i = find(row => !row.sourceTag && !row.productName.trim());
    if (i < 0) i = rows.push({ productName: "", quantity: "", unit: "", documentWeightKg: "" }) - 1;
    const row = rows[i]!;
    used.add(i);
    if (row.productName.trim() && fold(row.productName) !== fold(item.name)) return;
    const fill = (field: "productName" | "quantity" | "unit", value?: string) => {
      if (available(field) && value && !row[field].trim()) {
        row[field] = value;
        row.sourceTag = tag;
        changed = true;
      }
    };
    fill("productName", item.name.trim());
    if (item.unit && (!key || (row.unit && row.unit !== key))) {
      if (available("unit") || available("quantity")) checkUnits.push(item.name);
      return;
    }
    fill("unit", key);
    if (item.quantity != null) fill("quantity", formatQuantity(item.quantity));
  });
  return { fields, rows: changed ? rows : undefined, checkUnits, longNote };
}
