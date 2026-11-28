import { Router, type IRouter, type Response } from "express";
import { BotFormError, loadBotForm, saveBotForm } from "../lib/bot-form";
import { HttpError } from "../lib/http-error";
import { suggestFormValues } from "../lib/bot-form-suggest";
import { botPdfFor } from "../lib/bot-pdf-link";

/** Public: the link itself (signed, tied to one unfinished request) is the credential. */
const router: IRouter = Router();
function fail(res: Response, err: unknown) {
  if (err instanceof BotFormError) { res.status(err.status).json({ error: err.message, fields: err.fields }); return; }
  if (err instanceof HttpError) { res.status(err.status).json({ error: err.message }); return; }
  throw err;
}
router.use("/bot/form", (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Robots-Tag", "noindex");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});
router.get("/bot/form/:token", async (req, res): Promise<void> => {
  try { res.json(await loadBotForm(String(req.params["token"]))); } catch (err) { fail(res, err); }
});
router.get("/bot/form/:token/suggest/:field", async (req, res): Promise<void> => {
  try { res.json(await suggestFormValues(String(req.params["token"]), String(req.params["field"]), String(req.query["q"] ?? ""))); } catch (err) { fail(res, err); }
});
router.post("/bot/form/:token", async (req, res): Promise<void> => {
  try { res.json(await saveBotForm(String(req.params["token"]), req.body, new Date(), `${req.protocol}://${req.get("host")}`)); } catch (err) { fail(res, err); }
});

/** Public too: the signed link of a message is the credential. The file is drawn from the data as it is now. */
router.get("/bot/pdf/:token", async (req, res): Promise<void> => {
  try {
    const found = await botPdfFor(String(req.params["token"]));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `${req.query["download"] === "1" ? "attachment" : "inline"}; filename="${found.name}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Robots-Tag", "noindex");
    res.send(found.pdf);
  } catch (err) { fail(res, err); }
});
export default router;
