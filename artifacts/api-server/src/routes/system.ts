import { Router, type IRouter, type RequestHandler, type Response } from "express";
import { GetInitialResetResponse, GetScaleWipeResponse, RunInitialResetBody, RunInitialResetResponse, RunScaleWipeBody, RunScaleWipeResponse } from "@workspace/api-zod";
import { isSuperAdmin } from "../lib/auth";
import { HttpError } from "../lib/http-error";
import { getScaleWipeStatus, runScaleWipe } from "../lib/scale-wipe";
import { downloadResetExport, getInitialResetStatus, runInitialReset } from "../lib/initial-reset";

const router: IRouter = Router();

/**
 * «İlkin sıfırlama» belongs to Super Admin alone: it is no permission of the
 * matrix, so no other role can be given it. As with everything Super Admin
 * does, none of these routes writes to the journal (the scale wipe, open to Texniki Admin too, writes its own entry for him).
 */
const superAdminOnly: RequestHandler = (req, res, next) => {
  if (!req.user) {
    res.status(401).json({ error: "Giriş tələb olunur" });
    return;
  }
  if (!isSuperAdmin(req.user)) {
    res.status(403).json({ error: "Bu əməliyyat üçün icazəniz yoxdur" });
    return;
  }
  next();
};

/**
 * «Tərəzi məlumatlarının silinməsi» is open to Super Admin and to Texniki Admin (role `admin`); every other role, and a visitor
 * without a session, is refused. Like the reset it is no permission of the matrix.
 */
const scaleWipeAllowed: RequestHandler = (req, res, next) => {
  if (!req.user) {
    res.status(401).json({ error: "Giriş tələb olunur" });
    return;
  }
  if (!isSuperAdmin(req.user) && req.user.role !== "admin") {
    res.status(403).json({ error: "Bu əməliyyat üçün icazəniz yoxdur" });
    return;
  }
  next();
};

/** Answers with the error when it is one a person can act on; anything else goes to the common handler. */
function sendError(res: Response, err: unknown): void {
  if (!(err instanceof HttpError)) throw err;
  res.status(err.status).json({ error: err.message, ...err.extra });
}

router.get("/system/initial-reset", superAdminOnly, async (_req, res): Promise<void> => {
  res.json(GetInitialResetResponse.parse(await getInitialResetStatus()));
});

router.post("/system/initial-reset", superAdminOnly, async (req, res): Promise<void> => {
  const parsed = RunInitialResetBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  try {
    res.json(RunInitialResetResponse.parse(await runInitialReset(parsed.data)));
  } catch (err) {
    sendError(res, err);
  }
});

router.get("/system/initial-reset/export", superAdminOnly, async (_req, res): Promise<void> => {
  try {
    await downloadResetExport(res);
  } catch (err) {
    sendError(res, err);
  }
});

router.get("/system/scale-wipe", scaleWipeAllowed, async (_req, res): Promise<void> => {
  res.json(GetScaleWipeResponse.parse(await getScaleWipeStatus()));
});

router.post("/system/scale-wipe", scaleWipeAllowed, async (req, res): Promise<void> => {
  const parsed = RunScaleWipeBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  try {
    res.json(RunScaleWipeResponse.parse(await runScaleWipe(parsed.data, req.user!)));
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
