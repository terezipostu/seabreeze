import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { CloudOff, LogOut as ExitIcon, Truck } from "lucide-react";
import { getListOnSiteVehiclesQueryKey, useListOnSiteVehicles, type TripRecord } from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { useLabels } from "@/lib/meta";
import { elapsed, fmtDT } from "@/lib/format";
import { useLocalTrips, useOffline } from "@/lib/offline/hooks";
import { mergeOnSite, type OnSiteRow } from "@/lib/offline/local-trip";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, Page, Pill, SkeletonRows } from "@/components/sb/ui";
import { lineSummary } from "@/components/sb/records";
import { ExitDialog } from "@/components/sb/exit-dialog";

/**
 * The trucks on site: what the server last said, together with what was done
 * on this computer and has not reached it yet — a record written here is in
 * the list at once, a truck whose exit is kept here is out of it at once.
 * Without connection the list is the last one this computer received.
 */
export default function OnSite() {
  const { can } = useAuth();
  const L = useLabels();
  const [, go] = useLocation();
  const { online } = useOffline();
  const trips = useLocalTrips();
  const [exitFor, setExitFor] = useState<TripRecord | null>(null);
  const q = useListOnSiteVehicles({ query: { queryKey: getListOnSiteVehiclesQueryKey(), refetchInterval: 30_000 } });
  const items = useMemo(() => {
    const at = (r: TripRecord) => new Date(r.entryAt ?? r.createdAt).getTime();
    return mergeOnSite(q.data, q.dataUpdatedAt, trips).sort((a, b) => at(a.record) - at(b.record));
  }, [q.data, q.dataUpdatedAt, trips]);
  const at = (r: TripRecord) => new Date(r.entryAt ?? r.createdAt).getTime();
  const now = new Date();
  const hours = (r: TripRecord) => (now.getTime() - at(r)) / 3_600_000;
  /** A saved record opens its own page (which needs the server); one that lives on this computer opens its receipt here. */
  const hrefOf = ({ record, local }: OnSiteRow) => (record.id > 0 ? (online ? `/records/${record.id}` : null) : local ? `/waiting/${local.key}` : null);

  return (
    <Page title={t("onsite.title")} sub={t("onsite.sub")}>
      <section className="sb-card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <h2 className="sb-section">{t("nav.onSite")}</h2>
          <span className="rounded bg-[#e4effe] px-2 py-0.5 text-[13.5px] font-bold text-[#1e6fd9]" data-testid="text-onsite-total">{items.length}</span>
        </div>
        {items.length ? (
          <div className="overflow-x-auto">
            <table className="sb-table w-full">
              <thead>
                <tr>
                  {[t("rec.plate"), t("rec.type"), t("rec.sender"), t("rec.product"), t("rec.entryAt"), t("onsite.elapsed"), ""].map((h, i) => <th key={i} className="px-4 py-2.5">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {items.map((row) => {
                  const r = row.record;
                  const h = hours(r);
                  const href = hrefOf(row);
                  const id = r.id > 0 ? String(r.id) : `local-${row.local?.key ?? ""}`;
                  return (
                    <tr key={id} className={cn(href && "sb-click")} onClick={href ? () => go(href) : undefined} data-testid={`row-onsite-${id}`}>
                      <td className="px-4 py-2.5 font-semibold tracking-[.3px]">
                        {r.plateNumber}
                        {r.id <= 0 && row.local?.state === "pending" && <span className="ml-2 align-middle"><Pill tone="onsite" testId="pill-onsite-local">{t("off.os.local")}</Pill></span>}
                      </td>
                      <td className="px-4 !text-[11.5px] text-[#637a94]">{L.op(r.operationType)}</td>
                      <td className="max-w-[180px] truncate px-4">{r.senderCompanyName ?? "—"}</td>
                      <td className="max-w-[150px] truncate px-4">{lineSummary(r)}</td>
                      <td className="px-4 text-[#657990]">{fmtDT(r.entryAt)}</td>
                      <td className="px-4">
                        <span className={cn("rounded px-1.5 py-1 text-[12px] font-semibold", h >= 8 ? "bg-[#fbeceb] text-[#b65a54]" : h >= 3 ? "bg-[#fff3db] text-[#9b6b14]" : "bg-[#eef4fd] text-[#30465f]")}>{elapsed(r.entryAt ?? r.createdAt, now)}</span>
                      </td>
                      <td className="px-4 text-right" onClick={(e) => e.stopPropagation()}>
                        {can("records.exit") && <Btn onClick={() => setExitFor(r)} testId={`button-exit-${id}`}><ExitIcon size={12} />{t("detail.registerExit")}</Btn>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : q.isLoading ? <SkeletonRows rows={6} /> : q.data ? (
          <EmptyState title={t("onsite.empty")} text={t("onsite.emptyText")} icon={<Truck size={20} />} />
        ) : !online ? (
          // Nothing was ever received on this computer: the list is unknown, not empty.
          <EmptyState title={t("off.os.noList")} text={t("off.os.noListText")} icon={<CloudOff size={20} />} />
        ) : <ErrorState onRetry={() => q.refetch()} />}
      </section>
      <ExitDialog record={exitFor} onClose={() => setExitFor(null)} />
    </Page>
  );
}
