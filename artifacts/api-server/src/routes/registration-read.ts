import { recordAdmin } from "../lib/record-admin";
import type { Request } from "express";
import { CreateRecordBody, SubmitOfflineOperationBody } from "@workspace/api-zod";
import type { SessionRead } from "../lib/auth";
import { deliveryRegistrationQuery } from "../lib/offline";
import { registrationQuery, type RecordInput } from "../lib/records";

// Read-only, one request only. Keep larger payloads and legacy clients on
// the normal route. Neither branch can skip the handler or take a lock.
function bounded(input: RecordInput) {
  return input.lines.length <= 64 && (input.readings?.length ?? 0) <= 64;
}

export function registrationRead(req: Request): SessionRead | undefined {
  if (process.env.SEABREEZE_QUERY_SNAPSHOT === "0") return;
  if (req.path === "/api/records") {
    const body = CreateRecordBody.safeParse(req.body);
    if (!body.success || !bounded(body.data) || body.data.operationType === "unassigned") return;
    return {
      permissions: [body.data.operationType === "scale" ? "records.create.scale" : "records.create.other"],
      matches: user => body.data.operationType !== "scale_receipt" || user.role === "op_excel" || recordAdmin(user),
      query: registrationQuery(body.data),
    };
  }
  if (req.path !== "/api/offline/operations") return;
  const body = SubmitOfflineOperationBody.safeParse(req.body);
  if (!body.success) return;
  const op = body.data;
  if (op.kind !== "record" || op.record?.operationType !== "scale" || !bounded(op.record)) return;
  return {
    ownerId: op.userId, permissions: ["records.create.scale"],
    query: deliveryRegistrationQuery({ ...op, record: op.record }),
  };
}
