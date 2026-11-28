import { Router, type IRouter } from "express";
import { and, desc, eq, gte, lt, sql, type SQL } from "drizzle-orm";
import { db, activityLogTable } from "@workspace/db";
import {
  ListActivityQueryParams,
  ListActivityResponse,
  HideActivityEntryParams, UnhideActivityEntryParams,
  PurgeActivityBody,
  PurgeActivityResponse,
} from "@workspace/api-zod";
import { requirePermission, isSuperAdmin } from "../lib/auth";
import { getSettings } from "../lib/settings";
import { bakuDayStart, bakuDayEnd, isValidDateString, dateProblem } from "../lib/time";

const router: IRouter = Router();

router.get("/activity", requirePermission("journal.view"), async (req, res): Promise<void> => {
  const q = ListActivityQueryParams.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: "Yanlış sorğu parametrləri" });
    return;
  }
  const dateError = dateProblem(q.data);
  if (dateError) {
    res.status(400).json({ error: dateError });
    return;
  }
  const superAdmin = isSuperAdmin(req.user);
  if (!superAdmin) {
    const settings = await getSettings();
    if (settings.journalHidden) {
      res.status(403).json({ error: "Jurnal hazırda bağlıdır" });
      return;
    }
  }
  const conds: SQL[] = [];
  if (!superAdmin) conds.push(eq(activityLogTable.isHidden, false));
  if (q.data.actorId) conds.push(eq(activityLogTable.actorId, q.data.actorId));
  if (q.data.action) conds.push(sql`${activityLogTable.action} ilike ${q.data.action + "%"}`);
  if (q.data.entityType) conds.push(eq(activityLogTable.entityType, q.data.entityType));
  if (q.data.recordId) conds.push(eq(activityLogTable.recordId, q.data.recordId));
  if (isValidDateString(q.data.dateFrom)) conds.push(gte(activityLogTable.createdAt, bakuDayStart(q.data.dateFrom)));
  if (isValidDateString(q.data.dateTo)) conds.push(lt(activityLogTable.createdAt, bakuDayEnd(q.data.dateTo)));
  const where = conds.length ? and(...conds) : undefined;
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(activityLogTable)
    .where(where);
  const rows = await db
    .select()
    .from(activityLogTable)
    .where(where)
    .orderBy(desc(activityLogTable.createdAt), desc(activityLogTable.id))
    .limit(q.data.pageSize)
    .offset((q.data.page - 1) * q.data.pageSize);
  res.json(
    ListActivityResponse.parse({
      items: rows.map((a) => ({
        id: a.id,
        actorId: a.actorId,
        actorName: a.actorName,
        actorRole: a.actorRole,
        action: a.action,
        entityType: a.entityType,
        entityId: a.entityId,
        recordId: a.recordId,
        summary: a.summary,
        details: a.isHidden ? { ...a.details, hidden: true } : a.details,
        createdAt: a.createdAt,
      })),
      total,
      page: q.data.page,
      pageSize: q.data.pageSize,
    }),
  );
});

for (const [path, hidden, Params] of [
  ["hide", true, HideActivityEntryParams],
  ["unhide", false, UnhideActivityEntryParams],
] as const) {
  // Hiding only marks the row (Admin no longer sees it); nothing is deleted, and «unhide» turns the mark off again.
  router.post(`/activity/:id/${path}`, requirePermission("journal.manage"), async (req, res): Promise<void> => {
    const params = Params.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Yanlış ID" });
      return;
    }
    const [row] = await db
      .update(activityLogTable)
      .set({ isHidden: hidden })
      .where(eq(activityLogTable.id, params.data.id))
      .returning();
    if (!row) {
      res.status(404).json({ error: "Sətir tapılmadı" });
      return;
    }
    res.sendStatus(204);
  });
}

router.post("/activity/purge", requirePermission("journal.manage"), async (req, res): Promise<void> => {
  const parsed = PurgeActivityBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  const conds: SQL[] = [];
  if (isValidDateString(parsed.data.dateFrom)) conds.push(gte(activityLogTable.createdAt, bakuDayStart(parsed.data.dateFrom)));
  if (isValidDateString(parsed.data.dateTo)) conds.push(lt(activityLogTable.createdAt, bakuDayEnd(parsed.data.dateTo)));
  const deleted = await db
    .delete(activityLogTable)
    .where(conds.length ? and(...conds) : undefined)
    .returning({ id: activityLogTable.id });
  res.json(PurgeActivityResponse.parse({ deleted: deleted.length }));
});

export default router;
