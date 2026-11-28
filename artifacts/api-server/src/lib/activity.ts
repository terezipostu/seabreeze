import type { Request } from "express";
import { db, activityLogTable, type User } from "@workspace/db";
import { logger } from "./logger";

export type ActivityInput = {
  action: string;
  entityType: string;
  entityId?: number | null;
  recordId?: number | null;
  summary: string;
  details?: Record<string, unknown>;
};

/**
 * Writes an activity journal row. Super Admin actions are never written
 * (approved decision: Super Admin mode leaves no trace).
 * Resolves to true when a row was actually stored.
 */
export async function logActivity(
  actor: User | undefined,
  input: ActivityInput,
): Promise<boolean> {
  if (actor?.role === "super_admin") return false;
  try {
    await db.insert(activityLogTable).values({
      actorId: actor?.id ?? null,
      actorName: actor?.fullName ?? "Sistem",
      actorRole: actor?.role ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      recordId: input.recordId ?? null,
      summary: input.summary,
      details: input.details ?? {},
    });
    return true;
  } catch (err) {
    logger.error({ err, action: input.action }, "Failed to write activity log");
    return false;
  }
}

export function logFromRequest(req: Request, input: ActivityInput): Promise<boolean> {
  return logActivity(req.user, input);
}
