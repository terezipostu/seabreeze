import { recordAdmin } from "../lib/record-admin";
import { db, botRequestsTable, recordsTable, warehouseCargoTable } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { outsideBin, recordPage } from "../lib/records";
import { waitingDispatches, actItems, warehouseDispatchItems } from "../lib/warehouse-dispatch";
import { normalizePlate } from "../lib/text";
import { readSummary } from "../lib/shared-read";
import { Router, type IRouter, type Response } from "express";
import {
  ListCargoQueryParams,
  ListCargoResponse,
  CountCargoResponse,
  ListCargoOptionsQueryParams,
  ListCargoOptionsResponse,
  ExportCargoQueryParams,
  GetCargoParams,
  GetCargoResponse,
  DecideCargoParams,
  DecideCargoBody,
  DecideCargoResponse,
  LinkRecordCargoParams,
  LinkRecordCargoBody,
  LinkRecordCargoResponse,
  UnlinkRecordCargoParams,
  ListWarehouseRequestsQueryParams,
  ListWarehouseRequestsResponse,
  CountWarehouseRequestsResponse,
} from "@workspace/api-zod";
import multer from "multer";
import { requirePermission } from "../lib/auth";
import { logFromRequest } from "../lib/activity";
import { HttpError } from "../lib/http-error";
import { getSettings } from "../lib/settings";
import { bakuDateString } from "../lib/time";
import { readCargoChoice } from "../lib/cargo-links";
import {
  cargoForExport,
  countCargo,
  decideCargo,
  getCargo,
  linkRecord,
  listCargo,
  listWarehouseCargoOverview,
  listCargoOptions,
  unlinkRecord,
} from "../lib/cargo";
import { countBotRequests, listBotRequests } from "../lib/bot-records";
import { CARGO_IMPORT_MAX_ROWS, importCargoXlsx, streamCargoImportTemplate } from "../lib/cargo-import";
import { CARGO_ALL_LISTS_LABEL, CARGO_LIST_LABELS, cargoFilterTexts, streamCargoXlsx } from "../lib/cargo-excel";

/**
 * Mərkəzi Anbar (v2.6). The cargo is read by two departments through the same
 * routes: Tərəzi roles come with `cargo.view` («Anbar müraciətləri»), the
 * warehouse manager with `warehouse.view` (the Mərkəzi Anbar department). The
 * status is decided and a saved record is linked in Tərəzi only; the export
 * belongs to the Mərkəzi Anbar department only.
 */
const router: IRouter = Router();
const READ = ["cargo.view", "warehouse.view"] as const;
router.get("/cargo/:id/dispatch-items", requirePermission("warehouse.view"), async (req, res): Promise<void> => {
  res.set("Cache-Control", "private, no-store");
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) {
    res.status(400).json({ error: "Yanlış nömrə" });
    return;
  }
  const [row] = await db.select({ items: actItems }).from(warehouseCargoTable)
    .innerJoin(botRequestsTable, eq(botRequestsTable.id, warehouseCargoTable.dispatchRequestId))
    .where(eq(warehouseCargoTable.id, id)).limit(1);
  if (!row) {
    res.status(404).json({ error: "Akt tapılmadı" });
    return;
  }
  res.json(warehouseDispatchItems(row.items));
});

// The immutable, one-off reconciliation report contains IDs and reason codes.
// No document or original product data is exposed from the backup journal.
router.get("/cargo/repair/report", requirePermission("warehouse.view"), async (req, res): Promise<void> => {
  res.set("Cache-Control", "private, no-store");
  if (!recordAdmin(req.user!)) {
    res.status(403).json({ error: "İcazə yoxdur" });
    return;
  }
  const { rows } = await db.execute(sql`
    with linked as (
      select r.id as rid,min(x.cargo_id) as cid
      from public.warehouse_cargo_records x join public.records r on r.id=x.record_id
      where r.status <> 'cancelled' group by r.id
    )
    select a.summary,
      coalesce((select jsonb_agg(v.item || jsonb_build_object('cargoId',l.cid) order by v.pos)
        from jsonb_array_elements(a.reviews) with ordinality v(item,pos)
        left join linked l on l.rid=(v.item->>'recordId')::int),'[]'::jsonb) as reviews,
      coalesce((select jsonb_agg(jsonb_build_object('recordId',d.rid,'cargoId',d.cid) order by d.rid)
        from linked d join sb_registration.cargo_act_changes h on h.id=d.rid where h.entity='goods'),
        '[]'::jsonb) as corrected
    from sb_registration.cargo_act_repair a where a.key='v2'`);
  res.json(rows[0] ?? null);
});

// Scope and read in one statement. Warehouse viewers cannot browse arbitrary
// scale IDs, access contact phone numbers or fetch offline keys and print data.
router.get("/cargo/:id/records/:recordId", requirePermission("warehouse.view"), async (req, res): Promise<void> => {
  const [cargoId, id] = [req.params.id, req.params.recordId].map(Number);
  res.set("Cache-Control", "private, no-store");
  if (![cargoId, id].every(n => Number.isInteger(n) && n > 0 && n <= 2147483647)) {
    res.status(400).json({ error: "Qeyd nömrəsi düzgün deyil" });
    return;
  }
  const [r] = await recordPage(and(eq(recordsTable.id, id), outsideBin,
    sql`exists (select 1 from warehouse_cargo_records wc where wc.cargo_id = ${cargoId} and wc.record_id = ${recordsTable.id})`
  ), [], 1);
  if (!r) {
    res.status(404).json({ error: "Bağlı qeyd tapılmadı" });
    return;
  }
  res.json({
    id: r.id, operationType: r.operationType, status: r.status, direction: r.direction,
    entryAt: r.entryAt, exitAt: r.exitAt, operationDate: r.operationDate, createdByName: r.createdByName,
    plateNumber: r.plateNumber, vehicleMake: r.vehicleMake, driverName: r.driverName,
    senderCompanyName: r.senderCompanyName, receiverCompanyName: r.receiverCompanyName,
    projectName: r.projectName, extraProjects: r.extraProjects,
    documentNo: r.documentNo, receiptNo: r.receiptNo, originalReceiptNo: r.originalReceiptNo,
    order1cNo: r.order1cNo, receivedBy: r.receivedBy, note: r.note,
    lines: r.lines.map(({ id, productName, quantity, unit, unitText, documentWeightKg }) =>
      ({ id, productName, quantity, unit, unitText, documentWeightKg })),
  });
});


function sendError(res: Response, err: unknown): void {
  if (!(err instanceof HttpError)) throw err;
  res.status(err.status).json({ error: err.message, ...err.extra });
}

router.get("/cargo", requirePermission(...READ), async (req, res): Promise<void> => {
  const query = ListCargoQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Süzgəc düzgün deyil" });
    return;
  }
  try {
    res.json(ListCargoResponse.parse(await listCargo(query.data, req.user!)));
  } catch (err) {
    sendError(res, err);
  }
});

export function warehouseSummary(
  user: Parameters<typeof listWarehouseCargoOverview>[1], query: ReturnType<typeof ListCargoQueryParams.parse>,
) {
  const { direction, dateFrom, dateTo, search, page } = query;
  const { role, botNumberId } = user;
  const input = { direction, dateFrom, dateTo, search, page };
  return { key: ["cargo", role, botNumberId, input], run: () => listWarehouseCargoOverview(input, { role, botNumberId }) };
}

// Static paths before `:id`.
router.get("/cargo/overview", requirePermission("warehouse.view"), async (req, res): Promise<void> => {
  const query = ListCargoQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Süzgəc düzgün deyil" });
    return;
  }
  try {
    res.setHeader("Cache-Control", "private, no-store");
    res.json(res.locals.summary?.() ?? await readSummary(req.sessionId, warehouseSummary(req.user!, query.data)));
  } catch (err) {
    sendError(res, err);
  }
});

router.get("/cargo/count", requirePermission(...READ), async (_req, res): Promise<void> => {
  res.json(CountCargoResponse.parse(await countCargo()));
});

router.get("/cargo/dispatches", requirePermission("records.create.other", "records.create.scale"), async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "private, no-store");
  const { cargoId, plate } = req.query;
  if (typeof cargoId === "string" && /^\d{1,10}$/.test(cargoId) && +cargoId > 0 && +cargoId <= 2147483647 && plate == null) {
    res.json(await waitingDispatches({ cargoId: +cargoId }));
  } else if (typeof plate === "string" && plate.length <= 50 && normalizePlate(plate).length >= 2 && cargoId == null) {
    res.json(await waitingDispatches({ plate }));
  } else {
    res.status(400).json({ error: "Yük və ya avtomobil nömrəsi düzgün deyil" });
  }
});

router.get("/cargo/options", requirePermission("cargo.view"), async (req, res): Promise<void> => {
  const query = ListCargoOptionsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Süzgəc düzgün deyil" });
    return;
  }
  res.json(ListCargoOptionsResponse.parse(await listCargoOptions(query.data.search, req.user!)));
});

router.get("/cargo/export", requirePermission("warehouse.export"), async (req, res): Promise<void> => {
  const query = ExportCargoQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Süzgəc düzgün deyil" });
    return;
  }
  const filters = query.data;
  let rows;
  try {
    rows = await cargoForExport(filters, req.user!);
  } catch (err) {
    sendError(res, err);
    return;
  }
  const settings = await getSettings();
  const texts = cargoFilterTexts(filters);
  await logFromRequest(req, {
    action: "export.cargo",
    entityType: "export",
    summary: `Mərkəzi Anbar — Excel ixrac (${filters.list ? CARGO_LIST_LABELS[filters.list] : CARGO_ALL_LISTS_LABEL}${texts.length ? `; ${texts.join("; ")}` : ""})`,
    details: { ...filters, cargo: rows.length },
  });
  await streamCargoXlsx(
    res,
    { companyName: settings.companyName, generatedBy: req.user!.fullName, generatedAt: new Date() },
    `merkezi-anbar-yukler-${bakuDateString(new Date())}.xlsx`,
    filters,
    rows,
  );
});

router.get("/cargo/import/template", requirePermission("warehouse.import"), async (_req, res): Promise<void> => {
  await streamCargoImportTemplate(res, "merkezi-anbar-idxal-sablonu.xlsx");
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
/** `?mode=check` judges the file and stores nothing; `?mode=import` stores the accepted rows. */
router.post("/cargo/import", requirePermission("warehouse.import"), (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (err) { res.status(400).json({ error: "Fayl qəbul edilmədi (ən çoxu 5 MB, bir .xlsx faylı)" }); return; }
    next();
  });
}, async (req, res): Promise<void> => {
  const file = req.file;
  if (!file) { res.status(400).json({ error: "Fayl seçilməyib" }); return; }
  if (!/\.xlsx$/i.test(file.originalname)) { res.status(400).json({ error: "Yalnız .xlsx faylları dəstəklənir" }); return; }
  const mode = req.query["mode"] === "import" ? "import" : "check";
  try {
    const result = await importCargoXlsx(file.buffer, mode, req.user!);
    if (mode === "import") {
      await logFromRequest(req, {
        action: "import.cargo", entityType: "import",
        summary: `Mərkəzi Anbar — Excel idxal: ${result.accepted} yük əlavə edildi, ${result.duplicates} təkrar, ${result.errors} xətalı sətir`,
        details: { totalRows: result.totalRows, accepted: result.accepted, duplicates: result.duplicates, errors: result.errors, limit: CARGO_IMPORT_MAX_ROWS },
      });
    }
    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

/** Mərkəzi Anbar «Müraciətlər»: the requests sent from an «Anbar müdiri» number — the same rows Tərəzi lists, read-only here. */
router.get("/warehouse/requests", requirePermission("warehouse.view"), async (req, res): Promise<void> => {
  const query = ListWarehouseRequestsQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: "Süzgəc düzgün deyil" }); return; }
  try { res.json(ListWarehouseRequestsResponse.parse(await listBotRequests({ ...query.data, sourceKind: "warehouse" }, req.user!))); }
  catch (err) { sendError(res, err); }
});
router.get("/warehouse/requests/count", requirePermission("warehouse.view"), async (_req, res): Promise<void> => {
  res.json(CountWarehouseRequestsResponse.parse(await countBotRequests("warehouse")));
});

router.get("/cargo/:id", requirePermission(...READ), async (req, res): Promise<void> => {
  const params = GetCargoParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  try {
    res.json(GetCargoResponse.parse(await getCargo(params.data.id, req.user!)));
  } catch (err) {
    sendError(res, err);
  }
});

router.post("/cargo/:id/decision", requirePermission("cargo.decide"), async (req, res): Promise<void> => {
  const params = DecideCargoParams.safeParse(req.params);
  const body = DecideCargoBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Qərar düzgün deyil" });
    return;
  }
  try {
    res.json(DecideCargoResponse.parse(await decideCargo(params.data.id, body.data.action, req.user!)));
  } catch (err) {
    sendError(res, err);
  }
});

router.put("/records/:id/cargo", requirePermission("cargo.link"), async (req, res): Promise<void> => {
  const params = LinkRecordCargoParams.safeParse(req.params);
  const body = LinkRecordCargoBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Yükü düzgün seçin" });
    return;
  }
  try {
    const choice = readCargoChoice(body.data);
    if (!choice) throw new HttpError(400, "Mövcud yükü və ya yeni yükün istiqamətini seçin");
    res.json(LinkRecordCargoResponse.parse(await linkRecord(params.data.id, choice, req.user!)));
  } catch (err) {
    sendError(res, err);
  }
});

router.delete("/records/:id/cargo", requirePermission("cargo.link"), async (req, res): Promise<void> => {
  const params = UnlinkRecordCargoParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  try {
    await unlinkRecord(params.data.id, req.user!);
    res.status(204).end();
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
