import { and, eq, inArray, or, sql } from "drizzle-orm";
import { db, botRequestsTable, centralStaffTable } from "@workspace/db";

/**
 * Mərkəzi Anbar lists only release acts CREATED by its staff, not an
 * outsider's act merely naming Mərkəzi Anbar as the area. A recorded step-1
 * central approval identifies a staff-created act even after a temporary
 * staff assignment is restored. Legacy warehouse-number rows and older
 * central staff acts without approval history retain their visibility.
 */
export function warehouseCreatedActsScope() {
  return and(
    inArray(botRequestsTable.requestType, ["release_act", "leadership_act"]),
    eq(botRequestsTable.kind, "exit"),
    or(
      eq(botRequestsTable.sourceKind, "warehouse"),
      and(
        eq(botRequestsTable.centralRelated, true),
        or(
          sql`exists (select 1 from jsonb_array_elements(coalesce(${botRequestsTable.approvals}, '[]'::jsonb)) as approval(value) where approval.value->>'role' = 'central' and approval.value->>'step' = '1')`,
          and(
            inArray(botRequestsTable.createdByNumberId, db.select({ id: centralStaffTable.botNumberId }).from(centralStaffTable)),
            sql`coalesce(jsonb_array_length(${botRequestsTable.approvals}), 0) = 0`,
          ),
        ),
      ),
    ),
  );
}

export function approvedWarehouseActScope() {
  return and(
    warehouseCreatedActsScope(),
    eq(botRequestsTable.approvalStage, "final"),
    eq(botRequestsTable.status, "approved"),
  )!;
}

/**
 * A single display series for the merged management warehouse register.
 * Rank by the globally unique submission number BEFORE any status, date,
 * search or pagination filter. No stored request/document numbers are changed.
 */
export function warehouseNumbering() {
  return db.select({
    requestId: botRequestsTable.id,
    viewNumber: sql<number>`(row_number() over (order by ${botRequestsTable.number}, ${botRequestsTable.id}))::int`.as("view_number"),
  }).from(botRequestsTable).where(warehouseCreatedActsScope()).as("warehouse_numbering");
}
