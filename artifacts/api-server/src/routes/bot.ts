import { Router, type IRouter, type Response } from "express";
import {
  GetBotStatusResponse, ListBotNumbersResponse, CreateBotNumberBody, CreateBotNumberResponse,
  UpdateBotNumberBody, UpdateBotNumberParams, UpdateBotNumberResponse,
  ListBotRequestsQueryParams, ListBotRequestsResponse, CountBotRequestsResponse,
  DecideBotRequestBody, GetBotRequestPdfParams, DecideBotRequestParams, DecideBotRequestResponse,
  ListBotArchiveQueryParams, ListBotArchiveResponse, GetBotMediaParams, ListMyRequestsQueryParams, ListMyRequestsResponse,
} from "@workspace/api-zod";
import { eq } from "drizzle-orm";
import { db, botRequestsTable } from "@workspace/db";
import { isDocumentType } from "../lib/bot-document";
import { documentFileName } from "../lib/bot-pdf-link";
import { hasPermission } from "../lib/permissions";
import { renderDocumentPdf } from "../lib/bot-pdf";
import { requireAuth, requirePermission } from "../lib/auth";
import { listBotNumbers, saveBotNumber } from "../lib/bot-registry";
import { countBotRequests, decideBotRequest, listBotArchive, listBotRequests, listMyRequests, loadBotMedia, mergesLeadershipActs, isRequestOperator, isWarehouseCreatedAct, registrationRequest, warehouseViewNumber } from "../lib/bot-records";
import { botServices } from "../lib/bot-intake";
import { HttpError } from "../lib/http-error";

const router: IRouter = Router();
function sendError(res: Response, err: unknown) {
  if (!(err instanceof HttpError)) throw err;
  res.status(err.status).json({ error: err.message, ...err.extra });
}
router.get("/bot/status", requirePermission("bot.manage"), (_req, res): void => {
  res.json(GetBotStatusResponse.parse({ connected: botServices.transport.configured(), storageReady: botServices.storage.configured() }));
});
router.get("/bot/numbers", requirePermission("bot.manage"), async (_req, res): Promise<void> => {
  res.json(ListBotNumbersResponse.parse(await listBotNumbers()));
});
router.post("/bot/numbers", requirePermission("bot.manage"), async (req, res): Promise<void> => {
  const body = CreateBotNumberBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "Nömrə və şəxsin məlumatlarını düzgün doldurun" }); return; }
  try { res.status(201).json(CreateBotNumberResponse.parse(await saveBotNumber(null, body.data, req.user!))); }
  catch (err) { sendError(res, err); }
});
router.put("/bot/numbers/:id", requirePermission("bot.manage"), async (req, res): Promise<void> => {
  const params = UpdateBotNumberParams.safeParse(req.params), body = UpdateBotNumberBody.safeParse(req.body);
  if (!params.success || !body.success) { res.status(400).json({ error: "Nömrə və şəxsin məlumatlarını düzgün doldurun" }); return; }
  try { res.json(UpdateBotNumberResponse.parse(await saveBotNumber(params.data.id, body.data, req.user!))); }
  catch (err) { sendError(res, err); }
});
router.get("/bot/requests", requirePermission("bot.requests.view"), async (req, res): Promise<void> => {
  const query = ListBotRequestsQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: "Süzgəc düzgün deyil" }); return; }
  try { res.json(ListBotRequestsResponse.parse(await listBotRequests(query.data, req.user!))); }
  catch (err) { sendError(res, err); }
});
router.get("/bot/requests/count", requirePermission("bot.requests.view"), async (_req, res): Promise<void> => {
  res.json(CountBotRequestsResponse.parse(await countBotRequests()));
});
router.get(
  ["/bot/requests/:id/registration", "/bot/requests/by-cargo/:cargoId/registration"],
  requirePermission("bot.requests.view"), requirePermission("cargo.view"),
  requirePermission("records.create.other", "records.create.scale"),
  async (req, res): Promise<void> => {
    res.setHeader("Cache-Control", "private, no-store");
    const { id, cargoId } = req.params;
    const params = GetBotRequestPdfParams.safeParse({ id: cargoId ?? id });
    if (!params.success || params.data.id <= 0 || params.data.id > 2147483647) {
      res.status(400).json({ error: "Müraciət düzgün deyil" });
      return;
    }
    try {
      const source = cargoId !== undefined ? { cargoId: params.data.id } : { requestId: params.data.id };
      res.json(ListBotRequestsResponse.shape.items.element.parse(await registrationRequest(source, req.user!.role)));
    } catch (err) { sendError(res, err); }
  },
);
router.get("/my/requests", requirePermission("myrequests.view"), async (req, res): Promise<void> => {
  const query = ListMyRequestsQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: "Süzgəc düzgün deyil" }); return; }
  try { res.json(ListMyRequestsResponse.parse(await listMyRequests(req.user!, query.data))); }
  catch (err) { sendError(res, err); }
});
router.get(["/bot/requests/:id/pdf", "/bot/requests/:id/pdf-data"], requireAuth, async (req, res): Promise<void> => {
  const params = GetBotRequestPdfParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Müraciət düzgün deyil" }); return; }
  const [request] = await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, params.data.id));
  // The warehouse view opens only the department staff’s own release acts.
  if (!request) { res.status(404).json({ error: "Müraciət tapılmadı" }); return; }
  const actor = req.user!;
  const own = hasPermission(actor, "myrequests.view") && actor.botNumberId !== null && actor.botNumberId === request.createdByNumberId;
  const warehouseSees = hasPermission(actor, "warehouse.view") && await isWarehouseCreatedAct(request.id);
  const warehouseView = req.query["scope"] === "warehouse";
  const allowed = warehouseView ? warehouseSees : hasPermission(actor, "bot.requests.view") || warehouseSees || own;
  if (!allowed) { res.status(403).json({ error: "Bu əməliyyata icazə yoxdur" }); return; }
  // The warehouse department also opens the PDF of a Mərkəzi Anbar request that still waits for its approvals (it carries no stamp yet).
  if ((request.approvalStage !== "final" && !warehouseSees && !own) || !request.document || !isDocumentType(request.requestType)) { res.status(404).json({ error: "Müraciət tapılmadı" }); return; }
  const merged = mergesLeadershipActs(actor.role);
  const operator = isRequestOperator(actor.role);
  const viewType = (merged || operator) && request.requestType === "leadership_act" ? "release_act" : request.requestType;
  // Only the management warehouse register uses the combined display series.
  // Original documents and WhatsApp references are not renumbered.
  const viewNumber = warehouseView && merged ? await warehouseViewNumber(request.id) : undefined;
  if (warehouseView && merged && viewNumber === undefined) { res.status(404).json({ error: "Müraciət tapılmadı" }); return; }
  const pdfRequest = viewNumber === undefined ? request : { ...request, number: viewNumber, documentNumber: viewNumber };
  const pdf = await renderDocumentPdf(pdfRequest, viewType, request.document, { hideInternalApproval: operator || viewNumber !== undefined });
  const name = documentFileName(viewType, pdfRequest.documentNumber ?? pdfRequest.number);
  if (pdf.length < 5 || pdf.subarray(0, 5).toString("ascii") !== "%PDF-") { res.status(500).json({ error: "PDF sənədi düzgün yaradıla bilmədi" }); return; }
  if (req.path.endsWith("/pdf-data")) {
    res.setHeader("Cache-Control", "private, no-store");
    res.status(200).json({ name, mimeType: "application/pdf", base64: pdf.toString("base64") });
    return;
  }
  res.status(200);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Length", String(pdf.length));
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", `${req.query["inline"] === "1" ? "inline" : "attachment"}; filename="${name}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(pdf);
});
router.post("/bot/requests/:id/decision", requirePermission("bot.requests.decide"), async (req, res): Promise<void> => {
  const params = DecideBotRequestParams.safeParse(req.params), body = DecideBotRequestBody.safeParse(req.body);
  if (!params.success || !body.success) { res.status(400).json({ error: "Qərar düzgün deyil" }); return; }
  try { res.json(DecideBotRequestResponse.parse(await decideBotRequest(params.data.id, body.data.status, req.user!))); }
  catch (err) { sendError(res, err); }
});
router.get("/bot/archive", requirePermission("bot.archive.view"), async (req, res): Promise<void> => {
  const query = ListBotArchiveQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: "Süzgəc düzgün deyil" }); return; }
  try { res.json(ListBotArchiveResponse.parse(await listBotArchive(query.data))); }
  catch (err) { sendError(res, err); }
});
for (const suffix of ["", "/download"]) {
  router.get(`/bot/media/:id${suffix}`, requireAuth, async (req, res): Promise<void> => {
    const params = GetBotMediaParams.safeParse(req.params);
    if (!params.success) { res.status(400).json({ error: "Yanlış ID" }); return; }
    try {
      const media = await loadBotMedia(params.data.id, req.user!);
      const bytes = await botServices.storage.get(media.objectKey);
      const extension = media.mimeType === "application/pdf" ? "pdf" : media.mimeType.split("/")[1]!;
      res.set({
        "Content-Type": media.mimeType,
        "Content-Length": String(bytes.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `${suffix ? "attachment" : "inline"}; filename="sened-${media.id}.${extension}"`,
        // PDF uses the browser's native viewer; CSP sandbox disables that viewer.
        // HTML/SVG are never accepted, Content-Type is sniffed and nosniff is set.
        "Content-Security-Policy": "default-src 'none'; frame-ancestors 'self'",
      });
      res.send(bytes);
    } catch (err) { sendError(res, err); }
  });
}
export default router;
