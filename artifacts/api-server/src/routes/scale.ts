import { Router, type IRouter } from "express";
import {
  GetScaleConnectionResponse,
  UpdateScaleConnectionBody,
  UpdateScaleConnectionResponse,
  ConfirmScaleConnectionBody,
  ConfirmScaleConnectionResponse,
} from "@workspace/api-zod";
import { requirePermission } from "../lib/auth";
import { logFromRequest } from "../lib/activity";
import { HttpError } from "../lib/http-error";
import {
  getConnection,
  updateConnection,
  confirmConnection,
  serializeConnection,
} from "../lib/scale-connection";

const router: IRouter = Router();

router.get("/scale/connection", requirePermission("scale.view"), async (_req, res): Promise<void> => {
  res.json(GetScaleConnectionResponse.parse(await getConnection()));
});

router.patch("/scale/connection", requirePermission("scale.configure"), async (req, res): Promise<void> => {
  const parsed = UpdateScaleConnectionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Bağlantı parametrlərindən biri dəstəklənmir" });
    return;
  }
  try {
    const { row, changed } = await updateConnection(parsed.data);
    if (changed.length) {
      await logFromRequest(req, {
        action: "scale.connection.update",
        entityType: "settings",
        summary: "İndikator bağlantısının parametrləri dəyişdirildi; bağlantı yenidən yoxlanılmalıdır",
        details: { changed },
      });
    }
    res.json(UpdateScaleConnectionResponse.parse(serializeConnection(row)));
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    res.status(err.status).json({ error: err.message, ...err.extra });
  }
});

router.post("/scale/connection/confirm", requirePermission("scale.configure"), async (req, res): Promise<void> => {
  const parsed = ConfirmScaleConnectionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Təsdiq üçün indikatorun sabit çəkisi tələb olunur" });
    return;
  }
  try {
    const row = await confirmConnection(parsed.data, req.user!);
    await logFromRequest(req, {
      action: "scale.connection.confirm",
      entityType: "settings",
      summary: `İndikator bağlantısı yoxlanıldı (${row.scaleConfirmedKg} kq)`,
      details: { weightKg: row.scaleConfirmedKg },
    });
    res.json(ConfirmScaleConnectionResponse.parse(serializeConnection(row)));
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    res.status(err.status).json({ error: err.message, ...err.extra });
  }
});

export default router;
