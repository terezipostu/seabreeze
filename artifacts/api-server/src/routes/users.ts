import { Router, type IRouter, type Request, type RequestHandler, type Response } from "express";
import bcrypt from "bcryptjs";
import { and, asc, eq, inArray, exists, ne } from "drizzle-orm";
import { db, usersTable, userDevicesTable, botNumbersTable, type Role, type User } from "@workspace/db";
import {
  ListUsersResponse,
  ListUserBotNumbersResponse,
  CreateUserBody,
  CreateUserResponse,
  UpdateUserParams,
  UpdateUserBody,
  UpdateUserResponse,
  GetUserProfileParams,
  GetUserProfileResponse,
  GetUserPhotoParams,
  SetUserPhotoParams,
  SetUserPhotoBody,
  SetUserPhotoResponse,
  DeleteUserPhotoParams,
  DeleteUserPhotoResponse,
} from "@workspace/api-zod";
import { can, requirePermission, serializeUser, isSuperAdmin, photoVersion } from "../lib/auth";
import { logFromRequest } from "../lib/activity";
import { ROLE_LABELS } from "../lib/meta";
import { FIELD_ROLES, FIELD_ROLE_KIND } from "../lib/permissions";
import { HttpError } from "../lib/records";
import {
  decodePhotoDataUrl,
  loadUserPhoto,
  removeUserPhoto,
  resolveProfileChanges,
  saveUserPhoto,
  serializeProfile,
} from "../lib/profiles";
import { applyAccountDeviceChange, gateApplies, isDeviceVerified } from "../lib/devices";

const router: IRouter = Router();

const NOT_FOUND = "İstifadəçi tapılmadı";
const SUPER_ADMIN_DEVICE = "Super Admin hesabı cihaz təsdiqinə bağlanmır";

function sendError(res: Response, err: unknown): boolean {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...err.extra });
    return true;
  }
  return false;
}

/**
 * The account a request may address. A Super Admin account does not exist for
 * anyone but a Super Admin — the same rule as in the user list — so its
 * profile, photo and settings all answer "not found" to every other role.
 */
async function visibleUser(req: Request, id: number): Promise<User | null> {
  const [target] = await db.select().from(usersTable).where(eq(usersTable.id, id));
  if (!target || (target.role === "super_admin" && !isSuperAdmin(req.user))) return null;
  return target;
}

const NO_SUCH_BOT_NUMBER = "Seçilmiş bot nömrəsi tapılmadı";
const personOf = (n: { firstName: string; lastName: string }) => `${n.firstName} ${n.lastName}`.trim();

/**
 * The bot number a role may be linked to. The three field roles (Layihə Rəhbəri, Sahə Rəisi, Sahə Anbardarı) need exactly one active
 * number of their own kind that no other account uses; every other role has none. The link is by id, never by name.
 * Exception (25.11.2026): «Anbardar» (`site_storekeeper`) may have no number at all — that is the Mərkəzi anbar Anbardar, who only reads
 * that department; with a number he is the field Anbardar as before.
 */
async function resolveBotLink(role: Role, botNumberId: number | null | undefined, selfId: number | null): Promise<number | null> {
  if (!FIELD_ROLES.includes(role)) {
    if (botNumberId != null) throw new HttpError(400, "Bot nömrəsi yalnız Layihə Rəhbəri, Sahə Rəisi və Sahə Anbardarı hesabına bağlanır", { field: "botNumberId" });
    return null;
  }
  if (botNumberId == null && role === "site_storekeeper") return null;
  if (botNumberId == null) throw new HttpError(400, `${ROLE_LABELS[role]} hesabı üçün bot nömrəsi seçilməlidir`, { field: "botNumberId" });
  const [number] = await db.select().from(botNumbersTable).where(eq(botNumbersTable.id, botNumberId));
  if (!number) throw new HttpError(400, NO_SUCH_BOT_NUMBER, { field: "botNumberId" });
  if (number.kind !== FIELD_ROLE_KIND[role as keyof typeof FIELD_ROLE_KIND]) throw new HttpError(400, `Seçilmiş nömrə «${ROLE_LABELS[role]}» növündə qeydiyyatdan keçməyib`, { field: "botNumberId" });
  if (!number.isActive) throw new HttpError(400, "Seçilmiş bot nömrəsi aktiv deyil", { field: "botNumberId" });
  const [other] = await db.select({ id: usersTable.id }).from(usersTable).where(and(eq(usersTable.botNumberId, botNumberId), selfId === null ? undefined : ne(usersTable.id, selfId)));
  if (other) throw new HttpError(409, "Bu bot nömrəsi artıq başqa hesaba bağlıdır", { field: "botNumberId" });
  return botNumberId;
}
const isUniqueViolation = (err: unknown) => (err as { code?: string; cause?: { code?: string } }).code === "23505" || (err as { cause?: { code?: string } }).cause?.code === "23505";

async function botNumberNames(ids: (number | null)[]): Promise<Map<number, string>> {
  const wanted = [...new Set(ids.filter((id): id is number => id !== null))];
  if (!wanted.length) return new Map();
  const rows = await db.select().from(botNumbersTable).where(inArray(botNumbersTable.id, wanted));
  return new Map(rows.map((n) => [n.id, personOf(n)]));
}

router.get("/users", requirePermission("users.manage"), async (req, res): Promise<void> => {
  // EXISTS preserves one row per user even with several approved browsers.
  const rows = await db
    .select({
      user: usersTable,
      number: { firstName: botNumbersTable.firstName, lastName: botNumbersTable.lastName },
      verified: exists(db.select({ id: userDevicesTable.id }).from(userDevicesTable)
        .where(and(eq(userDevicesTable.userId, usersTable.id), eq(userDevicesTable.status, "approved")))),
    })
    .from(usersTable)
    .leftJoin(botNumbersTable, eq(botNumbersTable.id, usersTable.botNumberId))
    .where(isSuperAdmin(req.user) ? undefined : ne(usersTable.role, "super_admin"))
    .orderBy(asc(usersTable.fullName));
  res.json(ListUsersResponse.parse(rows.map(({ user, number, verified }) =>
    serializeUser(user, Boolean(verified), number ? personOf(number) : null))));
});

/** The numbers an account of a field role can be linked to, with the account each already belongs to. */
router.get("/users/bot-numbers", requirePermission("users.manage"), async (_req, res): Promise<void> => {
  const rows = await db.select({ number: botNumbersTable, linkedUserId: usersTable.id }).from(botNumbersTable)
    .leftJoin(usersTable, eq(usersTable.botNumberId, botNumbersTable.id))
    .where(inArray(botNumbersTable.kind, ["project_lead", "field_chief", "storekeeper"]))
    .orderBy(asc(botNumbersTable.firstName), asc(botNumbersTable.id));
  res.json(ListUserBotNumbersResponse.parse(rows.map(({ number: n, linkedUserId }) => ({
    id: n.id, name: personOf(n), position: n.position, phone: n.phone, kind: n.kind, isActive: n.isActive, linkedUserId,
  }))));
});

router.post("/users", requirePermission("users.manage"), async (req, res): Promise<void> => {
  const parsed = CreateUserBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "İstifadəçi adı (min 3), şifrə (min 6), ad, soyad və rol tələb olunur" });
    return;
  }
  const { role } = parsed.data;
  if (role === "super_admin" && !isSuperAdmin(req.user)) {
    res.status(403).json({ error: "Super Admin hesabını yalnız Super Admin yarada bilər" });
    return;
  }
  if (role === "super_admin" && parsed.data.deviceApproval === true) {
    res.status(400).json({ error: SUPER_ADMIN_DEVICE, field: "deviceApproval" });
    return;
  }
  const deviceApproval = parsed.data.deviceApproval === true;
  const username = parsed.data.username.trim().toLowerCase();
  if (!/^[a-z0-9._-]+$/.test(username)) {
    res.status(400).json({ error: "İstifadəçi adı yalnız latın hərfləri, rəqəm, nöqtə, tire və alt xətt ola bilər" });
    return;
  }
  let profile: ReturnType<typeof resolveProfileChanges>["set"];
  try {
    profile = resolveProfileChanges(null, parsed.data).set;
  } catch (err) {
    if (sendError(res, err)) return;
    throw err;
  }
  const [exists] = await db.select().from(usersTable).where(eq(usersTable.username, username));
  if (exists) {
    res.status(409).json({ error: "Bu istifadəçi adı artıq mövcuddur" });
    return;
  }
  let botNumberId: number | null;
  try {
    botNumberId = await resolveBotLink(role, parsed.data.botNumberId, null);
  } catch (err) {
    if (sendError(res, err)) return;
    throw err;
  }
  const passwordHash = await bcrypt.hash(parsed.data.password, 10);
  let user: User | undefined;
  try {
    [user] = await db
      .insert(usersTable)
      .values({ username, passwordHash, role, deviceApproval, botNumberId, ...profile, fullName: profile.fullName! })
      .returning();
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    res.status(409).json({ error: "Bu bot nömrəsi artıq başqa hesaba bağlıdır", field: "botNumberId" });
    return;
  }
  await logFromRequest(req, {
    action: "user.create",
    entityType: "user",
    entityId: user!.id,
    summary: `İstifadəçi yaradıldı: ${user!.fullName} (${ROLE_LABELS[role]})${deviceApproval ? " — cihaz təsdiqi açıqdır" : ""}`,
    details: { username, role, deviceApproval },
  });
  // A new account has no device yet: the first sign-in binds one.
  res.status(201).json(CreateUserResponse.parse(serializeUser(user!, false, botNumberId === null ? null : (await botNumberNames([botNumberId])).get(botNumberId) ?? null)));
});

router.patch("/users/:id", requirePermission("users.manage"), async (req, res): Promise<void> => {
  const params = UpdateUserParams.safeParse(req.params);
  const parsed = UpdateUserBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  // Keep resets restricted even if another role later gains general user management.
  if (parsed.data.password !== undefined && req.user!.role !== "admin" && !isSuperAdmin(req.user)) {
    res.status(403).json({ error: "Şifrəni yalnız administrator dəyişə bilər" });
    return;
  }
  const target = await visibleUser(req, params.data.id);
  if (!target) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  if (parsed.data.role === "super_admin" && !isSuperAdmin(req.user)) {
    res.status(403).json({ error: "Super Admin rolunu yalnız Super Admin təyin edə bilər" });
    return;
  }
  const roleChanges = parsed.data.role !== undefined && parsed.data.role !== target.role;
  if (target.id === req.user!.id && parsed.data.isActive === false) {
    res.status(400).json({ error: "Öz hesabınızı deaktiv edə bilməzsiniz" });
    return;
  }
  if (target.id === req.user!.id && parsed.data.role !== undefined && parsed.data.role !== target.role) {
    res.status(400).json({ error: "Öz rolunuzu dəyişə bilməzsiniz" });
    return;
  }
  // The system must keep an Admin who can run it: the last active Admin is neither switched off nor given another role.
  const leavesAdmin =
    target.role === "admin" &&
    target.isActive &&
    (parsed.data.isActive === false || (parsed.data.role !== undefined && parsed.data.role !== "admin"));
  if (leavesAdmin) {
    const others = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(and(eq(usersTable.role, "admin"), eq(usersTable.isActive, true), ne(usersTable.id, target.id)))
      .limit(1);
    if (others.length === 0) {
      res.status(400).json({ error: "Sonuncu aktiv Admin hesabı deaktiv edilə və ya başqa rola keçirilə bilməz" });
      return;
    }
  }
  const set: Partial<typeof usersTable.$inferInsert> = {};
  const changed: string[] = [];
  try {
    const profile = resolveProfileChanges(target, parsed.data);
    Object.assign(set, profile.set);
    changed.push(...profile.changed);
  } catch (err) {
    if (sendError(res, err)) return;
    throw err;
  }
  if (parsed.data.role !== undefined) {
    set.role = parsed.data.role;
    changed.push(`rol → ${ROLE_LABELS[parsed.data.role]}`);
  }
  // The bot number follows the role: a field role needs one of its own kind, any other role has none (a change of role never keeps the old link).
  if (roleChanges || parsed.data.botNumberId !== undefined) {
    try {
      const next = await resolveBotLink(parsed.data.role ?? target.role, parsed.data.botNumberId !== undefined ? parsed.data.botNumberId : roleChanges ? null : target.botNumberId, target.id);
      if (next !== target.botNumberId) {
        set.botNumberId = next;
        changed.push("bot nömrəsi dəyişdirildi");
      }
    } catch (err) {
      if (sendError(res, err)) return;
      throw err;
    }
  }
  if (parsed.data.isActive !== undefined) {
    set.isActive = parsed.data.isActive;
    changed.push(parsed.data.isActive ? "aktivləşdirildi" : "deaktiv edildi");
  }
  // «Cihaz təsdiqi». A Super Admin account is never bound, so taking that role also takes the switch off.
  const nextRole = parsed.data.role ?? target.role;
  if (nextRole === "super_admin" && parsed.data.deviceApproval === true) {
    res.status(400).json({ error: SUPER_ADMIN_DEVICE, field: "deviceApproval" });
    return;
  }
  const nextDeviceApproval = nextRole === "super_admin" ? false : (parsed.data.deviceApproval ?? target.deviceApproval);
  const deviceChange = {
    switchedOn: nextDeviceApproval && !target.deviceApproval,
    switchedOff: !nextDeviceApproval && target.deviceApproval,
    deactivated: parsed.data.isActive === false && target.isActive,
  };
  if (deviceChange.switchedOn || deviceChange.switchedOff) {
    set.deviceApproval = nextDeviceApproval;
    // Shown only when the switch really did something for the account (a Super Admin was never bound).
    if (deviceChange.switchedOn) changed.push("cihaz təsdiqi açıldı");
    else if (gateApplies(target)) changed.push("cihaz təsdiqi bağlandı");
  }
  if (parsed.data.password !== undefined) {
    set.passwordHash = await bcrypt.hash(parsed.data.password, 10);
    changed.push("şifrə sıfırlandı");
  }
  let user = target;
  if (Object.keys(set).length > 0) {
    try {
      user = await db.transaction(async (tx) => {
        const [updated] = await tx.update(usersTable).set(set).where(eq(usersTable.id, target.id)).returning();
        await applyAccountDeviceChange(tx, target.id, deviceChange);
        return updated!;
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      res.status(409).json({ error: "Bu bot nömrəsi artıq başqa hesaba bağlıdır", field: "botNumberId" });
      return;
    }
  }
  await logFromRequest(req, {
    action: "user.update",
    entityType: "user",
    entityId: user.id,
    summary: `İstifadəçi dəyişdirildi: ${user.fullName} — ${changed.join(", ") || "dəyişiklik yoxdur"}`,
    details: { changed },
  });
  res.json(UpdateUserResponse.parse(serializeUser(user, await isDeviceVerified(user), user.botNumberId === null ? null : (await botNumberNames([user.botNumberId])).get(user.botNumberId) ?? null)));
});

// ---------------------------------------------------------------- profile card

/**
 * A colleague's card and photo need `profiles.view`. One's own — the profile
 * block of every department's side menu — open for any signed-in role, so a
 * role that is given nothing else (Anbar müdiri) still sees itself.
 */
const ownOrProfilesView: RequestHandler = (req, res, next) => {
  if (!req.user) {
    res.status(401).json({ error: "Giriş tələb olunur" });
    return;
  }
  if (req.params["id"] !== String(req.user.id) && !can(req.user, "profiles.view")) {
    res.status(403).json({ error: "Bu əməliyyat üçün icazəniz yoxdur" });
    return;
  }
  next();
};

router.get("/users/:id/profile", ownOrProfilesView, async (req, res): Promise<void> => {
  const params = GetUserProfileParams.safeParse(req.params);
  const target = params.success ? await visibleUser(req, params.data.id) : null;
  if (!target) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  res.json(GetUserProfileResponse.parse(serializeProfile(target, await isDeviceVerified(target))));
});

/**
 * The photo is never cached without a round trip: `no-cache` makes the browser
 * revalidate with the ETag, so the bytes travel once but every use still
 * passes the session check above.
 */
router.get("/users/:id/photo", ownOrProfilesView, async (req, res): Promise<void> => {
  const params = GetUserPhotoParams.safeParse(req.params);
  const target = params.success ? await visibleUser(req, params.data.id) : null;
  const version = target ? photoVersion(target) : null;
  if (!target || !version) {
    res.status(404).json({ error: "Şəkil yoxdur" });
    return;
  }
  res.setHeader("Cache-Control", "private, no-cache");
  res.setHeader("ETag", `"${target.id}-${version}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.fresh) {
    res.status(304).end();
    return;
  }
  const photo = await loadUserPhoto(target.id);
  if (!photo) {
    res.status(404).json({ error: "Şəkil yoxdur" });
    return;
  }
  res.setHeader("Content-Type", photo.mimeType);
  res.setHeader("Content-Length", String(photo.data.length));
  res.end(photo.data);
});

// ---------------------------------------------------------------- photo management (Admin / Super Admin)

router.put("/users/:id/photo", requirePermission("users.manage"), async (req, res): Promise<void> => {
  const params = SetUserPhotoParams.safeParse(req.params);
  const parsed = SetUserPhotoBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  const target = await visibleUser(req, params.data.id);
  if (!target) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  let user: User;
  try {
    user = await saveUserPhoto(target.id, decodePhotoDataUrl(parsed.data.dataUrl));
  } catch (err) {
    if (sendError(res, err)) return;
    throw err;
  }
  await logFromRequest(req, {
    action: "user.update",
    entityType: "user",
    entityId: user.id,
    summary: `İstifadəçi dəyişdirildi: ${user.fullName} — profil şəkli yeniləndi`,
    details: { changed: ["profil şəkli"] },
  });
  res.json(SetUserPhotoResponse.parse(serializeUser(user, await isDeviceVerified(user))));
});

router.delete("/users/:id/photo", requirePermission("users.manage"), async (req, res): Promise<void> => {
  const params = DeleteUserPhotoParams.safeParse(req.params);
  const target = params.success ? await visibleUser(req, params.data.id) : null;
  if (!target) {
    res.status(404).json({ error: NOT_FOUND });
    return;
  }
  const user = await removeUserPhoto(target.id);
  await logFromRequest(req, {
    action: "user.update",
    entityType: "user",
    entityId: user.id,
    summary: `İstifadəçi dəyişdirildi: ${user.fullName} — profil şəkli silindi`,
    details: { changed: ["profil şəkli silindi"] },
  });
  res.json(DeleteUserPhotoResponse.parse(serializeUser(user, await isDeviceVerified(user))));
});

export default router;
