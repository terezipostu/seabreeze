import { Router, type IRouter, type Response } from "express";
import multer from "multer";
import { requirePermission } from "../lib/auth";
import { HttpError } from "../lib/http-error";
import { SIGNATURE_MAX_BYTES, listSignatories, removeSignatory, saveSignatory, signatoryPicture } from "../lib/signatories";

/** 26.11.2026: the signature pictures of the people who sign the electronic acts. Only people who manage the bot numbers see or change them. */
const router: IRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: SIGNATURE_MAX_BYTES, files: 1 } });
const guard = requirePermission("bot.manage");
const fail = (res: Response, err: unknown) => {
  if (!(err instanceof HttpError)) throw err;
  res.status(err.status).json({ error: err.message });
};
const receive = (field: string) => (req: any, res: Response, next: () => void) => {
  upload.single(field)(req, res, (err) => {
    if (err) { res.status(400).json({ error: "İmza şəkli qəbul edilmədi (PNG və ya JPG, ən çoxu 1 MB)" }); return; }
    next();
  });
};

router.get("/bot/signatories", guard, async (_req, res): Promise<void> => {
  res.json(await listSignatories());
});
router.post("/bot/signatories", guard, receive("file"), async (req, res): Promise<void> => {
  try { res.status(201).json(await saveSignatory(null, req.body ?? {}, req.file?.buffer ?? null)); } catch (err) { fail(res, err); }
});
router.put("/bot/signatories/:id", guard, receive("file"), async (req, res): Promise<void> => {
  const id = Number(req.params["id"]);
  if (!Number.isInteger(id) || id < 1) { res.status(400).json({ error: "Şəxs düzgün deyil" }); return; }
  try { res.json(await saveSignatory(id, req.body ?? {}, req.file?.buffer ?? null)); } catch (err) { fail(res, err); }
});
router.delete("/bot/signatories/:id", guard, async (req, res): Promise<void> => {
  const id = Number(req.params["id"]);
  if (!Number.isInteger(id) || id < 1) { res.status(400).json({ error: "Şəxs düzgün deyil" }); return; }
  try { await removeSignatory(id); res.status(204).end(); } catch (err) { fail(res, err); }
});
router.get("/bot/signatories/:id/image", guard, async (req, res): Promise<void> => {
  const id = Number(req.params["id"]);
  const picture = Number.isInteger(id) ? await signatoryPicture(id) : null;
  if (!picture) { res.status(404).json({ error: "İmza şəkli yoxdur" }); return; }
  res.setHeader("Content-Type", picture.mime);
  res.setHeader("Cache-Control", "private, no-store");
  res.end(picture.bytes);
});

export default router;
