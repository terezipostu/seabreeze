import type { Request } from "express";
import { sql } from "drizzle-orm";
import { sessionsTable } from "@workspace/db";
import {
  GetDashboardSummaryQueryParams, GetHaulingDashboardQueryParams,
  GetHaulingDashboardResponse, ListCargoQueryParams,
} from "@workspace/api-zod";
import type { SessionRead } from "../lib/auth";
import { combine } from "../lib/summary-query";
import { preparingTopic } from "../lib/shared-read";
import { periodOf } from "../lib/record-measures";
import { bakuDayEnd, bakuDayStart, dateProblem } from "../lib/time";
import { haulingQuery } from "../lib/hauling/queries";
import { warehouseQuery } from "../lib/cargo";
import { scaleQuery, shiftQuery } from "./dashboard";
import { haulingPeriod } from "./hauling";

// Only these exact read routes can add a projection to the session lookup.
// Invalid input and role-specific filters still go to the regular handlers.
export function dashboardSnapshot(req: Request, sid: string): SessionRead | undefined {
  if ((process.env.SEABREEZE_QUERY_SNAPSHOT ?? process.env.SEABREEZE_LOCAL_POOL) !== "1") return;
  switch (req.path) {
    case "/api/dashboard/summary":
    case "/api/dashboard/shift": {
      const shift = req.path.endsWith("/shift");
      if (preparingTopic(sid, shift ? "shift" : "dashboard")) return;
      const q = GetDashboardSummaryQueryParams.safeParse(req.query);
      if (!q.success || dateProblem(q.data)) return;
      const { dateFrom, dateTo } = periodOf(q.data, new Date());
      if (!shift) return { permissions: ["dashboard.full"], query: scaleQuery(dateFrom, dateTo) };
      if (!q.data.date && !q.data.dateFrom && !q.data.dateTo) return;
      // Correlate every count and row with the session in this same statement.
      return {
        permissions: ["dashboard.shift", "dashboard.full"],
        query: shiftQuery(sql`${sessionsTable.userId}`, bakuDayStart(dateFrom), bakuDayEnd(dateTo), `${dateFrom} — ${dateTo}`, true),
      };
    }
    case "/api/hauling/dashboard": {
      if (preparingTopic(sid, "hauling")) return;
      const q = GetHaulingDashboardQueryParams.safeParse(req.query);
      if (!q.success || dateProblem(q.data) || q.data.transportType) return;
      const query = haulingQuery(haulingPeriod(q.data));
      return {
        permissions: ["hauling.view"],
        query: combine([query], data => GetHaulingDashboardResponse.parse(data)),
      };
    }
    case "/api/cargo/overview": {
      if (preparingTopic(sid, "cargo")) return;
      const q = ListCargoQueryParams.safeParse(req.query);
      if (!q.success || q.data.page !== 1 || q.data.search || dateProblem(q.data)) return;
      return { permissions: ["warehouse.view"], query: warehouseQuery(q.data) };
    }
    default: return;
  }
}
