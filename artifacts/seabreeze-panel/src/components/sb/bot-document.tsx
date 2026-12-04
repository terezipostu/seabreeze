import { useState } from "react";
import { Download, Printer, Eye } from "lucide-react";
import { useAuth } from "@/lib/auth";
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
const pdfUrl = (id: number, warehouseView: boolean) => `${apiBase}/bot/requests/${id}/pdf-data${warehouseView ? "?scope=warehouse" : ""}`;

/**
 * Everything the sender filled in on the electronic form: the data, the purposes (release act) or the obligation
 * and the time it was confirmed (declaration), the goods table and the preliminary approvals (who, when, from which number). Download and print
 * give the PDF made in the layout of the paper document.
 */
export function DocumentDetail({ request, warehouseView = false }: { request: BotRequest; warehouseView?: boolean }) {
  const { session } = useAuth();
  const admin = session.user.role === "admin" || session.user.role === "super_admin";
  const [pdfError, setPdfError] = useState("");
  const [busy, setBusy] = useState(false);
  async function openPdf(download: boolean) {
    const tab = download ? null : window.open("about:blank", "_blank");
    if (!download && !tab) { setPdfError("Brauzerdə yeni pəncərəyə icazə verin."); return; }
    setBusy(true); setPdfError("");
    try {
      const res = await fetch(pdfUrl(request.id, warehouseView), { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body || typeof body.base64 !== "string" || body.mimeType !== "application/pdf") {
        throw new Error(body?.error || `PDF məlumatı alınmadı (HTTP ${res.status})`);
      }
      const raw = atob(body.base64);
      if (!raw.startsWith("%PDF-")) throw new Error("Server düzgün PDF faylı qaytarmadı.");
      const bytes = Uint8Array.from(raw, ch => ch.charCodeAt(0));
      const blob = new Blob([bytes], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      if (download) {
        const link = document.createElement("a"); link.href = url;
        link.download = typeof body.name === "string" && body.name.endsWith(".pdf") ? body.name : `Akt-${request.number}.pdf`;
        document.body.appendChild(link); link.click(); link.remove();
      } else if (tab) { tab.opener = null; tab.location.href = url; }
      setTimeout(() => URL.revokeObjectURL(url), 300000);
    } catch (err) { tab?.close(); setPdfError(err instanceof Error ? err.message : "PDF açıla bilmədi"); }
    finally { setBusy(false); }
  }
  const doc = request.document;
  if (!doc || !isDocumentType(request.requestType)) return null;
  const type = request.requestType;
  const chosen = chosenPurposes(doc);
  const signers = [[SIGNER_ROLES.handover, doc.handover], [SIGNER_ROLES.chief, doc.chief]] as const;
  return (
    <div className="space-y-2" data-testid="document-detail">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[14.5px] font-bold" data-testid="text-document-title">{DOCUMENT_TITLES[type]}</h3>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => void openPdf(false)} className={cn(btnClass("default"), "gap-1.5")}><Eye size={15} />PDF-ə bax</button>
          <button type="button" disabled={busy} onClick={() => void openPdf(true)} data-testid="link-document-pdf" className={cn(btnClass("default"), "gap-1.5")}><Download size={15} />{t("bot.doc.pdf")}</button>
          <button type="button" disabled={busy} onClick={() => void openPdf(false)} data-testid="link-document-print" className={cn(btnClass("default"), "gap-1.5")}><Printer size={15} />{t("bot.doc.print")}</button>
        </div>
      </div>
      {pdfError && <div role="alert" className="text-red-700 text-sm">{pdfError}</div>}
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
          <div className="sb-label border-b border-[#dbe5f0] px-3 py-1.5 text-[11.5px]">{admin ? t("bot.doc.approvals") : "TƏSDİQLƏR"}</div>
          <table className="sb-table w-full">
            <tbody>
              {request.approvals.map((a) => (
                <tr key={`${a.role}-${a.numberId}`} data-testid={`row-approval-${a.role}`}>
                  <td className="px-3 py-1.5 font-semibold">{a.role === "central" ? (admin ? (a.step === 2 ? "Yekun təsdiq" : "İlkin təsdiq") : "Təsdiq edən") : APPROVAL_ROLE_LABEL[a.role]}</td>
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
