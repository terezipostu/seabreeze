import { Router, type IRouter } from "express";
import { GetMetaResponse } from "@workspace/api-zod";
import { requireAuth } from "../lib/auth";
import { buildMeta } from "../lib/meta";
import { HAULING_TARGET_LABELS } from "../lib/hauling/history/parse";

const router: IRouter = Router();

/** What a column of a detail sheet of the hauling bookkeeping can be mapped to (kept beside its reader, joined here). */
const haulingImportTargets = Object.entries(HAULING_TARGET_LABELS).map(([key, label]) => ({ key, label }));
// All fields are code-defined; validate once, then set the request language separately.
const staticMeta = GetMetaResponse.parse({ ...buildMeta(), haulingImportTargets, language: "az" });

/**
 * The names are written here in Azerbaijani and worded in the language of the
 * request on the way out (lib/i18n); `language` tells the panel which one it got.
 */
router.get("/meta", requireAuth, (req, res): void => {
  res.json({ ...staticMeta, language: req.lang ?? "az" });
});

export default router;
