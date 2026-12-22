import { canonicalLabel, aliasKey } from "../lib/catalog-aliases";
import { Router } from "express";
import { asc } from "drizzle-orm";
import { db, registrationTemplatesTable } from "@workspace/db";
import { can, requirePermission } from "../lib/auth";
import { emptyTemplateLists, registrationTemplateRows, TEMPLATE_KINDS, type TemplateKind } from "../lib/registration-templates";

const router = Router();
const path = "/registration-templates";

router.get(path, requirePermission("records.create.scale", "records.create.other", "catalogs.manage"), async (req, res) => {
  const role = req.user!.role;
  if (role !== "op_1c" && role !== "op_excel" && !can(req.user!, "catalogs.manage")) {
    res.status(403).json({ error: "Bu əməliyyat üçün icazəniz yoxdur" });
    return;
  }
  const rows = await db.select({ kind: registrationTemplatesTable.kind, value: registrationTemplatesTable.value })
    .from(registrationTemplatesTable).orderBy(asc(registrationTemplatesTable.id));
  const lists = emptyTemplateLists();
  for (const row of rows) if (TEMPLATE_KINDS.includes(row.kind as TemplateKind)) lists[row.kind as TemplateKind].push(row.value);
  res.setHeader("Cache-Control", "private, no-store").json(lists);
});

// Append atomically; neither importing twice nor importing a new file
// overwrites names already registered or creates records/vehicles.
router.post(path, requirePermission("catalogs.manage"), async (req, res) => {
  let rows;
  try { rows = registrationTemplateRows(req.body).map(row => {
    if (!["senders","receivers","projects"].includes(row.kind)) return row;
    const value = canonicalLabel(row.value);
    return value===row.value ? row : {...row,value,matchKey:aliasKey(value)};
  }); }
  catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Yanlış şablon faylı" });
    return;
  }
  const inserted = await db.transaction(async tx => {
    let count = 0;
    for (let start = 0; start < rows.length; start += 500) {
      const saved = await tx.insert(registrationTemplatesTable).values(rows.slice(start, start + 500))
        .onConflictDoNothing().returning({ id: registrationTemplatesTable.id });
      count += saved.length;
    }
    return count;
  });
  res.setHeader("Cache-Control", "private, no-store").json({ inserted, skipped: rows.length - inserted });
});
export default router;
