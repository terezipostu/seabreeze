import { catalogName, canonicalLabel, isReservedLabel } from "../lib/catalog-aliases";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import {
  db,
  companiesTable,
  projectsTable,
  productsTable,
  recordsTable,
  recordLinesTable,
  vehiclesTable,
} from "@workspace/db";
import {
  ListCompaniesQueryParams,
  ListCompaniesResponse,
  CreateCompanyBody,
  CreateCompanyResponse,
  UpdateCompanyParams,
  UpdateCompanyBody,
  UpdateCompanyResponse,
  ListProjectsQueryParams,
  ListProjectsResponse,
  CreateProjectBody,
  CreateProjectResponse,
  UpdateProjectParams,
  UpdateProjectBody,
  UpdateProjectResponse,
  ListProductsQueryParams,
  ListProductsResponse,
  CreateProductBody,
  CreateProductResponse,
  UpdateProductParams,
  UpdateProductBody,
  UpdateProductResponse,
  DeleteCompanyParams,
  DeleteProjectParams,
  DeleteProductParams,
} from "@workspace/api-zod";
import { selectedRows } from "../lib/summary-query";
import { requirePermission } from "../lib/auth";
import { logFromRequest } from "../lib/activity";
import { cleanName } from "../lib/catalogs";
import { FIELD_MAX, tooLong } from "../lib/field-limits";

const router: IRouter = Router();

/**
 * Catalog rows that are referenced by records (or vehicle cards) are never
 * physically deleted — the history must keep pointing at them. Operators may
 * delete only unused rows; Admin can deactivate rows that are in use.
 */
async function deleteCatalogRow(
  req: Request,
  res: Response,
  opts: {
    id: number;
    kind: "company" | "project" | "product";
    label: string;
    usage: () => Promise<number>;
    load: () => Promise<{ id: number; name: string } | undefined>;
    remove: () => Promise<unknown>;
  },
): Promise<void> {
  const row = await opts.load();
  if (!row) {
    res.status(404).json({ error: `${opts.label} tapılmadı` });
    return;
  }
  const used = await opts.usage();
  if (used > 0) {
    res.status(409).json({
      error: `«${row.name}» ${used} qeyddə istifadə olunur — silmək olmaz. Admin onu deaktiv edə bilər.`,
    });
    return;
  }
  await opts.remove();
  await logFromRequest(req, {
    action: "catalog.delete",
    entityType: opts.kind,
    entityId: row.id,
    summary: `${opts.label} silindi: ${row.name}`,
  });
  res.sendStatus(204);
}

// ------------------------------------------------------------ companies

export function companiesQuery(input: unknown) {
  const q = ListCompaniesQueryParams.safeParse(input);
  if (!q.success) return;
  const conds: SQL[] = [];
  if (q.data.q) conds.push(ilike(companiesTable.name, `%${q.data.q}%`));
  if (!q.data.includeInactive) conds.push(eq(companiesTable.isActive, true));
  // Correlated subqueries must spell out the table names: in a single-table
  // select drizzle renders columns unqualified, so `${companiesTable.id}` would
  // become a bare "id" that binds to records.id inside the subquery.
  const usage = sql<number>`(
    select count(*)::int from ${recordsTable} r
    where r.sender_company_id = ${companiesTable}.id
       or r.receiver_company_id = ${companiesTable}.id
  )`;
  const fields = {
    id: companiesTable.id,
    name: companiesTable.name,
    isActive: companiesTable.isActive,
    createdAt: companiesTable.createdAt,
    usageCount: usage,
  };
  const query = db.select(fields)
    .from(companiesTable)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(companiesTable.name))
    .limit(1000);
  return selectedRows(fields, query);
}

router.get("/companies", requirePermission("catalogs.lookup", "catalogs.view"), async (req, res): Promise<void> => {
  const query = companiesQuery(req.query);
  if (!query) {
    res.status(400).json({ error: "Yanlış sorğu parametrləri" });
    return;
  }
  res.json(ListCompaniesResponse.parse(res.locals.summary?.() ?? await query.run()));
});

// The regular catalogue is capped at 1,000 rows and includes usage counts.
// Typing assistance needs only active names and IDs, including later rows.
router.get("/companies/writing-names", requirePermission("catalogs.lookup", "catalogs.view"), async (_req, res): Promise<void> => {
  const names = await db.select({ id: companiesTable.id, name: companiesTable.name })
    .from(companiesTable).where(eq(companiesTable.isActive, true)).orderBy(asc(companiesTable.name));
  res.setHeader("Cache-Control", "private, no-store").json(names);
});

router.post("/companies", requirePermission("catalogs.add"), async (req, res): Promise<void> => {
  const parsed = CreateCompanyBody.safeParse(req.body);
  const name = parsed.success ? catalogName(parsed.data.name) : null;
  if (!name) {
    res.status(400).json({ error: "Şirkət adı tələb olunur" });
    return;
  }
  const tooLongText = tooLong("Şirkət adı", name, FIELD_MAX.name);
  if (tooLongText) {
    res.status(400).json({ error: tooLongText });
    return;
  }
  const [exists] = await db
    .select({ id: companiesTable.id })
    .from(companiesTable)
    .where(sql`lower(${companiesTable.name}) = lower(${name})`).limit(1);
  if (exists) {
    res.status(409).json({ error: "Bu adda şirkət artıq mövcuddur" });
    return;
  }
  const [row] = await db
    .insert(companiesTable)
    .values({ name, createdById: req.user!.id })
    .onConflictDoNothing()
    .returning();
  if (!row) {
    res.status(409).json({ error: "Bu adda şirkət artıq mövcuddur" });
    return;
  }
  await logFromRequest(req, {
    action: "catalog.create",
    entityType: "company",
    entityId: row!.id,
    summary: `Yeni şirkət əlavə edildi: ${name}`,
  });
  res.status(201).json(CreateCompanyResponse.parse({ ...row, usageCount: 0 }));
});

router.patch("/companies/:id", requirePermission("catalogs.manage"), async (req, res): Promise<void> => {
  const params = UpdateCompanyParams.safeParse(req.params);
  const parsed = UpdateCompanyBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  const set: Partial<typeof companiesTable.$inferInsert> = {};
  if (parsed.data.name !== undefined) {
    const n = catalogName(parsed.data.name);
    if (!n) {
      res.status(400).json({ error: "Şirkət adı boş ola bilməz" });
      return;
    }
    const tooLongText = tooLong("Şirkət adı", n, FIELD_MAX.name);
    if (tooLongText) {
      res.status(400).json({ error: tooLongText });
      return;
    }
    set.name = n;
  }
  const [currentLabel] = await db.select({name:companiesTable.name}).from(companiesTable)
    .where(eq(companiesTable.id,params.data.id)).limit(1);
  if (currentLabel && isReservedLabel(currentLabel.name) && (
    (set.name && set.name !== currentLabel.name) ||
    (parsed.data.isActive && canonicalLabel(currentLabel.name) !== currentLabel.name))) {
    res.status(409).json({error:"Bu ad artıq birləşdirilib. Yekun addan istifadə edin."});
    return;
  }
  if (parsed.data.isActive !== undefined) set.isActive = parsed.data.isActive;
  if (Object.keys(set).length === 0) {
    res.status(400).json({ error: "Dəyişdiriləcək sahə göstərilməyib" });
    return;
  }
  const [row] = await db
    .update(companiesTable)
    .set(set)
    .where(eq(companiesTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Şirkət tapılmadı" });
    return;
  }
  if (set.name) {
    await db
      .update(recordsTable)
      .set({ senderCompanyName: set.name })
      .where(eq(recordsTable.senderCompanyId, row.id));
    await db
      .update(recordsTable)
      .set({ receiverCompanyName: set.name })
      .where(eq(recordsTable.receiverCompanyId, row.id));
  }
  await logFromRequest(req, {
    action: "catalog.update",
    entityType: "company",
    entityId: row.id,
    summary: `Şirkət dəyişdirildi: ${row.name}`,
    details: set,
  });
  const [{ usageCount }] = await db
    .select({ usageCount: sql<number>`count(*)::int` })
    .from(recordsTable)
    .where(or(eq(recordsTable.senderCompanyId, row.id), eq(recordsTable.receiverCompanyId, row.id)));
  res.json(UpdateCompanyResponse.parse({ ...row, usageCount }));
});

router.delete("/companies/:id", requirePermission("catalogs.delete"), async (req, res): Promise<void> => {
  const params = DeleteCompanyParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const id = params.data.id;
  await deleteCatalogRow(req, res, {
    id,
    kind: "company",
    label: "Şirkət",
    load: async () => (await db.select({ id: companiesTable.id, name: companiesTable.name }).from(companiesTable).where(eq(companiesTable.id, id)))[0],
    usage: async () => {
      const [{ n }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(recordsTable)
        .where(or(eq(recordsTable.senderCompanyId, id), eq(recordsTable.receiverCompanyId, id)));
      const [{ v }] = await db
        .select({ v: sql<number>`count(*)::int` })
        .from(vehiclesTable)
        .where(eq(vehiclesTable.ownerCompanyId, id));
      return n + v;
    },
    remove: () => db.delete(companiesTable).where(eq(companiesTable.id, id)),
  });
});

// ------------------------------------------------------------ projects

export function projectsQuery(input: unknown) {
  const q = ListProjectsQueryParams.safeParse(input);
  if (!q.success) return;
  const conds: SQL[] = [];
  if (q.data.q) conds.push(ilike(projectsTable.name, `%${q.data.q}%`));
  if (!q.data.includeInactive) conds.push(eq(projectsTable.isActive, true));
  const fields = {
    id: projectsTable.id,
    name: projectsTable.name,
    isActive: projectsTable.isActive,
    createdAt: projectsTable.createdAt,
    usageCount: sql<number>`(select count(*)::int from ${recordsTable} r where r.project_id = ${projectsTable}.id)
      + (select count(*)::int from sb_registration.record_projects rp where rp.project_id = ${projectsTable}.id)`,
  };
  const query = db.select(fields)
    .from(projectsTable)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(projectsTable.name))
    .limit(1000);
  return selectedRows(fields, query);
}

router.get("/projects", requirePermission("catalogs.lookup", "catalogs.view"), async (req, res): Promise<void> => {
  const query = projectsQuery(req.query);
  if (!query) {
    res.status(400).json({ error: "Yanlış sorğu parametrləri" });
    return;
  }
  res.json(ListProjectsResponse.parse(res.locals.summary?.() ?? await query.run()));
});

router.post("/projects", requirePermission("catalogs.add"), async (req, res): Promise<void> => {
  const parsed = CreateProjectBody.safeParse(req.body);
  const name = parsed.success ? catalogName(parsed.data.name) : null;
  if (!name) {
    res.status(400).json({ error: "Layihə adı tələb olunur" });
    return;
  }
  const tooLongText = tooLong("Layihə adı", name, FIELD_MAX.name);
  if (tooLongText) {
    res.status(400).json({ error: tooLongText });
    return;
  }
  const [exists] = await db
    .select({ id: projectsTable.id })
    .from(projectsTable)
    .where(sql`lower(${projectsTable.name}) = lower(${name})`).limit(1);
  if (exists) {
    res.status(409).json({ error: "Bu adda layihə artıq mövcuddur" });
    return;
  }
  const [row] = await db
    .insert(projectsTable)
    .values({ name, createdById: req.user!.id })
    .onConflictDoNothing()
    .returning();
  if (!row) {
    res.status(409).json({ error: "Bu adda layihə artıq mövcuddur" });
    return;
  }
  await logFromRequest(req, {
    action: "catalog.create",
    entityType: "project",
    entityId: row!.id,
    summary: `Yeni layihə əlavə edildi: ${name}`,
  });
  res.status(201).json(CreateProjectResponse.parse({ ...row, usageCount: 0 }));
});

router.patch("/projects/:id", requirePermission("catalogs.manage"), async (req, res): Promise<void> => {
  const params = UpdateProjectParams.safeParse(req.params);
  const parsed = UpdateProjectBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  const set: Partial<typeof projectsTable.$inferInsert> = {};
  if (parsed.data.name !== undefined) {
    const n = catalogName(parsed.data.name);
    if (!n) {
      res.status(400).json({ error: "Layihə adı boş ola bilməz" });
      return;
    }
    const tooLongText = tooLong("Layihə adı", n, FIELD_MAX.name);
    if (tooLongText) {
      res.status(400).json({ error: tooLongText });
      return;
    }
    set.name = n;
  }
  const [currentLabel] = await db.select({name:projectsTable.name}).from(projectsTable)
    .where(eq(projectsTable.id,params.data.id)).limit(1);
  if (currentLabel && isReservedLabel(currentLabel.name) && (
    (set.name && set.name !== currentLabel.name) ||
    (parsed.data.isActive && canonicalLabel(currentLabel.name) !== currentLabel.name))) {
    res.status(409).json({error:"Bu ad artıq birləşdirilib. Yekun addan istifadə edin."});
    return;
  }
  if (parsed.data.isActive !== undefined) set.isActive = parsed.data.isActive;
  if (Object.keys(set).length === 0) {
    res.status(400).json({ error: "Dəyişdiriləcək sahə göstərilməyib" });
    return;
  }
  const [row] = await db
    .update(projectsTable)
    .set(set)
    .where(eq(projectsTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Layihə tapılmadı" });
    return;
  }
  if (set.name) {
    await db
      .update(recordsTable)
      .set({ projectName: set.name })
      .where(eq(recordsTable.projectId, row.id));
  }
  await logFromRequest(req, {
    action: "catalog.update",
    entityType: "project",
    entityId: row.id,
    summary: `Layihə dəyişdirildi: ${row.name}`,
    details: set,
  });
  const [{ usageCount }] = await db
    .select({ usageCount: sql<number>`count(*)::int + (select count(*)::int from sb_registration.record_projects rp where rp.project_id = ${row.id})` })
    .from(recordsTable)
    .where(eq(recordsTable.projectId, row.id));
  res.json(UpdateProjectResponse.parse({ ...row, usageCount }));
});

router.delete("/projects/:id", requirePermission("catalogs.delete"), async (req, res): Promise<void> => {
  const params = DeleteProjectParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const id = params.data.id;
  await deleteCatalogRow(req, res, {
    id,
    kind: "project",
    label: "Layihə",
    load: async () => (await db.select({ id: projectsTable.id, name: projectsTable.name }).from(projectsTable).where(eq(projectsTable.id, id)))[0],
    usage: async () => {
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int + (select count(*)::int from sb_registration.record_projects rp where rp.project_id = ${id})` }).from(recordsTable).where(eq(recordsTable.projectId, id));
      return n;
    },
    remove: () => db.delete(projectsTable).where(eq(projectsTable.id, id)),
  });
});

// ------------------------------------------------------------ products

async function productUsage(id: number): Promise<number> {
  const [{ usageCount }] = await db
    .select({ usageCount: sql<number>`count(*)::int` })
    .from(recordLinesTable)
    .where(eq(recordLinesTable.productId, id));
  return usageCount;
}

export function productsQuery(input: unknown) {
  const q = ListProductsQueryParams.safeParse(input);
  if (!q.success) return;
  const conds: SQL[] = [];
  if (q.data.q) conds.push(ilike(productsTable.name, `%${q.data.q}%`));
  if (!q.data.includeInactive) conds.push(eq(productsTable.isActive, true));
  const fields = {
    id: productsTable.id,
    name: productsTable.name,
    defaultUnit: productsTable.defaultUnit,
    isActive: productsTable.isActive,
    createdAt: productsTable.createdAt,
    usageCount: sql<number>`(select count(*)::int from ${recordLinesTable} rl where rl.product_id = ${productsTable}.id)`,
  };
  const query = db.select(fields)
    .from(productsTable)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(productsTable.name))
    .limit(1000);
  return selectedRows(fields, query);
}

router.get("/products", requirePermission("catalogs.lookup", "catalogs.view"), async (req, res): Promise<void> => {
  const query = productsQuery(req.query);
  if (!query) {
    res.status(400).json({ error: "Yanlış sorğu parametrləri" });
    return;
  }
  res.json(ListProductsResponse.parse(res.locals.summary?.() ?? await query.run()));
});

router.post("/products", requirePermission("catalogs.add"), async (req, res): Promise<void> => {
  const parsed = CreateProductBody.safeParse(req.body);
  const name = parsed.success ? cleanName(parsed.data.name) : null;
  if (!parsed.success || !name) {
    res.status(400).json({ error: "Malın adı tələb olunur" });
    return;
  }
  const tooLongText = tooLong("Malın adı", name, FIELD_MAX.name);
  if (tooLongText) {
    res.status(400).json({ error: tooLongText });
    return;
  }
  const [exists] = await db
    .select({ id: productsTable.id })
    .from(productsTable)
    .where(sql`lower(${productsTable.name}) = lower(${name})`).limit(1);
  if (exists) {
    res.status(409).json({ error: "Bu adda mal artıq mövcuddur" });
    return;
  }
  const [row] = await db
    .insert(productsTable)
    .values({ name, defaultUnit: parsed.data.defaultUnit ?? null, createdById: req.user!.id })
    .onConflictDoNothing()
    .returning();
  if (!row) {
    res.status(409).json({ error: "Bu adda mal artıq mövcuddur" });
    return;
  }
  await logFromRequest(req, {
    action: "catalog.create",
    entityType: "product",
    entityId: row!.id,
    summary: `Yeni mal əlavə edildi: ${name}`,
  });
  res.status(201).json(CreateProductResponse.parse({ ...row, usageCount: 0 }));
});

router.patch("/products/:id", requirePermission("catalogs.manage"), async (req: Request, res: Response): Promise<void> => {
  const params = UpdateProductParams.safeParse(req.params);
  const parsed = UpdateProductBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  const set: Partial<typeof productsTable.$inferInsert> = {};
  if (parsed.data.name !== undefined) {
    const n = cleanName(parsed.data.name);
    if (!n) {
      res.status(400).json({ error: "Malın adı boş ola bilməz" });
      return;
    }
    const tooLongText = tooLong("Malın adı", n, FIELD_MAX.name);
    if (tooLongText) {
      res.status(400).json({ error: tooLongText });
      return;
    }
    set.name = n;
  }
  if (parsed.data.defaultUnit !== undefined) set.defaultUnit = parsed.data.defaultUnit;
  if (parsed.data.isActive !== undefined) set.isActive = parsed.data.isActive;
  if (Object.keys(set).length === 0) {
    res.status(400).json({ error: "Dəyişdiriləcək sahə göstərilməyib" });
    return;
  }
  const [row] = await db
    .update(productsTable)
    .set(set)
    .where(eq(productsTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Mal tapılmadı" });
    return;
  }
  if (set.name) {
    await db
      .update(recordLinesTable)
      .set({ productName: set.name })
      .where(eq(recordLinesTable.productId, row.id));
  }
  await logFromRequest(req, {
    action: "catalog.update",
    entityType: "product",
    entityId: row.id,
    summary: `Mal dəyişdirildi: ${row.name}`,
    details: set,
  });
  res.json(UpdateProductResponse.parse({ ...row, usageCount: await productUsage(row.id) }));
});

router.delete("/products/:id", requirePermission("catalogs.delete"), async (req, res): Promise<void> => {
  const params = DeleteProductParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const id = params.data.id;
  await deleteCatalogRow(req, res, {
    id,
    kind: "product",
    label: "Mal",
    load: async () => (await db.select({ id: productsTable.id, name: productsTable.name }).from(productsTable).where(eq(productsTable.id, id)))[0],
    usage: () => productUsage(id),
    remove: () => db.delete(productsTable).where(eq(productsTable.id, id)),
  });
});

export default router;
