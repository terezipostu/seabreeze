import { Router, type IRouter } from "express";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import {
  LoginBody,
  LoginResponse,
  GetMeResponse,
  ChangePasswordBody,
  SetLanguageBody,
  GetDeviceStatusQueryParams,
  GetDeviceStatusResponse,
  ShareDeviceLocationBody,
} from "@workspace/api-zod";
import {
  finishLogin,
  destroySession,
  requireAuth,
  serializeUser,
  loginLocked,
  noteLoginFailure,
  clearLoginFailures,
} from "../lib/auth";
import { permissionsFor, visibleOperationTypes } from "../lib/permissions";
import { logFromRequest } from "../lib/activity";
import { prepareEntry } from "./entry-summary";
import { getSettings } from "../lib/settings";
import { clientAddress } from "../lib/client-ip";
import {
  browserDeviceStatus,
  deviceCode,
  ensureDeviceId,
  passDeviceGate,
  renewDeviceCookie,
  shareLocation,
} from "../lib/devices";

const router: IRouter = Router();

async function sessionPayload(user: NonNullable<Express.Request["user"]>, deviceVerified: boolean, journalHidden?: boolean) {
  // Preserve initial settings creation on an unconfigured installation.
  const hidden = journalHidden ?? (await getSettings()).journalHidden;
  return {
    user: serializeUser(user, deviceVerified),
    permissions: permissionsFor(user),
    visibleOperationTypes: visibleOperationTypes(user.role),
    journalVisible: !hidden || user.role === "super_admin",
  };
}

router.post("/auth/login", async (req, res): Promise<void> => {
  const parsed = LoginBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "İstifadəçi adı və şifrə tələb olunur" });
    return;
  }
  const username = parsed.data.username.trim().toLowerCase();
  const ip = clientAddress(req.headers, req.socket.remoteAddress).ip;
  if (loginLocked(username, ip)) {
    res.status(401).json({ error: "Çox sayda uğursuz cəhd. 5 dəqiqə sonra yenidən yoxlayın." });
    return;
  }
  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.username, username));
  const ok = user ? await bcrypt.compare(parsed.data.password, user.passwordHash) : false;
  if (!user || !ok || !user.isActive) {
    noteLoginFailure(username, ip);
    res.status(401).json({ error: "İstifadəçi adı və ya şifrə yanlışdır" });
    return;
  }
  clearLoginFailures(username, ip);

  // The password is right. A profile bound to approved devices opens a session
  // only from one of them; an unknown browser leaves a request and waits.
  const deviceId = ensureDeviceId(req, res);
  const gate = await passDeviceGate(req, user, deviceId);
  if (gate.outcome === "gone") {
    res.status(401).json({ error: "İstifadəçi adı və ya şifrə yanlışdır" });
    return;
  }
  if (gate.outcome === "pending") {
    res.status(403).json({
      error: "Bu cihaz təsdiq gözləyir",
      code: "device_pending",
      deviceCode: deviceCode(deviceId),
    });
    return;
  }
  if (gate.outcome === "blocked") {
    res.status(403).json({
      error: "Bu cihazdan giriş bloklanıb",
      code: "device_blocked",
      deviceCode: deviceCode(deviceId),
    });
    return;
  }

  const verified = gate.outcome === "approved";
  const signedIn = await finishLogin(res, user, deviceId, verified);
  if (!signedIn) {
    res.status(401).json({ error: "İstifadəçi adı və ya şifrə yanlışdır" });
    return;
  }
  req.user = user;
  const payload = await sessionPayload(user, verified, signedIn.journalHidden);
  const response = LoginResponse.parse(payload);
  // notifyWrites drops earlier results on POST completion. Start this
  // session's read after that invalidation, never on a rejected login.
  res.once("finish", () => prepareEntry(user, signedIn.sessionId, req.get("X-SB-Start")));
  res.json(response);
});

// ---------------------------------------------------------------- the waiting screen (no session)

/**
 * Both routes answer only about the browser that asks — it is recognised by
 * its own device cookie — and only for a profile whose password was entered
 * correctly in that browser before. Anybody else gets «no request».
 */
router.get("/auth/device-status", async (req, res): Promise<void> => {
  const query = GetDeviceStatusQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "İstifadəçi adı tələb olunur" });
    return;
  }
  res.json(GetDeviceStatusResponse.parse(await browserDeviceStatus(req, query.data.username)));
});

router.post("/auth/device-location", async (req, res): Promise<void> => {
  const parsed = ShareDeviceLocationBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Koordinatlar düzgün deyil" });
    return;
  }
  const stored = await shareLocation(req, parsed.data.username, {
    latitude: parsed.data.latitude,
    longitude: parsed.data.longitude,
    accuracy: parsed.data.accuracy ?? null,
  });
  if (!stored) {
    res.status(404).json({ error: "Bu cihazdan gözləyən sorğu yoxdur" });
    return;
  }
  res.sendStatus(204);
});

router.post("/auth/logout", requireAuth, async (req, res): Promise<void> => {
  await logFromRequest(req, {
    action: "auth.logout",
    entityType: "user",
    entityId: req.user!.id,
    summary: `${req.user!.fullName} sistemdən çıxdı`,
  });
  await destroySession(req, res);
  res.sendStatus(204);
});

router.get("/auth/me", requireAuth, async (req, res): Promise<void> => {
  renewDeviceCookie(req, res);
  res.setHeader("Cache-Control", "private, no-store");
  const session = GetMeResponse.parse(await sessionPayload(req.user!, req.deviceVerified === true, req.sessionJournalHidden));
  if (req.get("X-SB-Overview") === "2" && res.locals.dashboardReads) {
    const dashboardChoices: unknown[] = [];
    for (const read of res.locals.dashboardReads) {
      try { dashboardChoices.push(read()); }
      catch { req.log?.warn("Skipping unavailable department during session restore"); }
    }
    res.json({ ...session, dashboardChoices });
    return;
  }
  if (res.locals.summary) {
    try {
      const firstDashboard = res.locals.summary();
      res.json({ ...session, firstDashboard });
      return;
    } catch {
      req.log?.warn("Skipping unavailable dashboard during session restore");
    }
  }
  res.json(session);
  prepareEntry(req.user!, req.sessionId, req.get("X-SB-Start"));
});

router.post("/auth/password", requireAuth, async (req, res): Promise<void> => {
  const parsed = ChangePasswordBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Yeni şifrə ən azı 6 simvol olmalıdır" });
    return;
  }
  const ok = await bcrypt.compare(parsed.data.currentPassword, req.user!.passwordHash);
  if (!ok) {
    res.status(400).json({ error: "Cari şifrə yanlışdır" });
    return;
  }
  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 10);
  await db
    .update(usersTable)
    .set({ passwordHash })
    .where(eq(usersTable.id, req.user!.id));
  await logFromRequest(req, {
    action: "auth.password_change",
    entityType: "user",
    entityId: req.user!.id,
    summary: `${req.user!.fullName} öz şifrəsini dəyişdi`,
  });
  res.sendStatus(204);
});

/**
 * The interface language of the account. It is a setting of the person's own
 * screen, not an action on the data: it leaves no row in the journal.
 */
router.put("/auth/language", requireAuth, async (req, res): Promise<void> => {
  const parsed = SetLanguageBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dil düzgün seçilməyib" });
    return;
  }
  await db
    .update(usersTable)
    .set({ language: parsed.data.language })
    .where(eq(usersTable.id, req.user!.id));
  res.sendStatus(204);
});

export default router;
