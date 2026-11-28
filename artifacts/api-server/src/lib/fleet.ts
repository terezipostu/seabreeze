import { desc, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  vehiclesTable,
  driversTable,
  companiesTable,
  recordsTable,
  type Vehicle,
  type Driver,
} from "@workspace/db";

type Stats = { tripCount: number; lastTripAt: Date | null };

export async function vehicleStats(ids: number[]): Promise<Map<number, Stats>> {
  const map = new Map<number, Stats>();
  if (!ids.length) return map;
  const rows = await db
    .select({
      vehicleId: recordsTable.vehicleId,
      tripCount: sql<number>`count(*)::int`,
      lastTripAt: sql<Date | null>`max(coalesce(${recordsTable.entryAt}, ${recordsTable.exitAt}, ${recordsTable.operationDate}, ${recordsTable.createdAt}))`,
    })
    .from(recordsTable)
    .where(inArray(recordsTable.vehicleId, ids))
    .groupBy(recordsTable.vehicleId);
  for (const r of rows) {
    if (r.vehicleId !== null)
      map.set(r.vehicleId, {
        tripCount: r.tripCount,
        lastTripAt: r.lastTripAt ? new Date(r.lastTripAt) : null,
      });
  }
  return map;
}

export async function driverStats(ids: number[]): Promise<Map<number, Stats>> {
  const map = new Map<number, Stats>();
  if (!ids.length) return map;
  const rows = await db
    .select({
      driverId: recordsTable.driverId,
      tripCount: sql<number>`count(*)::int`,
      lastTripAt: sql<Date | null>`max(coalesce(${recordsTable.entryAt}, ${recordsTable.exitAt}, ${recordsTable.operationDate}, ${recordsTable.createdAt}))`,
    })
    .from(recordsTable)
    .where(inArray(recordsTable.driverId, ids))
    .groupBy(recordsTable.driverId);
  for (const r of rows) {
    if (r.driverId !== null)
      map.set(r.driverId, {
        tripCount: r.tripCount,
        lastTripAt: r.lastTripAt ? new Date(r.lastTripAt) : null,
      });
  }
  return map;
}

export function serializeDriver(d: Driver, stats?: Stats) {
  return {
    id: d.id,
    fullName: d.fullName,
    phone: d.phone,
    tripCount: stats?.tripCount ?? 0,
    lastTripAt: stats?.lastTripAt ?? null,
    createdAt: d.createdAt,
  };
}

export async function serializeVehicles(rows: Vehicle[]) {
  const stats = await vehicleStats(rows.map((v) => v.id));
  const companyIds = [...new Set(rows.map((v) => v.ownerCompanyId).filter((v): v is number => v !== null))];
  const driverIds = [...new Set(rows.map((v) => v.lastDriverId).filter((v): v is number => v !== null))];
  const companies = companyIds.length
    ? await db.select().from(companiesTable).where(inArray(companiesTable.id, companyIds))
    : [];
  const drivers = driverIds.length
    ? await db.select().from(driversTable).where(inArray(driversTable.id, driverIds))
    : [];
  const cMap = new Map(companies.map((c) => [c.id, c]));
  const dMap = new Map(drivers.map((d) => [d.id, d]));
  return rows.map((v) => {
    const d = v.lastDriverId ? dMap.get(v.lastDriverId) : undefined;
    const s = stats.get(v.id);
    return {
      id: v.id,
      plateNumber: v.plateNumber,
      make: v.make,
      ownerCompanyId: v.ownerCompanyId,
      ownerCompanyName: v.ownerCompanyId ? (cMap.get(v.ownerCompanyId)?.name ?? null) : null,
      lastDriverId: d?.id ?? null,
      lastDriverName: d?.fullName ?? null,
      lastDriverPhone: d?.phone ?? null,
      note: v.note,
      tripCount: s?.tripCount ?? 0,
      lastTripAt: s?.lastTripAt ?? null,
      createdAt: v.createdAt,
    };
  });
}

export async function findVehicleByPlate(plate: string): Promise<Vehicle | null> {
  const [v] = await db.select().from(vehiclesTable).where(eq(vehiclesTable.plateNumber, plate));
  return v ?? null;
}

export async function lastDriverForVehicle(vehicleId: number): Promise<Driver | null> {
  const [rec] = await db
    .select({ driverId: recordsTable.driverId })
    .from(recordsTable)
    .where(sql`${recordsTable.vehicleId} = ${vehicleId} and ${recordsTable.driverId} is not null`)
    .orderBy(desc(recordsTable.id))
    .limit(1);
  if (!rec?.driverId) return null;
  const [d] = await db.select().from(driversTable).where(eq(driversTable.id, rec.driverId));
  return d ?? null;
}

/** Always offered first in the «NV markası» list, in this order. */
export const PINNED_VEHICLE_MAKES = ["MAN", "Mercedes-Benz", "KAMAZ"];
const MAKE_LIST_SIZE = 15;

/**
 * Names for the «NV markası» pick list: the pinned three, then the makes most
 * used on vehicle cards. Each name is offered exactly as it is written on the
 * cards — spellings are neither merged nor corrected.
 */
export async function listVehicleMakes(): Promise<string[]> {
  const rows = await db
    .select({ make: vehiclesTable.make, uses: sql<number>`count(*)::int` })
    .from(vehiclesTable)
    .where(sql`${vehiclesTable.isActive} and ${vehiclesTable.make} is not null and btrim(${vehiclesTable.make}) <> ''`)
    .groupBy(vehiclesTable.make)
    .orderBy(sql`count(*) desc`, vehiclesTable.make)
    .limit(MAKE_LIST_SIZE + PINNED_VEHICLE_MAKES.length);
  const out = [...PINNED_VEHICLE_MAKES];
  for (const r of rows) {
    if (out.length >= MAKE_LIST_SIZE) break;
    if (r.make !== null && !out.includes(r.make)) out.push(r.make);
  }
  return out;
}
