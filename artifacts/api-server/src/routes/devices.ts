import { Router, type IRouter, type Response } from "express";
import {
  ListDevicesQueryParams,
  ListDevicesResponse,
  CountDeviceRequestsResponse,
  ApproveDeviceParams,
  ApproveDeviceResponse,
  RejectDeviceParams,
  RejectDeviceResponse,
  UnblockDeviceParams,
} from "@workspace/api-zod";
import { requirePermission } from "../lib/auth";
import { HttpError } from "../lib/http-error";
import { approveDevice, countPendingDevices, listDevices, rejectDevice, unblockDevice } from "../lib/devices";

/**
 * «Cihaz üzrə giriş sorğuları» — the review screen of Admin and Super Admin.
 * The sign-in side of device approval lives in `routes/auth.ts`.
 */
const router: IRouter = Router();

function sendError(res: Response, err: unknown): boolean {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...err.extra });
    return true;
  }
  return false;
}

router.get("/devices", requirePermission("devices.review"), async (req, res): Promise<void> => {
  const query = ListDevicesQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  res.json(ListDevicesResponse.parse(await listDevices(query.data.status ?? "pending")));
});

router.get("/devices/count", requirePermission("devices.review"), async (_req, res): Promise<void> => {
  res.json(CountDeviceRequestsResponse.parse({ pending: await countPendingDevices() }));
});

router.post("/devices/:id/approve", requirePermission("devices.review"), async (req, res): Promise<void> => {
  const params = ApproveDeviceParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  try {
    res.json(ApproveDeviceResponse.parse(await approveDevice(params.data.id, req.user!)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

router.post("/devices/:id/reject", requirePermission("devices.review"), async (req, res): Promise<void> => {
  const params = RejectDeviceParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  try {
    res.json(RejectDeviceResponse.parse(await rejectDevice(params.data.id, req.user!)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

router.post("/devices/:id/unblock", requirePermission("devices.review"), async (req, res): Promise<void> => {
  const params = UnblockDeviceParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  try {
    await unblockDevice(params.data.id, req.user!);
    res.sendStatus(204);
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

export default router;
