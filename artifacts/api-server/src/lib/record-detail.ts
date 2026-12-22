import { and, asc, desc, eq, getTableColumns, sql, type SQL } from "drizzle-orm";
import {
  db, recordsTable, recordVersionsTable as version, usersTable as user,
  correctionRequestsTable as request, scaleReadingsTable as reading, receiptPrintsTable as print,
  warehouseCargoRecordsTable as link, warehouseCargoTable as cargo,
} from "@workspace/db";
import { combine, runSnapshot, selectedRows } from "./summary-query";
import { canSeeRecord, recordRowsQuery, serializeCreated, type RegistrationResult } from "./records";
import { formatReadings } from "./readings";
import { formatCorrection } from "./corrections";
import { serializeRecordCargo } from "./cargo";
import { hasPermission, type Permission } from "./permissions";
import type { User } from "@workspace/db";
import { GetRecordResponse } from "@workspace/api-zod";

// Only brand-new records can use RETURNING. A replay, an older server or
// a client opening a record later must use the normal authorized GET.
export function createdRecordDetail(result: RegistrationResult, actor: User) {
  const { created, lineRows, frames, history, cargo } = result;
  if (!hasPermission(actor, "records.view") || !canSeeRecord(actor, created)) return;
  const response = GetRecordResponse.safeParse({
    ...serializeCreated(created, lineRows, actor),
    source: null, receiptPrints: [], correctionRequests: [],
    readings: formatReadings(created, frames, hasPermission(actor, "scale.configure")),
    history: hasPermission(actor, "records.history") ? history : [],
    cargo: cargo?.linked && hasPermission(actor, "cargo.view") ? serializeRecordCargo(cargo.cargo) : null,
  });
  // An optional projection must never turn a committed save into a failure.
  return response.success ? response.data : undefined;
}

/** One statement and one consistent snapshot. Keep one-to-many relations
 * separate: joining lines to readings, prints and history multiplies rows. */
import { outsideBin } from "./records";
export function recordDetailQuery(id: number, scope: SQL | undefined, allowed: (permission: Permission) => SQL) {
  const match = and(eq(recordsTable.id, id), outsideBin, scope);
  const record = recordRowsQuery(match, [], 1);
  const versions = getTableColumns(version);
  const history = selectedRows(versions, db.select(versions).from(version)
    .where(and(eq(version.recordId, id), allowed("records.history")))
    .orderBy(desc(version.version), desc(version.id)));
  const name = (column: typeof request.requestedById | typeof request.reviewedById) =>
    sql<string | null>`(${db.select({ name: user.fullName }).from(user).where(eq(user.id, column))})`;
  const corrections = { ...getTableColumns(request), asker: name(request.requestedById), reviewer: name(request.reviewedById) };
  const requests = selectedRows(corrections, db.select(corrections).from(request)
    .where(eq(request.recordId, id)).orderBy(desc(request.id)));
  const frames = {
    id: reading.id, recordId: reading.recordId, kind: reading.kind, kg: reading.kg, readAt: reading.readAt,
    operatorName: reading.operatorName,
    rawHex: sql<string | null>`case when ${allowed("scale.configure")} then ${reading.rawHex} end`,
  };
  const readings = selectedRows(frames, db.select(frames).from(reading)
    .where(eq(reading.recordId, id)).orderBy(asc(reading.id)));
  const slips = { id: print.id, printedAt: print.printedAt, printedByName: print.printedByName };
  const prints = selectedRows(slips, db.select(slips).from(print).where(eq(print.recordId, id)).orderBy(asc(print.id)));
  const loads = { id: cargo.id, number: cargo.number, direction: cargo.direction, origin: cargo.origin, status: cargo.status, dispatchRequestId: cargo.dispatchRequestId };
  const linked = selectedRows(loads, db.select(loads).from(link).innerJoin(cargo, eq(cargo.id, link.cargoId))
    .where(and(eq(link.recordId, id), allowed("cargo.view"))).limit(1));
  const parts = combine([record, history, requests, readings, prints, linked],
    ([found], history, changes, frames, receiptPrints, [load]) => {
      if (!found) return null;
      const { record, sourceRef } = found;
      return {
        record, sourceRef, history, receiptPrints,
        correctionRequests: changes.map(row => formatCorrection(row, record, row.asker, row.reviewer)),
        readings: formatReadings(record, frames, true), // raw frames already gated in SQL
        cargo: load ? serializeRecordCargo(load) : null,
      };
    });
  // The guard surrounds all subqueries, including those for child rows.
  // A missing record is an empty result, distinct from a missing session.
  const visible = db.select({ id: recordsTable.id }).from(recordsTable).where(match);
  const query = {
    expression: sql`case when exists (${visible}) then ${parts.expression} else '[]'::json end`,
    decode: (value: unknown) => Array.isArray(value) && value.length ? parts.decode(value) : null,
    run: (): ReturnType<typeof parts.run> => runSnapshot(query),
  };
  return query;
}
