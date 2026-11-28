import { Router, type IRouter, type Response } from "express";
import {
  GetCurrentNoticeResponse,
  ListNoticesResponse,
  CreateNoticeBody,
  CreateNoticeResponse,
  CancelNoticeParams,
  CancelNoticeResponse,
  FinishNoticeParams,
  FinishNoticeResponse,
} from "@workspace/api-zod";
import { requirePermission } from "../lib/auth";
import { HttpError } from "../lib/http-error";
import { cancelNotice, createNotice, currentNotice, finishNotice, listNotices } from "../lib/notices";

/** «Bildirişlər» — notices of improvement works. */
const router: IRouter = Router();

function sendError(res: Response, err: unknown): boolean {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...err.extra });
    return true;
  }
  return false;
}

/**
 * Read by every screen, the sign-in page included, so it needs no session —
 * and gives away nothing but the stage and the two times.
 */
router.get("/notices/current", async (_req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  res.json(GetCurrentNoticeResponse.parse(await currentNotice()));
});

router.get("/notices", requirePermission("notices.manage"), async (_req, res): Promise<void> => {
  res.json(ListNoticesResponse.parse(await listNotices()));
});

/**
 * The generated schema turns whatever it is given into a date — an empty value
 * would become 1 January 1970, and a time without a zone would be read in the
 * server's own zone — so a time is accepted only as a written-out instant with
 * its zone («2026-11-21T00:30:00+04:00» or «…Z»).
 */
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

function isInstantText(value: unknown): boolean {
  return typeof value === "string" && INSTANT_RE.test(value) && !Number.isNaN(Date.parse(value));
}

router.post("/notices", requirePermission("notices.manage"), async (req, res): Promise<void> => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const timesWritten =
    isInstantText(body["startsAt"]) &&
    isInstantText(body["endsAt"]) &&
    (body["publishAt"] === undefined || body["publishAt"] === null || isInstantText(body["publishAt"]));
  const parsed = timesWritten ? CreateNoticeBody.safeParse(body) : null;
  if (!parsed || !parsed.success) {
    res.status(400).json({ error: "Başlama və bitmə vaxtı düzgün daxil edilməlidir" });
    return;
  }
  try {
    res.status(201).json(CreateNoticeResponse.parse(await createNotice(parsed.data, req.user!)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

router.post("/notices/:id/cancel", requirePermission("notices.manage"), async (req, res): Promise<void> => {
  const params = CancelNoticeParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  try {
    res.json(CancelNoticeResponse.parse(await cancelNotice(params.data.id, req.user!)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

router.post("/notices/:id/finish", requirePermission("notices.manage"), async (req, res): Promise<void> => {
  const params = FinishNoticeParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  try {
    res.json(FinishNoticeResponse.parse(await finishNotice(params.data.id, req.user!)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

export default router;
