import { changed } from "../lib/live-updates";
import { timingSafeEqual } from "node:crypto";
import { Router, raw, type IRouter } from "express";
import { botServices, processBotNotification } from "../lib/bot-intake";
import { botSignatureFailure } from "../lib/bot-signature";
import { HttpError } from "../lib/http-error";
import { botPublicOrigin } from "../lib/bot-pdf-token";

/** Mounted BEFORE express.json and session middleware: signatures cover exact bytes. */
const router: IRouter = Router();
router.get("/api/bot/webhook", (req, res): void => {
  const expected = process.env["WHATSAPP_VERIFY_TOKEN"];
  const token = req.query["hub.verify_token"], challenge = req.query["hub.challenge"];
  const supplied = typeof token === "string" ? Buffer.from(token) : Buffer.alloc(0);
  const wanted = Buffer.from(expected ?? "");
  if (!expected || req.query["hub.mode"] !== "subscribe" || supplied.length !== wanted.length || !timingSafeEqual(supplied, wanted) || typeof challenge !== "string" || challenge.length > 200) {
    res.sendStatus(403); return;
  }
  res.type("text/plain").send(challenge);
});
router.post("/api/bot/webhook", raw({ type: "application/json", limit: "2mb" }), async (req, res): Promise<void> => {
  const secret = process.env["WHATSAPP_APP_SECRET"];
  if (!secret || !botServices.transport.configured()) {
    res.status(503).json({ error: "WhatsApp botu qoşulmayıb" }); return;
  }
  const reason = botSignatureFailure(req.body, req.get("X-Hub-Signature-256"), secret);
  if (reason) {
    req.log.warn({ event: "bot.webhook.rejected", reason }, "WhatsApp bildirişinin imzası təsdiqlənmədi");
    res.sendStatus(403); return;
  }
  let payload: unknown;
  try { payload = JSON.parse(req.body.toString("utf8")); }
  catch { res.status(400).json({ error: "Yanlış bildiriş" }); return; }
  try {
    // No detached work after HTTP 200: Autoscale may suspend immediately afterwards.
    // A retryable failure returns 503 and has no processed marker.
    const processed = await processBotNotification(payload, undefined, undefined, { origin: botPublicOrigin(`${req.protocol}://${req.get("host")}`) ?? undefined });
    if (processed) changed("requests");
    res.sendStatus(200);
  } catch (err) {
    if (err instanceof HttpError && err.status === 400) {
      res.status(400).json({ error: err.message }); return;
    }
    // Never forward/log an upstream error with URLs or token-bearing headers.
    req.log.warn({ event: "bot.webhook.retry" }, "Bot notification not processed; provider should retry");
    res.status(503).json({ error: "Bildiriş emal edilmədi; təkrar göndərilə bilər" });
  }
});
export default router;
