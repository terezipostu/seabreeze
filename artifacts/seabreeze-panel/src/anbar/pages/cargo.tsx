import { useAuth } from "@/lib/auth";
import { t } from "@/i18n";
import { CargoBoard } from "@/components/sb/cargo";

/**
 * «Yüklər» — the cargo of Mərkəzi Anbar as its own department sees it: the
 * same lists and the same card as «Anbar müraciətləri» in Tərəzi. Anbar müdiri
 * only reads and takes the list out to Excel; Admin / Super Admin, who enter
 * the department too, can also «Təsdiq et» / «Ləğv et» a request here.
 */
export default function WarehouseCargo() {
  const { can } = useAuth();
  return <CargoBoard variant="warehouse" title={t("wh.nav.cargo")} sub={t("wh.cargo.sub")} canDecide={can("cargo.decide")} canExport={can("warehouse.export")} />;
}
