import { useOpenedRecord } from "@/lib/open-record";
import { receiptOperator, ticketMass } from "@workspace/scale";
import logo from "@/assets/seabreeze-logo-alpha.png";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "wouter";
import { ArrowLeft, Printer } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  customFetch, getGetRecordQueryKey, getGetSettingsQueryKey, useGetSettings, useLogReceiptPrint,
  type ReceiptPrint, type RecordDetail, type Settings, type TripRecord,
} from "@workspace/api-client-react";
import { apiBase, apiErrorMessage, fmtD, fmtDT, fmtKg, fmtNum, recordDisplayNo } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { getLang, t } from "@/i18n";
import { tAz, tkAz } from "@/i18n/printed";
import { cn } from "@/lib/utils";
import { Btn, ErrorState, FormError, SkeletonBlock } from "@/components/sb/ui";

/**
 * The sheet itself. It is a document of the company and is always printed in
 * Azerbaijani, whatever language the panel is shown in: its captions come
 * from the Azerbaijani dictionary, never from the interface language.
 */
function Copy({ r, s, qr, copy }: { r: TripRecord; s: Settings | undefined; qr?: string; copy: number }) {
  const { session } = useAuth();
  const mass = ticketMass(r, r.lines);
  const row = (k: string, v: string | null | undefined) => (
    <div className="flex justify-between gap-3 border-b border-dotted border-[#c9d4e1] py-[3px]">
      <span className="text-[#5a6d83]">{k}</span>
      <span className="text-right font-semibold">{v || "—"}</span>
    </div>
  );
  return (
    <div className="flex h-full flex-col bg-white p-[7mm] text-[11.5px] leading-snug text-[#0b1f3a]">
      <div className="flex items-start justify-between border-b-2 border-[#0b1f3a] pb-2">
        <img src={logo} alt="SeaBreeze Construction" className="h-[11mm] w-auto" />
        <div className="text-right">
          <div className="text-[12.5px] font-bold">{s?.companyName ?? tAz("app.company")}</div>
          <div className="text-[10px] text-[#5a6d83]">{s?.checkpointName ?? tAz("app.name")}</div>
        </div>
      </div>
      <div className="mt-2 flex items-baseline justify-between">
        <div>
          {/* A weighbridge record has a receipt number of its own; the other documents are known by their record number. */}
          <div className="text-[16px] font-bold" data-testid="text-receipt-no">{r.origin === "historical_excel" ? (r.originalReceiptNo ? tAz("receipt.recordNo", { id: r.originalReceiptNo }) : tAz("receipt.record", { id: r.id })) : r.receiptNo ? tAz("receipt.recordNo", { id: r.receiptNo }) : tAz("receipt.record", { id: r.id })}</div>
          {r.origin === "historical_excel" && <div className="text-[10px] font-bold">{tAz("hist.origin.historical_excel")}</div>}
          {/* On screen only. A record made without connection has no record number until it reaches the server,
              so the paper never carries it: a receipt printed again later is the same sheet as the first one. */}
          {r.receiptNo && r.id > 0 && <div className="no-print text-[9.5px] text-[#5a6d83]" data-testid="text-receipt-record">{t("receipt.record", { id: recordDisplayNo(r, session.user.role) })}</div>}
        </div>
        <div className="text-[10.5px]"><span className="text-[#5a6d83]">{tAz("receipt.date")}:</span> <b>{r.origin === "historical_excel" && !r.entryAt && !r.exitAt ? fmtD(r.operationDate) : fmtDT(r.entryAt ?? r.exitAt ?? r.createdAt)}</b></div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-x-5">
        <div>
          {row(tAz("rec.type"), tkAz("op", r.operationType))}
          {row(tAz("rec.direction"), tkAz("dir", r.direction))}
          {row(tAz("rec.entryAt"), fmtDT(r.entryAt))}
          {row(tAz("rec.exitAt"), fmtDT(r.exitAt))}
          {row(tAz("rec.plate"), r.plateNumber)}
          {row(tAz("rec.make"), r.vehicleMake)}
          {row(tAz("rec.driver"), r.driverName)}
        </div>
        <div>
          {row(tAz("rec.sender"), r.senderCompanyName)}
          {row(tAz("rec.receiver"), r.receiverCompanyName)}
          {row(tAz("rec.project"), [r.projectName, ...(r.extraProjects ?? []).map(p => p.name)].filter(Boolean).join(" · "))}
          {row(tAz("rec.operator"), receiptOperator(r))}
          {qr ? (
            <div className="flex items-center justify-end gap-2">
              <div className="text-right text-[10px] text-[#5a6d83]">
                Qəbzi yoxla
                <div>Qeyd № {r.id} · Nüsxə {copy}</div>
              </div>
              <svg viewBox="0 0 49 49" role="img" aria-label="Qəbzi yoxla" width="22mm" height="22mm" className="shrink-0" shapeRendering="crispEdges" data-testid={`receipt-qr-${copy}`}>
                <rect width="49" height="49" fill="white" />
                <path d={qr} fill="black" />
              </svg>
            </div>
          ) : (
            <div className="mt-2 font-bold text-[#88340c]">İlkin nüsxə · Server təsdiqi gözlənilir</div>
          )}
        </div>
      </div>
      <table className="mt-2 w-full border-collapse text-[10.5px]">
        <thead>
          <tr className="border-y border-[#0b1f3a] text-left">
            <th className="py-1">#</th><th>{tAz("rec.product")}</th><th className="text-right">{tAz("rec.quantity")}</th><th className="pl-2">{tAz("rec.unit")}</th><th className="text-right">{tAz("rec.docWeight")}</th>
          </tr>
        </thead>
        <tbody>
          {r.lines.map((l, i) => (
            <tr key={l.id} className="border-b border-[#dfe6ee]">
              <td className="py-0.5">{i + 1}</td><td>{l.productName}</td><td className="text-right">{l.quantity ?? "—"}</td><td className="pl-2">{l.unitText ?? (l.unit ? tkAz("unit", l.unit) : "—")}</td><td className="text-right">{fmtNum(l.documentWeightKg)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 grid grid-cols-3 border border-[#0b1f3a]">
        {r.operationType === "scale" || r.weightSource === "scale" || mass.netKg != null ? (
          <>
            <div className="border-r border-[#0b1f3a] p-1.5"><div className="text-[9.5px]">{tAz("rec.tare")}</div><div className="text-[14.5px] font-bold">{fmtKg(r.tareKg)}</div></div>
            <div className="border-r border-[#0b1f3a] p-1.5"><div className="text-[9.5px]">{tAz("rec.gross")}</div><div className="text-[14.5px] font-bold">{fmtKg(r.grossKg)}</div></div>
            <div className="p-1.5"><div className="text-[9.5px]">{tAz("rec.net")}</div><div className="text-[17px] font-bold">{fmtKg(mass.netKg)}</div></div>
          </>
        ) : (
          <>
            <div className="col-span-2 border-r border-[#0b1f3a] p-1.5"><div className="text-[9.5px]">{tAz("rec.weightSource")}</div><div className="text-[13.5px] font-bold">{mass.documentKg != null && r.documentWeightKg == null ? tAz("rec.fromQuantity") : tkAz("ws", r.weightSource)}</div></div>
            <div className="p-1.5"><div className="text-[9.5px]">{tAz("rec.docWeight")}</div><div className="text-[17px] font-bold">{fmtKg(mass.documentKg)}</div></div>
          </>
        )}
      </div>
      <div className="mt-auto grid grid-cols-2 gap-8 pt-6">
        <div className="border-t border-[#0b1f3a] pt-1 text-[9.5px] text-[#5a6d83]">{tAz("receipt.signOperator")}</div>
        <div className="border-t border-[#0b1f3a] pt-1 text-[9.5px] text-[#5a6d83]">{tAz("receipt.signDriver")}</div>
      </div>
      {s?.receiptFooter && <p className="mt-2 text-center text-[9px] text-[#5a6d83]">{s.receiptFooter}</p>}
    </div>
  );
}

/**
 * The receipt screen: the sheet as it is printed, the paper size, the print
 * button and who printed it before. The same screen shows a receipt of a
 * saved record and of one that is still kept on this computer — a reprint is
 * always the same number and the same data.
 */
export function ReceiptView({ back, record, settings, prints, onPrint, busy, error, notice, placeholder, qrPaths }: {
  back: ReactNode;
  /** `null` — not loaded (yet): `placeholder` is shown in place of the sheet. */
  record: TripRecord | null;
  settings: Settings | undefined;
  prints: readonly ReceiptPrint[];
  /** `null` — this receipt may not be printed from here. */
  onPrint: (() => void) | null;
  busy?: boolean;
  error?: string | null;
  notice?: ReactNode;
  placeholder?: ReactNode;
  /** Unsynced records have no server-issued verification code yet. */
  qrPaths?: readonly [string, string];
}) {
  const [size, setSize] = useState<"A5" | "A4">("A5");
  return (
    <div className="sb-enter">
      <style>{`@media print { @page { size: ${size === "A5" ? "A5 portrait" : "A4 portrait"}; margin: 0; } .sb-shell-content { margin-left: 0 !important; } main.print-area { padding: 0 !important; } }`}</style>
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          {back}
          <h1 className="mt-1 text-[25px] font-bold tracking-[-.7px]">{t("receipt.title")}</h1>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-md border border-[#d7e1ed] bg-[#fcfdff] p-0.5">
            {(["A5", "A4"] as const).map((k) => (
              <button key={k} onClick={() => setSize(k)} data-testid={`button-size-${k}`} className={cn("rounded px-3 py-1.5 text-[12.5px] font-semibold", size === k ? "bg-[#1e6fd9] text-white" : "text-[#30465f]")}>
                {k === "A5" ? t("receipt.a5") : t("receipt.a4")}
              </button>
            ))}
          </div>
          {onPrint && (
            <Btn variant="primary" onClick={onPrint} disabled={!record || busy} testId="button-print">
              <Printer size={13} />{prints.length ? t("receipt.reprint") : t("receipt.print")}
            </Btn>
          )}
        </div>
      </div>
      {error && <div className="no-print mb-3"><FormError message={error} /></div>}
      {notice}
      {prints.length > 0 && (
        <div className="no-print mb-3 rounded-md border border-[#dce5ef] bg-[#fcfdff] px-3 py-2" data-testid="receipt-print-history">
          <div className="sb-label mb-1">{t("pr.title")}</div>
          <ul className="space-y-0.5 text-[12px] text-[#30465f]">
            {prints.map((p, i) => (
              <li key={p.id} data-testid="row-receipt-print"><b>{i === 0 ? t("pr.first") : t("pr.again")}</b> · {p.printedByName} · {fmtDT(p.printedAt)}</li>
            ))}
          </ul>
        </div>
      )}
      {!record ? placeholder : (
        <div className="overflow-x-auto">
          {size === "A5" ? (
            <div className="mx-auto h-[210mm] w-[148mm] shadow-[0_8px_30px_-12px_rgba(11,31,58,.3)] print:shadow-none" data-testid="receipt-a5">
              <Copy r={record} s={settings} qr={qrPaths?.[0]} copy={1} />
            </div>
          ) : (
            <div className="mx-auto flex h-[297mm] w-[210mm] flex-col shadow-[0_8px_30px_-12px_rgba(11,31,58,.3)] print:shadow-none" data-testid="receipt-a4">
              <div className="h-1/2"><Copy r={record} s={settings} qr={qrPaths?.[0]} copy={1} /></div>
              <div className="relative border-t border-dashed border-[#7a8da4] bg-white">
                <span className="absolute left-1/2 top-[-7px] -translate-x-1/2 bg-white px-2 text-[9px] uppercase tracking-[1.5px] text-[#7a8da4]">{tAz("receipt.cut")}</span>
              </div>
              <div className="h-1/2"><Copy r={record} s={settings} qr={qrPaths?.[1]} copy={2} /></div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function Receipt() {
  const { session } = useAuth();
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const q = useOpenedRecord(id);
  const url = `${apiBase}/records/${id}/qr?v=${q.data?.version}`;
  const qr = useQuery({
    queryKey: [url],
    enabled: q.data?.id === id,
    queryFn: ({ signal }) => customFetch<{ version: number; paths: [string, string] }>(url, { signal, responseType: "json", cache: "no-store" }),
    retry: false,
    staleTime: 0,
  });
  const ready = qr.isSuccess && qr.data.version === q.data?.version && qr.data.paths?.length === 2;
  const displayNo = recordDisplayNo(q.data ?? { id }, session.user.role);
  const s = useGetSettings({ query: { queryKey: getGetSettingsQueryKey(), staleTime: 60_000 } });
  const qc = useQueryClient();
  const log = useLogReceiptPrint();
  const [err, setErr] = useState<string | null>(null);

  /**
   * A weighbridge receipt is noted against its record before it goes to the
   * printer (who, when). A reprint is that note and nothing else: the same
   * number, the same weights, no new record. When the note cannot be saved,
   * nothing is printed.
   */
  const print = () => {
    setErr(null);
    if (!q.data?.receiptNo) return window.print();
    log.mutate(
      { id },
      {
        onSuccess: (list) => {
          qc.setQueryData(getGetRecordQueryKey(id), (old: RecordDetail | undefined) => (old ? { ...old, receiptPrints: list } : old));
          window.print();
        },
        onError: (e) => setErr(apiErrorMessage(e)),
      },
    );
  };

  return (
    <ReceiptView
      back={<Link href={`/records/${id}`} className="inline-flex items-center gap-1 text-[12.5px] text-[#647b96]" data-testid="link-back-record"><ArrowLeft size={12} />{t("detail.title", { id: displayNo })}</Link>}
      record={ready ? q.data ?? null : null}
      qrPaths={ready ? qr.data.paths : undefined}
      settings={s.data}
      prints={q.data?.receiptPrints ?? []}
      onPrint={print}
      busy={log.isPending}
      error={err ?? (qr.isError ? getLang() === "ru" ? "Не удалось проверить версию записи и получить QR-код." : "Qeydin versiyasını yoxlamaq və QR kodu almaq mümkün olmadı." : null)}
      placeholder={q.isLoading || qr.isLoading ? <SkeletonBlock className="mx-auto h-[600px] w-[148mm]" /> : <div className="sb-card"><ErrorState onRetry={async () => {
        const latest = await q.refetch();
        if (latest.data?.version === q.data?.version && latest.data) await qr.refetch();
      }} /></div>}
    />
  );
}
