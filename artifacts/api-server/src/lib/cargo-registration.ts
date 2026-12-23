import type { CargoDirection, Direction } from "@workspace/db";
import { normalizePlate } from "./text";

type RegistrationParties = {
  senderCompanyName?: string | null;
  receiverCompanyName?: string | null;
  projectName?: string | null;
  extraProjects?: { name: string }[] | null;
  direction?: Direction | null;
};

/** Exact company name, not a substring of some other company's name.
 * Accept either Azerbaijani spelling or the plain-keyboard version. */
export function isCentralWarehouseCompany(name?: string | null): boolean {
  const key = (name ?? "").normalize("NFC").trim().replace(/\s+/g, " ")
    .toLocaleLowerCase("az").replace(/ə/g, "e").replace(/ı/g, "i");
  return key === "merkezi anbar" || key === "merkezianbar";
}

/** Gate direction applies when Mərkəzi Anbar is the selected receiver.
 * Also recognise a warehouse dispatch written in the sender field. For
 * internal movements, the named warehouse's side determines the direction.
 * A project with the warehouse name follows the gate direction only when
 * neither party names the warehouse. Never open two loads for one ticket. */
export function automaticCargoDirection(record: RegistrationParties): CargoDirection | null {
  if (isCentralWarehouseCompany(record.receiverCompanyName)) {
    return record.direction === "out" ? "outgoing" : "incoming";
  }
  if (isCentralWarehouseCompany(record.senderCompanyName)) return "outgoing";
  if (isCentralWarehouseCompany(record.projectName) || record.extraProjects?.some(p => isCentralWarehouseCompany(p.name)))
    return record.direction === "out" ? "outgoing" : "incoming";
  return null;
}

/** The act is selected by ID. Plate and direction only validate that explicit
 * choice, since two separate acts may name the very same vehicle. */
export function dispatchRegistrationProblem(match: {
  direction: Direction | null;
  plateNumber: string;
  actPlate: string | null;
  occupied: boolean;
} | undefined): string | null {
  if (!match) return "Seçilmiş buraxılış aktı üzrə çıxış qeydiyyatı mümkün deyil";
  if (match.occupied) return "Bu buraxılış aktı üzrə çıxış artıq qeydə alınıb";
  if (match.direction !== "out") return "Buraxılış aktına yalnız çıxış qeydi bağlana bilər";
  const expected = normalizePlate(match.actPlate ?? "");
  if (expected && expected !== normalizePlate(match.plateNumber))
    return "Nəqliyyat vasitəsinin nömrəsi buraxılış aktındakı nömrə ilə uyğun gəlmir";
  return null;
}
