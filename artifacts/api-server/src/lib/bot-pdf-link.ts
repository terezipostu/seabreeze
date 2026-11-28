import { and, asc, eq, gte, isNotNull, lt } from "drizzle-orm";
import { db, botDraftsTable, botNumbersTable, botRequestsTable } from "@workspace/db";
import { isDocumentType, type DocumentType } from "./bot-document";
import { BOT_DRAFT_TTL_MS } from "./bot-form-token";
import { parseBotPdfToken } from "./bot-pdf-token";
import { renderDocumentPdf } from "./bot-pdf";
import { HttpError } from "./http-error";

const GONE = "PDF sənədi tapılmadı. Keçidin vaxtı bitib və ya müraciət ləğv edilib.";
export const documentFileName = (type: DocumentType, number: number | string) => `${type === "release_act" ? "Buraxilis-akti" : type === "leadership_act" ? "Rehberliyin-buraxilis-akti" : "Giris-beyannamesi"}-${number}.pdf`;

/** The PDF a message link points to: an unsent form as it is now, or a sent request with its approvals as they are now. */
export async function botPdfFor(token: string, now = new Date()): Promise<{ pdf: Buffer; name: string }> {
  const target = parseBotPdfToken(token);
  if (!target) throw new HttpError(404, GONE);
  if (target.kind === "request") {
    const [request] = await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, target.requestId));
    if (!request || !request.document || !isDocumentType(request.requestType)) throw new HttpError(404, GONE);
    return { pdf: await renderDocumentPdf(request, request.requestType, request.document), name: documentFileName(request.requestType, request.documentNumber ?? request.number) };
  }
  const [draft] = await db.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, target.numberId));
  if (!draft || draft.startedAt.getTime() !== target.startedAt) {
    // The form was sent: the link in the sender's chat keeps working and shows the request made from it (the first one this
    // person made within the form's own 20 minutes), with its approvals as they are now.
    const began = new Date(target.startedAt);
    const [sent] = await db.select().from(botRequestsTable).where(and(
      eq(botRequestsTable.createdByNumberId, target.numberId), isNotNull(botRequestsTable.document),
      gte(botRequestsTable.createdAt, began), lt(botRequestsTable.createdAt, new Date(began.getTime() + BOT_DRAFT_TTL_MS + 60_000)),
    )).orderBy(asc(botRequestsTable.createdAt)).limit(1);
    if (!sent || !sent.document || !isDocumentType(sent.requestType)) throw new HttpError(404, GONE);
    return { pdf: await renderDocumentPdf(sent, sent.requestType, sent.document), name: documentFileName(sent.requestType, sent.documentNumber ?? sent.number) };
  }
  if (now.getTime() - draft.startedAt.getTime() >= BOT_DRAFT_TTL_MS || !draft.document || !isDocumentType(draft.requestType)) throw new HttpError(404, GONE);
  const [registered] = await db.select().from(botNumbersTable).where(eq(botNumbersTable.id, target.numberId));
  if (!registered?.isActive) throw new HttpError(404, GONE);
  // A draft has no number, status or approvals: the page shows the data, the sender's registration and the day the request was begun.
  const sender = { phone: registered.phone, firstName: registered.firstName, lastName: registered.lastName, position: registered.position, company: registered.company };
  const pdf = await renderDocumentPdf(
    { documentNumber: null, number: 0, createdAt: draft.startedAt, sender, status: "pending", approvals: null, decidedAt: null, decidedByName: null },
    draft.requestType, draft.document, { draft: true },
  );
  return { pdf, name: documentFileName(draft.requestType, "qaralama") };
}
