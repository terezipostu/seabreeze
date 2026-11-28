import { Router, type IRouter } from "express";
import { GetSettingsResponse, UpdateSettingsBody, UpdateSettingsResponse } from "@workspace/api-zod";
import { requirePermission, isSuperAdmin } from "../lib/auth";
import { getSettings, updateSettings, serializeSettings } from "../lib/settings";
import { logFromRequest } from "../lib/activity";

const router: IRouter = Router();

/** Longest company / post name and receipt footer the settings accept. */
export const NAME_MAX = 200;
export const RECEIPT_FOOTER_MAX = 300;

// The post's parameters (its name, the receipt footer) belong to Tərəzi: every Tərəzi role reads them, no other role does.
router.get("/settings", requirePermission("records.view"), async (_req, res): Promise<void> => {
  res.json(GetSettingsResponse.parse(serializeSettings(await getSettings())));
});

router.patch("/settings", requirePermission("settings.receipt", "settings.manage"), async (req, res): Promise<void> => {
  const parsed = UpdateSettingsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  const patch: Parameters<typeof updateSettings>[0] = {};
  if (parsed.data.companyName !== undefined) {
    const v = parsed.data.companyName.trim();
    if (!v) return void res.status(400).json({ error: "Şirkət adı boş ola bilməz", field: "companyName" });
    if (v.length > NAME_MAX) return void res.status(400).json({ error: `Şirkət adı ${NAME_MAX} simvoldan uzun ola bilməz`, field: "companyName" });
    patch.companyName = v;
  }
  if (parsed.data.checkpointName !== undefined) {
    const v = parsed.data.checkpointName.trim();
    if (!v) return void res.status(400).json({ error: "Postun adı boş ola bilməz", field: "checkpointName" });
    if (v.length > NAME_MAX) return void res.status(400).json({ error: `Postun adı ${NAME_MAX} simvoldan uzun ola bilməz`, field: "checkpointName" });
    patch.checkpointName = v;
  }
  if (parsed.data.receiptFooter !== undefined) {
    if (parsed.data.receiptFooter.length > RECEIPT_FOOTER_MAX) {
      return void res.status(400).json({ error: `Qəbzin alt yazısı ${RECEIPT_FOOTER_MAX} simvoldan uzun ola bilməz`, field: "receiptFooter" });
    }
    patch.receiptFooter = parsed.data.receiptFooter;
  }
  if (parsed.data.journalHidden !== undefined) {
    if (!isSuperAdmin(req.user)) {
      res.status(403).json({ error: "Jurnal rejimini yalnız Super Admin dəyişə bilər" });
      return;
    }
    patch.journalHidden = parsed.data.journalHidden;
  }
  const row = await updateSettings(patch);
  await logFromRequest(req, {
    action: "settings.update",
    entityType: "settings",
    summary: "Sistem parametrləri dəyişdirildi",
    details: { changed: Object.keys(patch) },
  });
  res.json(UpdateSettingsResponse.parse(serializeSettings(row)));
});

export default router;
