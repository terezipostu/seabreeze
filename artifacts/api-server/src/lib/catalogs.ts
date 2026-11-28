import { eq, sql } from "drizzle-orm";
import {
  db,
  companiesTable,
  projectsTable,
  productsTable,
  driversTable,
  vehiclesTable,
  type Unit,
} from "@workspace/db";
import { cleanName, normalizePlate } from "./text";

export { cleanName, normalizePlate } from "./text";

type Resolved = { id: number; name: string } | null;

/** In-memory caches used by bulk import so 88k rows do not hit the catalog tables per row. */
export class CatalogCache {
  companies = new Map<string, { id: number; name: string }>();
  projects = new Map<string, { id: number; name: string }>();
  products = new Map<string, { id: number; name: string }>();
  drivers = new Map<string, { id: number; name: string }>();
  vehicles = new Map<string, { id: number; make: string | null }>();

  async load(): Promise<void> {
    for (const c of await db.select().from(companiesTable))
      this.companies.set(c.name.toLowerCase(), { id: c.id, name: c.name });
    for (const p of await db.select().from(projectsTable))
      this.projects.set(p.name.toLowerCase(), { id: p.id, name: p.name });
    for (const p of await db.select().from(productsTable))
      this.products.set(p.name.toLowerCase(), { id: p.id, name: p.name });
    for (const d of await db.select().from(driversTable))
      this.drivers.set(d.fullName.toLowerCase(), { id: d.id, name: d.fullName });
    for (const v of await db.select().from(vehiclesTable))
      this.vehicles.set(v.plateNumber, { id: v.id, make: v.make });
  }
}

export async function resolveCompany(
  id: number | null | undefined,
  name: string | null | undefined,
  createdById: number | null,
  cache?: CatalogCache,
): Promise<Resolved> {
  if (id) {
    const [row] = await db
      .select()
      .from(companiesTable)
      .where(eq(companiesTable.id, id));
    if (row) return { id: row.id, name: row.name };
  }
  const n = cleanName(name);
  if (!n) return null;
  const key = n.toLowerCase();
  const cached = cache?.companies.get(key);
  if (cached) return cached;
  const [existing] = await db
    .select()
    .from(companiesTable)
    .where(sql`lower(${companiesTable.name}) = ${key}`);
  if (existing) {
    const r = { id: existing.id, name: existing.name };
    cache?.companies.set(key, r);
    return r;
  }
  // Two requests creating the same new name at once: the loser takes the winner's row instead of failing.
  const [inserted] = await db
    .insert(companiesTable)
    .values({ name: n, createdById })
    .onConflictDoNothing()
    .returning();
  const created =
    inserted ?? (await db.select().from(companiesTable).where(sql`lower(${companiesTable.name}) = ${key}`))[0];
  const r = { id: created!.id, name: created!.name };
  cache?.companies.set(key, r);
  return r;
}

export async function resolveProject(
  id: number | null | undefined,
  name: string | null | undefined,
  createdById: number | null,
  cache?: CatalogCache,
): Promise<Resolved> {
  if (id) {
    const [row] = await db
      .select()
      .from(projectsTable)
      .where(eq(projectsTable.id, id));
    if (row) return { id: row.id, name: row.name };
  }
  const n = cleanName(name);
  if (!n) return null;
  const key = n.toLowerCase();
  const cached = cache?.projects.get(key);
  if (cached) return cached;
  const [existing] = await db
    .select()
    .from(projectsTable)
    .where(sql`lower(${projectsTable.name}) = ${key}`);
  if (existing) {
    const r = { id: existing.id, name: existing.name };
    cache?.projects.set(key, r);
    return r;
  }
  const [inserted] = await db
    .insert(projectsTable)
    .values({ name: n, createdById })
    .onConflictDoNothing()
    .returning();
  const created =
    inserted ?? (await db.select().from(projectsTable).where(sql`lower(${projectsTable.name}) = ${key}`))[0];
  const r = { id: created!.id, name: created!.name };
  cache?.projects.set(key, r);
  return r;
}

export async function resolveProduct(
  id: number | null | undefined,
  name: string | null | undefined,
  defaultUnit: Unit | null,
  createdById: number | null,
  cache?: CatalogCache,
): Promise<Resolved> {
  if (id) {
    const [row] = await db
      .select()
      .from(productsTable)
      .where(eq(productsTable.id, id));
    if (row) return { id: row.id, name: row.name };
  }
  const n = cleanName(name);
  if (!n) return null;
  const key = n.toLowerCase();
  const cached = cache?.products.get(key);
  if (cached) return cached;
  const [existing] = await db
    .select()
    .from(productsTable)
    .where(sql`lower(${productsTable.name}) = ${key}`);
  if (existing) {
    const r = { id: existing.id, name: existing.name };
    cache?.products.set(key, r);
    return r;
  }
  const [inserted] = await db
    .insert(productsTable)
    .values({ name: n, defaultUnit, createdById })
    .onConflictDoNothing()
    .returning();
  const created =
    inserted ?? (await db.select().from(productsTable).where(sql`lower(${productsTable.name}) = ${key}`))[0];
  const r = { id: created!.id, name: created!.name };
  cache?.products.set(key, r);
  return r;
}

export async function resolveDriver(
  id: number | null | undefined,
  name: string | null | undefined,
  phone: string | null | undefined,
  createdById: number | null,
  cache?: CatalogCache,
): Promise<{ id: number; name: string; phone: string | null } | null> {
  if (id) {
    const [row] = await db
      .select()
      .from(driversTable)
      .where(eq(driversTable.id, id));
    if (row) {
      const p = cleanName(phone);
      if (p && p !== row.phone) {
        await db
          .update(driversTable)
          .set({ phone: p })
          .where(eq(driversTable.id, row.id));
      }
      return { id: row.id, name: row.fullName, phone: p ?? row.phone };
    }
  }
  const n = cleanName(name);
  if (!n) return null;
  const key = n.toLowerCase();
  const p = cleanName(phone);
  const cached = cache?.drivers.get(key);
  if (cached) return { ...cached, phone: p };
  const [existing] = await db
    .select()
    .from(driversTable)
    .where(sql`lower(${driversTable.fullName}) = ${key}`);
  if (existing) {
    if (p && p !== existing.phone) {
      await db
        .update(driversTable)
        .set({ phone: p })
        .where(eq(driversTable.id, existing.id));
    }
    const r = { id: existing.id, name: existing.fullName };
    cache?.drivers.set(key, r);
    return { ...r, phone: p ?? existing.phone };
  }
  const [created] = await db
    .insert(driversTable)
    .values({ fullName: n, phone: p, createdById })
    .returning();
  const r = { id: created!.id, name: created!.fullName };
  cache?.drivers.set(key, r);
  return { ...r, phone: created!.phone };
}

export async function resolveVehicle(
  plateRaw: string,
  make: string | null | undefined,
  createdById: number | null,
  cache?: CatalogCache,
): Promise<{ id: number; plateNumber: string; make: string | null }> {
  const plate = normalizePlate(plateRaw);
  const m = cleanName(make);
  const cached = cache?.vehicles.get(plate);
  if (cached) return { id: cached.id, plateNumber: plate, make: cached.make ?? m };
  const [existing] = await db
    .select()
    .from(vehiclesTable)
    .where(eq(vehiclesTable.plateNumber, plate));
  if (existing) {
    if (m && !existing.make) {
      await db
        .update(vehiclesTable)
        .set({ make: m })
        .where(eq(vehiclesTable.id, existing.id));
      existing.make = m;
    }
    cache?.vehicles.set(plate, { id: existing.id, make: existing.make });
    return { id: existing.id, plateNumber: plate, make: existing.make };
  }
  const [inserted] = await db
    .insert(vehiclesTable)
    .values({ plateNumber: plate, make: m, createdById })
    .onConflictDoNothing()
    .returning();
  const created = inserted ?? (await db.select().from(vehiclesTable).where(eq(vehiclesTable.plateNumber, plate)))[0];
  cache?.vehicles.set(plate, { id: created!.id, make: created!.make });
  return { id: created!.id, plateNumber: plate, make: created!.make };
}
