import { Router, type IRouter, type Response } from "express";
import {
  RequestReceiptRangeBody,
  RequestReceiptRangeResponse,
  SubmitOfflineOperationBody,
  SubmitOfflineOperationResponse,
} from "@workspace/api-zod";
import { requirePermission } from "../lib/auth";
import { HttpError } from "../lib/http-error";
import { issueReceiptRange, submitOperation } from "../lib/offline";

const router: IRouter = Router();

function sendError(res: Response, err: unknown): boolean {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...err.extra });
    return true;
  }
  return false;
}

// A block of receipt numbers for this browser of the weighbridge post.
router.post("/offline/receipt-ranges", requirePermission("records.create.scale"), async (req, res): Promise<void> => {
  const parsed = RequestReceiptRangeBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Kompüterin açarı düzgün deyil" });
    return;
  }
  try {
    const { deviceKey, requestKey } = parsed.data;
    res.json(RequestReceiptRangeResponse.parse(await issueReceiptRange(deviceKey, requestKey, req.user!)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

// One thing done at the post: a new record, an exit or a receipt print. What each kind needs is checked where it is applied.
// It is taken only from the account that made it: under another session the answer is 409 with code=wrong_account.
router.post(
  "/offline/operations",
  requirePermission("records.create.scale", "records.exit", "records.print"),
  async (req, res): Promise<void> => {
    const parsed = SubmitOfflineOperationBody.safeParse(req.body);
    try {
      if (!parsed.success) {
        // Nothing is stored: the operation stays on the post computer with this reason.
        res.status(400).json({
          error: "Göndərilən məlumat düzgün deyil: " + parsed.error.issues.map((i) => i.path.join(".")).join(", "),
        });
        return;
      }
      const includeDetail = req.get("X-SB-Record-Detail") === "1" && parsed.data.onConflict === "reject";
      // The generated parser strips additional fields. Keep the version the
      // operator actually opened, never the latest version at delivery time.
      const op = parsed.data;
      if (op.kind === "exit" && op.exit && req.body?.exit?.version != null) {
        const version = req.body.exit.version;
        if (!Number.isSafeInteger(version) || version < 1) throw new HttpError(400, "Qeyd versiyası düzgün deyil");
        Object.assign(op.exit, { version });
      }
      const result = await submitOperation(op, req.user!, res.locals.registration?.(), includeDetail);
      const reply = SubmitOfflineOperationResponse.parse(result);
      res.json(result.detail ? { ...reply, detail: result.detail } : reply);
    } catch (err) {
      if (!sendError(res, err)) throw err;
    }
  },
);

export default router;
