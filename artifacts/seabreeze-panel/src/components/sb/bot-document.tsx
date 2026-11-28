import { Download, Printer } from "lucide-react";
import type { BotRequest } from "@workspace/api-client-react";
import { apiBase } from "@/lib/format";
import { t } from "@/i18n";
import { btnClass } from "@/components/sb/ui";
import { cn } from "@/lib/utils";
import { Info, dash } from "@/components/sb/bot";
import {
  APPROVAL_ROLE_LABEL, APPROVAL_STATUS_LABEL, DECLARATION_CONFIRM_LABEL, DECLARATION_ORGANIZATION_LABEL, DOCUMENT_AREA_LABEL, DRIVER_NAME_LABEL, DRIVER_PHONE_LABEL, DOCUMENT_ID_LABEL, DOCUMENT_RESPONSIBLE_LABEL, DOCUMENT_TITLES,
  RELEASE_ORGANIZATION_LABEL, RELEASE_PHONE_LABEL, RELEASE_PLATE_LABEL, SIGNATURES_TITLE, SIGNER_ROLES, chosenPurposes, formatQuantity, isDocumentType, isReleaseLike,
} from "@/lib/bot-document";
import { fmtDT } from "@/lib/format";

/** Protected route of the server; the PDF is made from the stored form each time it is asked for. */
const pdfUrl = (id: number, inline: boolean) => `${apiBase}/bot/requests/${id}/pdf${inline ? "?inline=1" : ""}`;

/**
 * Everything the sender filled in on the electronic form: the data, the purposes (release act) or the obligation
 * and the time it was confirmed (declaration), the goods table and the preliminary approvals (who, when, from which number). Download and print
 * give the PDF made in the layout of the paper document.
 */
export function DocumentDetail({ request }: { request: BotRequest }) {
  const doc = request.document;
  if (!doc || !isDocumentType(request.requestType)) return null;
  const type = request.requestType;
  const chosen = chosenPurposes(doc);
  const signers = [[SIGNER_ROLES.chief, doc.chief], [SIGNER_ROLES.handover, doc.handover]] as const;
  return (
    <div className="space-y-2" data-testid="document-detail">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[14.5px] font-bold" data-testid="text-document-title">{DOCUMENT_TITLES[type]}</h3>
        <div className="flex gap-2">
          <a href={pdfUrl(request.id, false)} download data-testid="link-document-pdf" className={cn(btnClass("default"), "gap-1.5")}><Download size={15} />{t("bot.doc.pdf")}</a>
          <a href={pdfUrl(request.id, true)} target="_blank" rel="noopener noreferrer" data-testid="link-document-print" className={cn(btnClass("default"), "gap-1.5")}><Printer size={15} />{t("bot.doc.print")}</a>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-x-5 gap-y-2 sm:grid-cols-2">
        <Info label={DOCUMENT_ID_LABEL[type]} testId="text-document-number">{request.documentNumber == null ? "—" : `№ ${request.documentNumber}`}</Info>
        <Info label={t("bot.req.number")} testId="text-document-request-number">№ {request.number}</Info>
        <Info label={isReleaseLike(type) ? RELEASE_ORGANIZATION_LABEL : DECLARATION_ORGANIZATION_LABEL}>{dash(doc.organization ?? request.sender.company)}</Info>
        <Info label={isReleaseLike(type) ? RELEASE_PHONE_LABEL : doc.contactPhone ? t("bot.doc.contactPhone") : t("bot.req.senderPhone")}><span className="font-mono">{doc.contactPhone ?? request.sender.phone}</span></Info>
        {doc.plate && <Info label={RELEASE_PLATE_LABEL} testId="text-document-plate"><span className="font-mono">{doc.plate}</span></Info>}
        {type === "declaration" && doc.driverName && <Info label={DRIVER_NAME_LABEL} testId="text-document-driver">{doc.driverName}</Info>}
        {type === "declaration" && doc.driverPhone && <Info label={DRIVER_PHONE_LABEL} testId="text-document-driver-phone"><span className="font-mono">{doc.driverPhone}</span></Info>}
        <Info label={DOCUMENT_AREA_LABEL[type]} testId="text-document-area">{dash(doc.area)}</Info>
        <Info label={DOCUMENT_RESPONSIBLE_LABEL[type]} testId="text-document-responsible">{dash(doc.responsible)}</Info>
      </div>
      {isReleaseLike(type) ? (
        <Info label={t("bot.doc.purposes")} testId="text-document-purposes">
          <ul className="list-disc pl-5">
            {chosen.map((p) => <li key={p.id}>{p.label}</li>)}
          </ul>
        </Info>
      ) : (
        <Info label={t("bot.doc.obligation")} testId="text-document-obligation">
          {doc.obligationAcceptedAt ? `${DECLARATION_CONFIRM_LABEL} — ${fmtDT(doc.obligationAcceptedAt)}` : "—"}
        </Info>
      )}
      <div>
        <div className="sb-label mb-1 text-[11.5px]">{t("bot.doc.items")}</div>
        <div className="overflow-x-auto rounded-md border border-[#dbe5f0]">
          <table className="sb-table w-full" data-testid="table-document-items">
            <thead><tr>
              <th className="px-3 py-1.5">{t("bot.doc.col.n")}</th><th className="px-3 py-1.5">{t("bot.doc.col.name")}</th>
              {type === "declaration" && <th className="px-3 py-1.5">{t("bot.doc.col.serial")}</th>}
              <th className="px-3 py-1.5">{t("bot.doc.col.qty")}</th><th className="px-3 py-1.5">{t("bot.doc.col.unit")}</th><th className="px-3 py-1.5">{t("bot.doc.col.note")}</th>
            </tr></thead>
            <tbody>
              {doc.items.map((item, i) => (
                <tr key={i} data-testid={`row-document-item-${i}`}>
                  <td className="px-3 py-1.5">{i + 1}</td><td className="px-3 py-1.5 font-semibold">{item.name}</td>
                  {type === "declaration" && <td className="px-3 py-1.5">{dash(item.serial)}</td>}
                  <td className="px-3 py-1.5">{formatQuantity(item.quantity)}</td><td className="px-3 py-1.5">{item.unit}</td><td className="px-3 py-1.5">{dash(item.note)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {isReleaseLike(type) && (doc.chief || doc.handover) && (
        <div className="rounded-md border border-[#dbe5f0]" data-testid="document-signers">
          <div className="sb-label border-b border-[#dbe5f0] px-3 py-1.5 text-[11.5px]">{SIGNATURES_TITLE}</div>
          <table className="sb-table w-full">
            <tbody>
              {signers.map(([role, who]) => (
                <tr key={role}>
                  <td className="px-3 py-1.5 font-semibold">{role}</td>
                  <td className="px-3 py-1.5">{dash(who?.name)}</td>
                  <td className="px-3 py-1.5">{dash(who?.organization)}</td>
                  <td className="px-3 py-1.5 font-mono">{dash(who?.phone)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {isReleaseLike(type) && request.approvals && (
        <div className="rounded-md border border-[#dbe5f0]" data-testid="document-approvals">
          <div className="sb-label border-b border-[#dbe5f0] px-3 py-1.5 text-[11.5px]">{t("bot.doc.approvals")}</div>
          <table className="sb-table w-full">
            <tbody>
              {request.approvals.map((a) => (
                <tr key={a.role} data-testid={`row-approval-${a.role}`}>
                  <td className="px-3 py-1.5 font-semibold">{APPROVAL_ROLE_LABEL[a.role]}</td>
                  <td className="px-3 py-1.5">{a.name}{a.position && <div className="text-[11.5px] text-[#788da7]" data-testid={`text-approval-position-${a.role}`}>{a.position}</div>}</td>
                  <td className="px-3 py-1.5" data-testid={`text-approval-status-${a.role}`}>{APPROVAL_STATUS_LABEL[a.status]}</td>
                  <td className="px-3 py-1.5">{a.decidedAt ? fmtDT(a.decidedAt) : "—"}</td>
                  <td className="px-3 py-1.5 font-mono">{a.status === "pending" ? "—" : a.phone}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
