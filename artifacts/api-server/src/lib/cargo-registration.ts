import type { CargoDirection, Direction } from "@workspace/db";

type RegistrationParties = {
  senderCompanyName?: string | null;
  receiverCompanyName?: string | null;
  direction?: Direction | null;
};

/** Exact company name, not a substring of some other company's name.
 * Accept either Azerbaijani spelling or the plain-keyboard version. */
export function isCentralWarehouseCompany(name?: string | null): boolean {
  return (name ?? "").normalize("NFC").trim().replace(/\s+/g, " ")
    .toLocaleLowerCase("az").replace(/ə/g, "e").replace(/ı/g, "i") === "merkezi anbar";
}

/** Gate direction applies when Mərkəzi Anbar is the selected receiver.
 * Also recognise a warehouse dispatch written in the sender field. For
 * internal movements, the named warehouse's side determines the direction.
 * Company names identify the warehouse, not a specific pre-existing cargo. */
export function automaticCargoDirection(record: RegistrationParties): CargoDirection | null {
  if (isCentralWarehouseCompany(record.receiverCompanyName)) {
    return record.direction === "out" ? "outgoing" : "incoming";
  }
  if (isCentralWarehouseCompany(record.senderCompanyName)) return "outgoing";
  return null;
}
