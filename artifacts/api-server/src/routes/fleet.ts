import { Router, type IRouter } from "express";
import { and, count, desc, eq, ilike, or } from "drizzle-orm";
import { db, vehiclesTable, driversTable, recordsTable, type User } from "@workspace/db";
import {
  ListDriversQueryParams,
  ListDriversResponse,
  CreateDriverBody,
  CreateDriverResponse,
  GetDriverParams,
  GetDriverResponse,
  UpdateDriverParams,
  UpdateDriverBody,
  UpdateDriverResponse,
  ListVehiclesQueryParams,
  ListVehiclesResponse,
  CreateVehicleBody,
  CreateVehicleResponse,
  LookupVehicleQueryParams,
  LookupVehicleResponse,
  ListVehicleMakesResponse,
  GetVehicleParams,
  GetVehicleResponse,
  UpdateVehicleParams,
  UpdateVehicleBody,
  UpdateVehicleResponse,
  DeleteDriverParams,
  DeleteVehicleParams,
} from "@workspace/api-zod";
import { requirePermission } from "../lib/auth";
import { FLEET_LOOKUP } from "../lib/permissions";
import { logFromRequest } from "../lib/activity";
import { cleanName, normalizePlate, resolveCompany } from "../lib/catalogs";
import { FIELD_MAX, phoneProblem, tooLong } from "../lib/field-limits";
import {
  driverStats,
  findVehicleByPlate,
  lastDriverForVehicle,
  listVehicleMakes,
  listVehicles,
  listDrivers,
  serializeDriver,
  serializeVehicles,
} from "../lib/fleet";
import { onSiteCondition, recordScope, serializeRecords, effectiveAt } from "../lib/records";

const router: IRouter = Router();

async function recentRecordsWhere(cond: ReturnType<typeof eq>, user: User) {
  const rows = await db
    .select()
    .from(recordsTable)
    .where(and(cond, recordScope(user)))
    .orderBy(desc(effectiveAt), desc(recordsTable.id))
    .limit(20);
  return serializeRecords(rows);
}

// ------------------------------------------------------------ drivers

export function driversQuery(input: unknown) {
  const q = ListDriversQueryParams.safeParse(input);
  if (!q.success) return;
  const where = and(
    eq(driversTable.isActive, true),
    q.data.q
      ? or(ilike(driversTable.fullName, `%${q.data.q}%`), ilike(driversTable.phone, `%${q.data.q}%`))
      : undefined,
  );
  return listDrivers(where);
}

router.get("/drivers", requirePermission(...FLEET_LOOKUP), async (req, res): Promise<void> => {
  const query = driversQuery(req.query);
  if (!query) {
    res.status(400).json({ error: "Yanlış sorğu parametrləri" });
    return;
  }
  res.json(ListDriversResponse.parse(res.locals.summary?.() ?? await query.run()));
});

router.post("/drivers", requirePermission("catalogs.add", "vehicles.manage"), async (req, res): Promise<void> => {
  const parsed = CreateDriverBody.safeParse(req.body);
  const name = parsed.success ? cleanName(parsed.data.fullName) : null;
  if (!parsed.success || !name) {
    res.status(400).json({ error: "Sürücünün adı tələb olunur" });
    return;
  }
  const phone = cleanName(parsed.data.phone);
  const driverProblem = tooLong("Sürücünün adı", name, FIELD_MAX.name) ?? phoneProblem("Telefon nömrəsi", phone);
  if (driverProblem) {
    res.status(400).json({ error: driverProblem });
    return;
  }
  const [row] = await db
    .insert(driversTable)
    .values({ fullName: name, phone, createdById: req.user!.id })
    .returning();
  await logFromRequest(req, {
    action: "driver.create",
    entityType: "driver",
    entityId: row!.id,
    summary: `Yeni sürücü kartı: ${name}`,
  });
  res.status(201).json(CreateDriverResponse.parse(serializeDriver(row!)));
});

router.get("/drivers/:id", requirePermission("vehicles.view"), async (req, res): Promise<void> => {
  const params = GetDriverParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const [d] = await db.select().from(driversTable).where(eq(driversTable.id, params.data.id));
  if (!d) {
    res.status(404).json({ error: "Sürücü tapılmadı" });
    return;
  }
  const [stats, recentRecords] = await Promise.all([
    driverStats([d.id]),
    recentRecordsWhere(eq(recordsTable.driverId, d.id), req.user!),
  ]);
  res.json(GetDriverResponse.parse({ ...serializeDriver(d, stats.get(d.id)), recentRecords }));
});

router.patch("/drivers/:id", requirePermission("vehicles.manage"), async (req, res): Promise<void> => {
  const params = UpdateDriverParams.safeParse(req.params);
  const parsed = UpdateDriverBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  const set: Partial<typeof driversTable.$inferInsert> = {};
  if (parsed.data.fullName !== undefined) {
    const n = cleanName(parsed.data.fullName);
    if (!n) {
      res.status(400).json({ error: "Ad boş ola bilməz" });
      return;
    }
    const nameProblem = tooLong("Sürücünün adı", n, FIELD_MAX.name);
    if (nameProblem) {
      res.status(400).json({ error: nameProblem });
      return;
    }
    set.fullName = n;
  }
  if (parsed.data.phone !== undefined) {
    set.phone = cleanName(parsed.data.phone);
    const phoneIssue = phoneProblem("Telefon nömrəsi", set.phone);
    if (phoneIssue) {
      res.status(400).json({ error: phoneIssue });
      return;
    }
  }
  if (Object.keys(set).length === 0) {
    res.status(400).json({ error: "Dəyişdiriləcək sahə göstərilməyib" });
    return;
  }
  const [row] = await db
    .update(driversTable)
    .set(set)
    .where(eq(driversTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Sürücü tapılmadı" });
    return;
  }
  if (set.fullName || set.phone !== undefined) {
    await db
      .update(recordsTable)
      .set({
        ...(set.fullName ? { driverName: set.fullName } : {}),
        ...(set.phone !== undefined ? { driverPhone: set.phone } : {}),
      })
      .where(eq(recordsTable.driverId, row.id));
  }
  await logFromRequest(req, {
    action: "driver.update",
    entityType: "driver",
    entityId: row.id,
    summary: `Sürücü kartı dəyişdirildi: ${row.fullName}`,
    details: set,
  });
  const stats = await driverStats([row.id]);
  res.json(UpdateDriverResponse.parse(serializeDriver(row, stats.get(row.id))));
});

/**
 * Cards referenced by records are never physically deleted — the history must
 * keep pointing at them (same rule as catalogs). Operators may delete only
 * cards without records, e.g. a plate typed with a mistake (feedback round 5,
 * 02.11.2026); Admin can still edit the card instead.
 */
router.delete("/drivers/:id", requirePermission("catalogs.delete", "vehicles.manage"), async (req, res): Promise<void> => {
  const params = DeleteDriverParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  const [row] = await db.select().from(driversTable).where(eq(driversTable.id, params.data.id)).limit(1);
  if (!row) {
    res.status(404).json({ error: "Sürücü tapılmadı" });
    return;
  }
  const [{ used }] = await db
    .select({ used: count() })
    .from(recordsTable)
    .where(eq(recordsTable.driverId, row.id));
  if (used! > 0) {
    res.status(409).json({ error: `«${row.fullName}» ${used} qeyddə istifadə olunur — silmək olmaz.` });
    return;
  }
  await db.update(vehiclesTable).set({ lastDriverId: null }).where(eq(vehiclesTable.lastDriverId, row.id));
  await db.delete(driversTable).where(eq(driversTable.id, row.id));
  await logFromRequest(req, {
    action: "driver.delete",
    entityType: "driver",
    entityId: row.id,
    summary: `Sürücü kartı silindi: ${row.fullName}`,
  });
  res.sendStatus(204);
});

// ------------------------------------------------------------ vehicles

export function vehiclesQuery(input: unknown) {
  const q = ListVehiclesQueryParams.safeParse(input);
  if (!q.success) return;
  const term = q.data.q ? normalizePlate(q.data.q) : "";
  const where = and(
    eq(vehiclesTable.isActive, true),
    q.data.q
      ? or(
          ilike(vehiclesTable.plateNumber, `%${term}%`),
          ilike(vehiclesTable.make, `%${q.data.q}%`),
        )
      : undefined,
  );
  return listVehicles(where);
}

router.get("/vehicles", requirePermission("vehicles.view"), async (req, res): Promise<void> => {
  const query = vehiclesQuery(req.query);
  if (!query) {
    res.status(400).json({ error: "Yanlış sorğu parametrləri" });
    return;
  }
  res.json(ListVehiclesResponse.parse(res.locals.summary?.() ?? await query.run()));
});

router.post("/vehicles", requirePermission("catalogs.add", "vehicles.manage"), async (req, res): Promise<void> => {
  const parsed = CreateVehicleBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "NV nömrəsi tələb olunur" });
    return;
  }
  const plate = normalizePlate(parsed.data.plateNumber);
  if (plate.length < 2) {
    res.status(400).json({ error: "NV nömrəsi düzgün deyil" });
    return;
  }
  const vehicleProblem = tooLong("NV markası", cleanName(parsed.data.make), FIELD_MAX.make) ?? tooLong("Qeyd", cleanName(parsed.data.note), FIELD_MAX.note) ?? tooLong("Şirkət adı", cleanName((parsed.data as { ownerCompanyName?: string | null }).ownerCompanyName), FIELD_MAX.name);
  if (vehicleProblem) {
    res.status(400).json({ error: vehicleProblem });
    return;
  }
  if (await findVehicleByPlate(plate)) {
    res.status(409).json({ error: "Bu nömrəli NV artıq mövcuddur" });
    return;
  }
  const body = parsed.data as typeof parsed.data & { ownerCompanyName?: string };
  const owner = await resolveCompany(body.ownerCompanyId, body.ownerCompanyName, req.user!.id);
  const [row] = await db
    .insert(vehiclesTable)
    .values({
      plateNumber: plate,
      make: cleanName(parsed.data.make),
      ownerCompanyId: owner?.id ?? null,
      note: cleanName(parsed.data.note),
      createdById: req.user!.id,
    })
    .returning();
  await logFromRequest(req, {
    action: "vehicle.create",
    entityType: "vehicle",
    entityId: row!.id,
    summary: `Yeni NV kartı: ${plate}`,
  });
  const [s] = await serializeVehicles([row!]);
  res.status(201).json(CreateVehicleResponse.parse(s));
});

router.get("/vehicles/lookup", requirePermission(...FLEET_LOOKUP), async (req, res): Promise<void> => {
  const q = LookupVehicleQueryParams.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: "plate tələb olunur" });
    return;
  }
  const plate = normalizePlate(q.data.plate);
  const v = await findVehicleByPlate(plate);
  let vehicle = null;
  let lastDriver = null;
  let openRecord = null;
  if (v) {
    [vehicle] = await serializeVehicles([v]);
    const d = (await lastDriverForVehicle(v.id)) ?? null;
    if (d) {
      const stats = await driverStats([d.id]);
      lastDriver = serializeDriver(d, stats.get(d.id));
    }
    const [open] = await db
      .select()
      .from(recordsTable)
      .where(and(eq(recordsTable.vehicleId, v.id), onSiteCondition, recordScope(req.user!)))
      .orderBy(desc(recordsTable.id))
      .limit(1);
    if (open) [openRecord] = await serializeRecords([open]);
  }
  res.json(LookupVehicleResponse.parse({ plateNumber: plate, vehicle, lastDriver, openRecord: openRecord ?? null }));
});

// Names only — every role that fills in a record form may read them (static path, before :id).
router.get("/vehicles/makes", requirePermission("catalogs.lookup"), async (_req, res): Promise<void> => {
  res.json(ListVehicleMakesResponse.parse(await listVehicleMakes()));
});

router.get("/vehicles/:id", requirePermission("vehicles.view"), async (req, res): Promise<void> => {
  const params = GetVehicleParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const [v] = await db.select().from(vehiclesTable).where(eq(vehiclesTable.id, params.data.id));
  if (!v) {
    res.status(404).json({ error: "NV tapılmadı" });
    return;
  }
  const [[s], recentRecords] = await Promise.all([
    serializeVehicles([v]),
    recentRecordsWhere(eq(recordsTable.vehicleId, v.id), req.user!),
  ]);
  res.json(GetVehicleResponse.parse({ ...s, recentRecords }));
});

router.patch("/vehicles/:id", requirePermission("vehicles.manage"), async (req, res): Promise<void> => {
  const params = UpdateVehicleParams.safeParse(req.params);
  const parsed = UpdateVehicleBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  const vehicleIssue = tooLong("NV markası", cleanName(parsed.data.make), FIELD_MAX.make) ?? tooLong("Qeyd", cleanName(parsed.data.note), FIELD_MAX.note) ?? tooLong("Şirkət adı", cleanName(parsed.data.ownerCompanyName), FIELD_MAX.name);
  if (vehicleIssue) {
    res.status(400).json({ error: vehicleIssue });
    return;
  }
  const set: Partial<typeof vehiclesTable.$inferInsert> = {};
  if (parsed.data.make !== undefined) set.make = cleanName(parsed.data.make);
  if (parsed.data.note !== undefined) set.note = cleanName(parsed.data.note);
  if (parsed.data.lastDriverId !== undefined) set.lastDriverId = parsed.data.lastDriverId;
  if (parsed.data.ownerCompanyId !== undefined || parsed.data.ownerCompanyName !== undefined) {
    if (parsed.data.ownerCompanyId === null && !parsed.data.ownerCompanyName) {
      set.ownerCompanyId = null;
    } else {
      const owner = await resolveCompany(parsed.data.ownerCompanyId, parsed.data.ownerCompanyName, req.user!.id);
      set.ownerCompanyId = owner?.id ?? null;
    }
  }
  if (Object.keys(set).length === 0) {
    res.status(400).json({ error: "Dəyişdiriləcək sahə göstərilməyib" });
    return;
  }
  const [row] = await db
    .update(vehiclesTable)
    .set(set)
    .where(eq(vehiclesTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "NV tapılmadı" });
    return;
  }
  if (set.make !== undefined) {
    await db.update(recordsTable).set({ vehicleMake: set.make }).where(eq(recordsTable.vehicleId, row.id));
  }
  await logFromRequest(req, {
    action: "vehicle.update",
    entityType: "vehicle",
    entityId: row.id,
    summary: `NV kartı dəyişdirildi: ${row.plateNumber}`,
    details: set,
  });
  const [s] = await serializeVehicles([row]);
  res.json(UpdateVehicleResponse.parse(s));
});

router.delete("/vehicles/:id", requirePermission("catalogs.delete", "vehicles.manage"), async (req, res): Promise<void> => {
  const params = DeleteVehicleParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  const [row] = await db.select().from(vehiclesTable).where(eq(vehiclesTable.id, params.data.id)).limit(1);
  if (!row) {
    res.status(404).json({ error: "Maşın tapılmadı" });
    return;
  }
  const [{ used }] = await db
    .select({ used: count() })
    .from(recordsTable)
    .where(eq(recordsTable.vehicleId, row.id));
  if (used! > 0) {
    res.status(409).json({ error: `«${row.plateNumber}» ${used} qeyddə istifadə olunur — silmək olmaz.` });
    return;
  }
  await db.delete(vehiclesTable).where(eq(vehiclesTable.id, row.id));
  await logFromRequest(req, {
    action: "vehicle.delete",
    entityType: "vehicle",
    entityId: row.id,
    summary: `Maşın kartı silindi: ${row.plateNumber}`,
  });
  res.sendStatus(204);
});

export default router;
