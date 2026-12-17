import type { TKey } from "../i18n";
import { normalizePlate } from "./offline/local-trip";

export type Dispatch = {
  cargoId: number;
  requestNumber: number;
  documentNumber: number | null;
  plateNumber: string | null;
  products: string[];
};

export type DispatchChoice = { act: Dispatch } | { skipPlate: string } | null;

export function dispatchProblem(choice: DispatchChoice, plate: string, lookup: { rows?: Dispatch[]; loading: boolean; error: boolean }, online: boolean): TKey | null {
  if (choice && "act" in choice) {
    const expected = normalizePlate(choice.act.plateNumber ?? "");
    if (expected && expected !== plate) return "wh.dispatch.wrongPlate";
    if (lookup.rows && !lookup.rows.some(r => r.cargoId === choice.act.cargoId)) return "wh.dispatch.closed";
    // An existing choice travels with an offline weighing. The server
    // verifies the cargo again in the same transaction as the new record.
    return null;
  }
  if (!online || !plate || choice?.skipPlate === plate) return null;
  if (lookup.loading) return "pick.searching";
  if (lookup.error) return "common.errorTitle";
  return lookup.rows?.length ? "wh.dispatch.pick" : null;
}
