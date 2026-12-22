import { catalogName, canonicalLabel, ensureAliases } from "./catalog-aliases";
import type { RecordInput } from "./records";
import { combine, rawRows, selectedRows } from "./summary-query";

import { scaleProjectName } from "@workspace/scale";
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
    await ensureAliases();
    // Only fetch fields used during import. Limit concurrent scans to three.
    const [companies, projects, products] = await Promise.all([
      db.select({ id: companiesTable.id, name: companiesTable.name }).from(companiesTable),
      db.select({ id: projectsTable.id, name: projectsTable.name }).from(projectsTable),
      db.select({ id: productsTable.id, name: productsTable.name }).from(productsTable),
    ]);
    for (const c of companies) this.companies.set(c.name.toLowerCase(), c);
    for (const p of projects) this.projects.set(p.name.toLowerCase(), p);
    for (const p of products) this.products.set(p.name.toLowerCase(), p);
    const [drivers, vehicles] = await Promise.all([
      db.select({ id: driversTable.id, name: driversTable.fullName }).from(driversTable),
      db.select({ id: vehiclesTable.id, plate: vehiclesTable.plateNumber, make: vehiclesTable.make }).from(vehiclesTable),
    ]);
    for (const d of drivers) this.drivers.set(d.name.toLowerCase(), d);
    for (const v of vehicles) this.vehicles.set(v.plate, { id: v.id, make: v.make });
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
    if (row) {
      const official = canonicalLabel(row.name);
      if (row.name===official) return {id:row.id,name:row.name};
      name=official;
    }
  }
  const n = catalogName(name);
  if (!n) return null;
  const key = n.toLowerCase();
  const cached = cache?.companies.get(key);
  if (cached) return cached;
  // Both operands must use PostgreSQL's case rules. JS may lowercase Ç or
  // İ differently, causing an exact duplicate to be missed on a C database.
  const [existing] = await db
    .select()
    .from(companiesTable)
    .where(sql`lower(${companiesTable.name}) = lower(${n})`).limit(1);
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
    inserted ?? (await db.select().from(companiesTable).where(eq(companiesTable.name, n)))[0];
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
    if (row) {
      // An old template/offline client can send the ID of "Casino".
      // Resolve its canonical ID too, or the catalogue join will undo the fix.
      const official = scaleProjectName(canonicalLabel(row.name));
      if (official.toLowerCase() === row.name.toLowerCase()) return { id: row.id, name: official };
      name = official;
    }
  }
  const typed = catalogName(name);
  if (!typed) return null;
  const n = scaleProjectName(typed);
  const key = n.toLowerCase();
  const cached = cache?.projects.get(key);
  if (cached) return { id: cached.id, name: scaleProjectName(cached.name) };
  const [existing] = await db
    .select()
    .from(projectsTable)
    .where(sql`lower(${projectsTable.name}) = lower(${n})`).limit(1);
  if (existing) {
    const r = { id: existing.id, name: scaleProjectName(existing.name) };
    cache?.projects.set(key, r);
    return r;
  }
  const [inserted] = await db
    .insert(projectsTable)
    .values({ name: n, createdById })
    .onConflictDoNothing()
    .returning();
  const created =
    inserted ?? (await db.select().from(projectsTable).where(eq(projectsTable.name, n)))[0];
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
    .where(sql`lower(${productsTable.name}) = lower(${n})`).limit(1);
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
    inserted ?? (await db.select().from(productsTable).where(eq(productsTable.name, n)))[0];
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
    .where(sql`lower(${driversTable.fullName}) = lower(${n})`).limit(1);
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

/** Fetch only the requested catalog values in one round trip. IDs take
 * precedence over typed names. Misses still use the ordinary conflict-safe
 * resolvers. There is no cross-request cache of names, phones or plates. */
export function formCatalogQuery(input: RecordInput) {
  const vehicleFields = { id: vehiclesTable.id, plateNumber: vehiclesTable.plateNumber, make: vehiclesTable.make };
  const vehicle = selectedRows(vehicleFields, db.select(vehicleFields).from(vehiclesTable)
    .where(eq(vehiclesTable.plateNumber, normalizePlate(input.plateNumber))).limit(1));
  const driverFields = { id: driversTable.id, name: driversTable.fullName, phone: driversTable.phone };
  const driver = selectedRows(driverFields, db.select(driverFields).from(driversTable)
    .where(input.driverId ? eq(driversTable.id, input.driverId)
      : sql`lower(${driversTable.fullName}) = lower(${cleanName(input.driverName)})`).limit(1));
  function named(table: typeof companiesTable | typeof projectsTable, id?: number | null, name?: string | null) {
    const fields = { id: table.id, name: table.name };
    return selectedRows(fields, db.select(fields).from(table)
      .where(id ? eq(table.id, id) : sql`lower(${table.name}) = lower(${catalogName(name)})`).limit(1));
  }
  const sender = named(companiesTable, input.senderCompanyId, input.senderCompanyName);
  const receiver = named(companiesTable, input.receiverCompanyId, input.receiverCompanyName);
  const typed = catalogName(input.projectName);
  const project = named(projectsTable, input.projectId, typed && scaleProjectName(typed));

  // Keep one slot per line (including missing products), without generating
  // an unbounded number of SQL parameters or subqueries for a long ticket.
  const lines = input.lines.map(line => ({ id: line.productId || null, name: cleanName(line.productName) }));
  const products = rawRows<{ product: Resolved }>(sql`select
    case when item.id is not null then (select json_build_object('id', p.id, 'name', p.name)
      from ${productsTable} p where p.id = item.id)
    else (select json_build_object('id', p.id, 'name', p.name) from ${productsTable} p
      where lower(p.name) = lower(item.name) limit 1)
    end as product
    from rows from (jsonb_to_recordset(${JSON.stringify(lines)}::jsonb) as (id int, name text))
      with ordinality as item(id, name, pos) order by item.pos`);
  return combine([vehicle, driver, sender, receiver, project, products],
    ([v], [d], [s], [r], [p], items) => {
      const official = p && scaleProjectName(canonicalLabel(p.name));
      const current = (entry: typeof s) => entry && canonicalLabel(entry.name) === entry.name ? entry : undefined;
      return { vehicle: v, driver: d, sender: current(s), receiver: current(r), products: items.map(item => item.product),
        project: p && official && official.toLowerCase() === p.name.toLowerCase()
          ? { id: p.id, name: official } : undefined };
    });
}

type FormCatalog = ReturnType<ReturnType<typeof formCatalogQuery>["decode"]>;

/**
 * Complete only free-text misses from a validated form. Existing IDs, old
 * aliases, edits to a driver/vehicle and concurrent conflicts still go
 * through the ordinary resolvers. All names belong to this request alone.
 */
export async function completeFormCatalog(input: RecordInput, known: FormCatalog, by: number,
  make: string | null, units: (Unit | null)[]): Promise<void> {
  // With an explicit make the trip already has its complete display data.
  // In that case the registration itself can upsert a new vehicle. Without
  // it, resolve first so a concurrent insert can provide the missing make.
  const plate = !known.vehicle && !make && normalizePlate(input.plateNumber);
  const driver = !known.driver && !input.driverId && cleanName(input.driverName);
  const project = !known.project && !input.projectId && catalogName(input.projectName);
  const companies = [
    !known.sender && !input.senderCompanyId && catalogName(input.senderCompanyName),
    !known.receiver && !input.receiverCompanyId && catalogName(input.receiverCompanyName),
  ].map(name => name || null);
  const products = input.lines.flatMap((line, i) => {
    const name = !line.productId && !known.products[i] && cleanName(line.productName);
    return name ? [{ i, name, unit: units[i] }] : [];
  });
  if (!plate && !driver && !project && !companies.some(Boolean) && !products.length) return;

  // Use PostgreSQL's case folding, including on repeated materials. Preserve
  // the first spelling and default unit, and return the ID for every slot.
  const writes = [];
  const fields = [];
  if (plate) {
    writes.push(sql`v as (insert into ${vehiclesTable} (plate_number, make, created_by_id)
      values (${plate}, ${make}, ${by}) on conflict do nothing returning id, plate_number as "plateNumber", make)`);
    fields.push(sql`(select row_to_json(v) from v) as vehicle`);
  }
  if (driver) {
    writes.push(sql`d as (insert into ${driversTable} (full_name, phone, created_by_id)
      select ${driver}::text, ${cleanName(input.driverPhone)}::text, ${by}::int
      where not exists (select 1 from ${driversTable} where lower(full_name) = lower(${driver}))
      returning id, full_name as name, phone)`);
    fields.push(sql`(select row_to_json(d) from d) as driver`);
  }
  if (project) {
    const name = scaleProjectName(project);
    writes.push(sql`p as (insert into ${projectsTable} (name, created_by_id)
      select ${name}::text, ${by}::int where not exists (select 1 from ${projectsTable} where lower(name) = lower(${name}))
      on conflict do nothing returning id, name)`);
    fields.push(sql`(select row_to_json(p) from p) as project`);
  }
  if (companies.some(Boolean)) {
    writes.push(sql`parties as (select name, pos from jsonb_array_elements_text(${JSON.stringify(companies)}::jsonb)
        with ordinality as names(name, pos) where name is not null),
      c as (insert into ${companiesTable} (name, created_by_id)
        select distinct on (lower(name)) name, ${by}::int from parties
        where not exists (select 1 from ${companiesTable} x where lower(x.name) = lower(parties.name))
        order by lower(name), pos on conflict do nothing returning id, name)`);
    fields.push(sql`(select json_object_agg(parties.pos, row_to_json(c)) from parties join c
      on lower(c.name) = lower(parties.name)) as companies`);
  }
  if (products.length) {
    writes.push(sql`materials as (select * from jsonb_to_recordset(${JSON.stringify(products)}::jsonb)
        as names(i int, name text, unit "unit")),
      g as (insert into ${productsTable} (name, default_unit, created_by_id)
        select distinct on (lower(name)) name, unit, ${by}::int from materials
        where not exists (select 1 from ${productsTable} x where lower(x.name) = lower(materials.name))
        order by lower(name), i on conflict do nothing returning id, name)`);
    fields.push(sql`(select json_object_agg(materials.i, row_to_json(g)) from materials join g
      on lower(g.name) = lower(materials.name)) as products`);
  }
  const { rows: [added] } = await db.execute<{
    vehicle?: FormCatalog["vehicle"]; driver?: FormCatalog["driver"]; project?: FormCatalog["project"];
    companies?: Record<number, NonNullable<Resolved>>; products?: Record<number, NonNullable<Resolved>>;
  }>(sql`with ${sql.join(writes, sql`, `)} select ${sql.join(fields, sql`, `)}`);
  if (!added) return;
  if (added.vehicle) known.vehicle = added.vehicle;
  if (added.driver) known.driver = added.driver;
  if (added.project) known.project = added.project;
  if (added.companies?.[1]) known.sender = added.companies[1];
  if (added.companies?.[2]) known.receiver = added.companies[2];
  for (const { i } of products) {
    const row = added.products?.[i];
    if (row) known.products[i] = row;
  }
}
