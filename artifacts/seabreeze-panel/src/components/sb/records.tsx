import { ticketMass } from "@workspace/scale";
import { WindowedRows } from "@/components/sb/windowed-body";
import { memo } from "react";
import { useLocation } from "wouter";
import { ArrowDownLeft, ArrowUpRight, ArrowLeftRight, Download } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { prepareRecord } from "@/lib/open-record";
import type { TripRecord } from "@workspace/api-client-react";
import { useLabels } from "@/lib/meta";
import { useAuth } from "@/lib/auth";
import { apiBase, fmtD, fmtDT, fmtKg, recordDisplayNo } from "@/lib/format";
import { getLang, t } from "@/i18n";
import { Pill } from "./ui";
import "./scale-phone.css";

/**
 * Human status of a trip. The stored status only says whether the record is
 * valid (active / cancelled / archive / pending check); for active weighbridge
 * records the operator wants to see where the trip stands: still on site, or
 * completed. Document records are plain registrations — no entry/exit tracking.
 */
export function tripStatus(r: Pick<TripRecord, "status" | "isOnSite" | "operationType">): { tone: string; label: string } {
  if (r.status === "active") {
    if (r.operationType !== "scale") return { tone: "active", label: t("status.registered") };
    return r.isOnSite ? { tone: "onsite", label: t("status.onSite") } : { tone: "active", label: t("status.completed") };
  }
  return { tone: r.status, label: "" };
}

type StatusProps = { record: Pick<TripRecord, "status" | "isOnSite" | "operationType">; id?: number };
type Labels = ReturnType<typeof useLabels>;

export function StatusBadge(props: StatusProps) {
  return <StatusValue {...props} labels={useLabels()} />;
}

function StatusValue({ record, id, labels: L }: StatusProps & { labels: Labels }) {
  const st = tripStatus(record);
  return <Pill tone={st.tone} testId={id ? `status-record-${id}` : "status-record"}>{st.label || L.status(record.status)}</Pill>;
}

export function DirectionTag({ dir }: { dir: string | null }) {
  return <DirectionValue dir={dir} labels={useLabels()} />;
}

function DirectionValue({ dir, labels: L }: { dir: string | null; labels: Labels }) {
  if (!dir) return <span className="text-[#8292a8]">—</span>;
  const Icon = dir === "in" ? ArrowDownLeft : dir === "out" ? ArrowUpRight : ArrowLeftRight;
  const color = dir === "in" ? "text-[#368a73]" : dir === "out" ? "text-[#9a7740]" : "text-[#5b74a0]";
  return (
    <span className={`inline-flex items-center gap-1 text-[11.5px] ${color}`}>
      <Icon size={12} />
      {L.dir(dir)}
    </span>
  );
}

export function recordNet(r: TripRecord): number | null {
  return ticketMass(r, r.lines).kg;
}

export function lineSummary(r: TripRecord): string {
  if (!r.lines.length) return "—";
  const first = r.lines[0].productName;
  return r.lines.length > 1 ? `${first} +${r.lines.length - 1}` : first;
}

function hasImportedDetails(r: TripRecord) {
  return r.origin === "historical_excel" && (r.lines.length > 1 ||
    r.lines.some(l => l.quantity != null || l.unit || l.unitText));
}

// Keep the trip, its controls and net weight on one row even for multiple goods.
const goodsGrid = "grid grid-cols-[minmax(0,1fr)_4rem_3.5rem] items-baseline gap-x-2";

function ImportedGoods({ record, labels }: { record: TripRecord; labels: Labels }) {
  return (
    <div className="divide-y divide-[#e7edf4] whitespace-normal leading-4 [overflow-wrap:anywhere]">
      {record.lines.map(l => (
        <div key={l.id} className={`${goodsGrid} py-1 first:pt-0 last:pb-0`}>
          <span>{l.productName}</span>
          <span className="text-right font-medium tabular-nums">{l.quantity ?? "—"}</span>
          <span className="text-[#657990]">{l.unitText || (l.unit ? labels.unit(l.unit) : "—")}</span>
        </div>
      ))}
    </div>
  );
}

function useOpenRecord() {
  const [, go] = useLocation();
  const client = useQueryClient();
  return (id: number) => {
    void prepareRecord(client, id);
    go(`/records/${id}`);
  };
}

export const RecordsTable = memo(function RecordsTable({ items, extra = false }: { items: TripRecord[]; extra?: boolean }) {
  const L = useLabels();
  const { tracksTrips, session: { user } } = useAuth();
  const operator = user.role === "op_1c" || user.role === "op_excel";
  const pdfAllowed = user.role === "admin" || user.role === "super_admin";
  const pdfHint = getLang() === "ru"
    ? "Скачать PDF или перетащить строку на рабочий стол в Chrome или Edge"
    : "PDF-i yükləyin və ya Chrome və Edge-də sətri iş masasına sürükləyin";
  const open = useOpenRecord();
  const showImportedGoods = items.some(hasImportedDetails);
  // The status column (on site / completed) is meaningless for a user who only registers documents.
  const cols = [t("rec.number"), t("rec.entryAt"), t("rec.plate"), t("rec.type"), t("rec.sender"), t("rec.product"), t("rec.direction"), t("rec.net")];
  if (tracksTrips) cols.push(t("common.status"));
  if (extra) cols.push(t("rec.project"), t("rec.documentNo"));
  return (
    <div className="overflow-x-auto">
      <table className="sb-table sb-trip-rows sb-record-rows w-full">
        <thead>
          <tr>
            {cols.map((c, i) => (
              <th scope="col" key={c} className={`px-3 py-2.5 ${i === 7 ? "text-right" : ""}`}>
                {i === 5 && showImportedGoods ? (
                  <div className={`${goodsGrid} min-w-[240px]`}>
                    <span>{c}</span>
                    <span className="text-right" title={t("rec.quantity")}>{getLang() === "ru" ? "Кол-во" : t("rec.quantity")}</span>
                    <span title={t("rec.unit")}>{getLang() === "ru" ? "Ед. изм." : "Vahid"}</span>
                  </div>
                ) : c}
              </th>
            ))}
          </tr>
        </thead>
        <WindowedRows columns={cols.length} items={items}>
          {(r) => (
            <tr
              key={r.id}
              tabIndex={0}
              className="sb-click"
              data-panel-route="/records/:id"
              data-testid={`row-record-${r.id}`}
              draggable={pdfAllowed && r.id > 0}
              onDragStart={(e) => {
                if (!pdfAllowed || r.id <= 0) return e.preventDefault();
                // Chromium's native desktop download asks the same authenticated
                // PDF endpoint as the link. No tokens or file data on the drag.
                const url = new URL(`${apiBase}/records/${r.id}/pdf`, window.location.origin);
                e.dataTransfer.clearData();
                e.dataTransfer.effectAllowed = "copy";
                e.dataTransfer.setData("DownloadURL", `application/pdf:SeaBreeze-${r.id}.pdf:${url.href}`);
              }}
              onClick={() => open(r.id)}
              onKeyDown={(e) => e.key === "Enter" && open(r.id)}
            >
              <td className="sb-trip-number px-3 py-[8px] text-[11.5px] text-[#8292a8]">
                #{recordDisplayNo(r, user.role)}
                {pdfAllowed && r.id > 0 && (
                  <a href={`${apiBase}/records/${r.id}/pdf`} download={`SeaBreeze-${r.id}.pdf`}
                    draggable={false} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
                    className="ml-1 inline-flex rounded p-1 align-middle text-[#1663ba] hover:bg-blue-100"
                    title={pdfHint} aria-label={`PDF №${r.id} · ${pdfHint}`} data-testid={`download-record-${r.id}`}>
                    <Download size={14} />
                  </a>
                )}
                {operator && r.operatorNo != null && r.createdById !== user.id && r.createdByName && (
                  <span className="block max-w-[115px] truncate" title={r.createdByName}>{r.createdByName}</span>
                )}
              </td>
              <td className="sb-trip-date px-3 text-[#657990]">{r.entryAt || r.exitAt ? fmtDT(r.entryAt ?? r.exitAt) : fmtD(r.operationDate)}</td>
              <td className="sb-trip-plate px-3 font-semibold tracking-[.3px]">
                {r.plateNumber}
                {r.isOnSite && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[#23a17c] align-middle" title={t("rec.onSite")} />}
              </td>
              <td className="sb-trip-type px-3 lg:!text-[11.5px] print:!text-[11.5px] text-[#637a94]">{L.op(r.operationType)}{r.origin === "historical_excel" && <span className="mt-1 block text-[10px]">{t("hist.origin.historical_excel")}</span>}</td>
              <td data-caption={t("rec.sender")} className="max-w-[170px] truncate px-3 lg:!text-[11.5px] print:!text-[11.5px]">{r.senderCompanyName ?? "—"}</td>
              {showImportedGoods && r.origin === "historical_excel" && r.lines.length > 0 ? (
                <td data-caption={t("rec.product")} className="max-w-[330px] px-3 lg:!text-[11.5px] print:!text-[11.5px]"><ImportedGoods record={r} labels={L} /></td>
              ) : (
                <td data-caption={t("rec.product")} className="max-w-[150px] truncate px-3 lg:!text-[11.5px] print:!text-[11.5px]">{lineSummary(r)}</td>
              )}
              <td className="sb-trip-direction px-3"><DirectionValue labels={L} dir={r.direction} /></td>
              <td className="sb-trip-net px-3 text-right font-semibold" data-unit={t("common.kg")}>{fmtKg(recordNet(r))}</td>
              {tracksTrips && <td className="sb-trip-status px-3"><StatusValue labels={L} record={r} id={r.id} /></td>}
              {extra && (
                <>
                  <td data-caption={t("rec.project")} className="max-w-[160px] truncate px-3 lg:!text-[11.5px] print:!text-[11.5px]"
                    title={r.extraProjects?.length ? [r.projectName, ...r.extraProjects.map(p => p.name)].join(" · ") : undefined}>
                    {r.projectName ?? "—"}{r.extraProjects?.length ? ` · +${r.extraProjects.length}` : ""}
                  </td>
                  <td data-caption={t("rec.documentNo")} className="px-3 lg:!text-[11.5px] print:!text-[11.5px]">{r.documentNo ?? "—"}</td>
                </>
              )}
            </tr>
          )}
        </WindowedRows>
      </table>
    </div>
  );
});

export function RecordsCards({ items }: { items: TripRecord[] }) {
  const { session: { user } } = useAuth();
  const L = useLabels();
  const open = useOpenRecord();
  return (
    <div className="px-4 pb-2">
      {items.map((r) => (
        <button key={r.id} data-panel-route="/records/:id" onClick={() => open(r.id)} data-testid={`card-record-${r.id}`} className={`flex w-full justify-between border-t border-[#e7edf4] py-3 text-left ${hasImportedDetails(r) ? "flex-wrap" : ""}`}>
          <div className="min-w-0 space-y-1">
            {(user.role === "op_1c" || user.role === "op_excel") && (
              <span className="mr-2 text-xs text-[#657990]">#{recordDisplayNo(r, user.role)}</span>
            )}
            <b className="tracking-[.3px]">{r.plateNumber}</b>
            <p className="truncate text-[11.5px] text-[#74869e]">{!hasImportedDetails(r) && `${lineSummary(r)} · `}{r.entryAt || r.exitAt ? fmtDT(r.entryAt ?? r.exitAt) : fmtD(r.operationDate)}</p>
            {r.origin === "historical_excel" && <p className="text-[10px] text-[#74869e]">{t("hist.origin.historical_excel")}</p>}
          </div>
          <div className="text-right">
            <b>{fmtKg(recordNet(r))} {t("common.kg")}</b>
            <p className="mt-1"><DirectionValue labels={L} dir={r.direction} /></p>
          </div>
          {hasImportedDetails(r) && (
            <div className="mt-2 w-full text-[11.5px]"><ImportedGoods record={r} labels={L} /></div>
          )}
        </button>
      ))}
    </div>
  );
}
