import { memo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ClipboardPaste, FileText } from "lucide-react";
import { customFetch, type BotRequest } from "@workspace/api-client-react";
import { t, tk } from "@/i18n";
import { chosenPurposes, DOCUMENT_AREA_LABEL, DOCUMENT_ID_LABEL, DOCUMENT_RESPONSIBLE_LABEL,
  DECLARATION_ORGANIZATION_LABEL, RELEASE_ORGANIZATION_LABEL, DRIVER_NAME_LABEL, DRIVER_PHONE_LABEL,
  formatQuantity, isDocumentType } from "@/lib/bot-document";
import type { FillResult } from "@/lib/request-autofill";
import { cn } from "@/lib/utils";
import { fmtDT } from "@/lib/format";
import { MediaTile, senderName } from "./bot";

/** A plate is not an identifier. Only the explicit request or cargo selection can supply a reference. */
export function useRegistrationReference(requestId: number | undefined, cargoId: number | undefined, online: boolean) {
  const key = cargoId ? "by-cargo/" + cargoId : requestId;
  const endpoint = key ? "/api/bot/requests/" + key + "/registration" : "";
  return useQuery({
    queryKey: [endpoint],
    queryFn: ({ signal }) => customFetch<BotRequest>(endpoint, { signal, responseType: "json", cache: "no-store" }),
    enabled: !!key && online,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

function Detail({ label, value }: { label: string; value?: string | null }) {
  return value ? (
    <div className="py-1">
      <dt className="text-[11.5px] leading-4 text-[#59718c]">{label}</dt>
      <dd className="whitespace-pre-line text-[13px] font-semibold leading-[18px]">{value}</dd>
    </div>
  ) : null;
}

function Details({ request: r }: { request: BotRequest }) {
  const { document: doc, requestType: type } = r;
  const purposes = doc ? chosenPurposes(doc).map(p => p.label).join("\n") : "";
  return (
    <div className="px-3 pb-2 pt-1 [overflow-wrap:anywhere]">
      <dl className="flex flex-wrap justify-between gap-x-2">
        <Detail label={t("bot.req.plate")} value={doc?.plate || r.plate} />
        {isDocumentType(type) && r.documentNumber != null &&
          <Detail label={DOCUMENT_ID_LABEL[type]} value={"№ " + r.documentNumber} />}
      </dl>
      {doc?.items.length ? (
        <section className="my-1.5 rounded-md border border-[#d5e4f4] bg-[#f5f9ff] px-2">
          <h3 className="pt-1.5 text-[11.5px] font-semibold text-[#526982]">{t("bot.doc.items")}</h3>
          <ol className="divide-y divide-[#dbe7f5]">
            {doc.items.map((item, i) => (
              <li key={i} className="py-1.5">
                <div className="flex flex-wrap justify-between gap-x-2 text-[13px] font-semibold">
                  <span>{item.name}</span>
                  <span className="font-bold tabular-nums text-[#135fae]">{formatQuantity(item.quantity)} {item.unit}</span>
                </div>
                {item.serial && <div className="text-xs">{t("bot.doc.col.serial")} · {item.serial}</div>}
                {item.note && <div className="whitespace-pre-line text-xs text-[#455e7b]">{t("bot.doc.col.note")} · {item.note}</div>}
              </li>
            ))}
          </ol>
        </section>
      ) : <dl><Detail label={t("bot.req.material")} value={r.material} /></dl>}
      <dl>
        {doc && isDocumentType(type) && <>
          <Detail label={type === "declaration" ? DECLARATION_ORGANIZATION_LABEL : RELEASE_ORGANIZATION_LABEL} value={doc.organization || r.sender.company} />
          <Detail label={DOCUMENT_AREA_LABEL[type]} value={doc.area} />
          <Detail label={DOCUMENT_RESPONSIBLE_LABEL[type]} value={doc.responsible} />
          <Detail label={t("bot.doc.contactPhone")} value={doc.contactPhone} />
          <Detail label={DRIVER_NAME_LABEL} value={doc.driverName} />
          <Detail label={DRIVER_PHONE_LABEL} value={doc.driverPhone} />
        </>}
        {r.project !== doc?.area && <Detail label={t("bot.req.project")} value={r.project} />}
        {r.destination !== doc?.organization && <Detail label={t("bot.req.destination")} value={r.destination} />}
        <Detail label={t("bot.req.purpose")} value={purposes || r.purpose} />
      </dl>
      <dl className="mt-1.5 border-t border-[#dce7f4] pt-1">
        <Detail label={t("bot.req.sender")} value={senderName(r.sender)} />
        <Detail label={t("bot.req.senderPhone")} value={r.sender.phone} />
        <Detail label={t("bot.field.company")} value={r.sender.company} />
        <Detail label={t("bot.req.createdAt")} value={fmtDT(r.createdAt)} />
      </dl>
      {r.media.length > 0 && (
        <div className="mt-1 space-y-2">
          <h3 className="text-xs font-semibold">{t("bot.req.media")}</h3>
          {r.media.map(m => <MediaTile key={m.id} media={m} />)}
        </div>
      )}
    </div>
  );
}

const RequestDetails = memo(Details);

export const RequestReference = memo(function RequestReference({
  request, compact, failed, onRetry, applyRequest, busy, driverMissing,
}: {
  applyRequest: (request: BotRequest) => FillResult; busy: boolean; driverMissing: boolean;
  request?: BotRequest; compact: boolean; failed: boolean; onRetry: () => unknown;
}) {
  const [open, setOpen] = useState(true);
  const [result, setResult] = useState<FillResult | null>(null);
  return (
    <aside data-testid="request-reference" className="sticky top-[60px] z-10 order-first min-w-0 overflow-hidden rounded-lg border border-[#bad1ee] bg-white text-[#173554] shadow-sm lg:static lg:z-auto">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 bg-[#e9f2fe] px-3 py-2 text-left hover:bg-[#dfedff]">
        <FileText size={16} className="shrink-0 text-[#1e6fd9]" />
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-bold">{request ? t("bot.req.title", { n: request.number }) : t("nav.botRequests")}</span>
          {request && <span className="block text-[11.5px] font-medium text-[#426384]">
            {tk("bot.req.kind", request.kind)} · {tk("bot.req.type", request.requestType)}
          </span>}
        </span>
        <ChevronDown size={16} className={cn("shrink-0", open && "rotate-180")} />
      </button>
      {request && <div className={cn("border-t border-[#d6e6fa] px-2.5 pb-2 pt-2.5", !open && "hidden lg:block")}>
        <button type="button" data-testid="fill-request" disabled={busy}
          onClick={() => setResult(applyRequest(request))}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[#1d67cc] px-1.5 py-2.5 text-[14px] font-semibold leading-5 text-white hover:bg-[#1659b4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1659b4] disabled:opacity-60">
          <ClipboardPaste aria-hidden="true" size={17} className="shrink-0" />
          {t("reqFill.action")}
        </button>
        <div role="status" aria-live="polite" className="mt-1.5 text-center text-[12.5px] leading-[17px] text-[#506681] [overflow-wrap:anywhere]">
          {!result ? t("reqFill.hint") : "error" in result ? <span className="text-red-700">{t(result.error)}</span> : <>
            <span className="font-medium text-emerald-800">{t(result.changed ? "reqFill.filled" : "reqFill.empty")}</span>
            {driverMissing && <span> {t("reqFill.driver")}</span>}
            {result.checkUnits.length > 0 && <div className="text-amber-900">{t("reqFill.units", { items: result.checkUnits.join(", ") })}</div>}
            {result.longNote && <div className="text-amber-900">{t("reqFill.longNote")}</div>}
          </>}
        </div>
      </div>}
      {open && <div className={cn("max-h-[28dvh] overflow-y-auto border-t border-[#d6e6fa]", compact ? "lg:max-h-[32dvh]" : "lg:max-h-[56dvh]")}>
        {request ? <RequestDetails request={request} /> : failed ? (
          <div role="alert" className="p-3 text-xs">{t("common.errorTitle")}{" "}
            <button type="button" onClick={onRetry} className="font-semibold text-[#1763c5]">{t("common.retry")}</button>
          </div>
        ) : <div role="status" className="p-3 text-xs">{t("app.loading")}</div>}
      </div>}
    </aside>
  );
});
