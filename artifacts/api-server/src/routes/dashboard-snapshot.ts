import type { Request } from "express";
import { sql } from "drizzle-orm";
import { pool, sessionsTable } from "@workspace/db";
import {
  GetDashboardSummaryQueryParams, GetHaulingDashboardQueryParams,
  GetHaulingDashboardResponse, ListCargoQueryParams,
} from "@workspace/api-zod";
import type { SessionRead } from "../lib/auth";
import { combine } from "../lib/summary-query";
import { preparingTopic } from "../lib/shared-read";
import { periodOf } from "../lib/record-measures";
import { bakuDayEnd, bakuDayStart, bakuDateString, dateProblem } from "../lib/time";
import { haulingQuery } from "../lib/hauling/queries";
import { warehouseQuery } from "../lib/cargo";
import { scaleQuery, shiftQuery } from "./dashboard";
import { haulingPeriod } from "./hauling";
import { hasPermission } from "../lib/permissions";
import { localize } from "../lib/i18n/response";

function shiftFor(dateFrom: string, dateTo: string) {
  return shiftQuery(sql`${sessionsTable.userId}`, bakuDayStart(dateFrom), bakuDayEnd(dateTo), `${dateFrom} — ${dateTo}`, true);
}

// The browser can only request a department. Dates, scope and applicable
// variants come from the server. No arbitrary URL or filters are executed.
function firstDashboard(req: Request): SessionRead | [SessionRead, SessionRead] | undefined {
  if (req.get("X-SB-Overview") !== "1" || pool.waitingCount ||
      (process.env.SEABREEZE_ENTRY_READS ?? process.env.SEABREEZE_LOCAL_POOL) !== "1" ||
      process.env.SEABREEZE_SESSION_DASHBOARD === "0") return;
  const day = bakuDateString(new Date());
  const period = { dateFrom: day, dateTo: day };
  const view = (kind: "scale" | "shift" | "hauling" | "warehouse", plan: SessionRead): SessionRead => {
    const route = { scale: "/dashboard/summary", shift: "/dashboard/shift", hauling: "/hauling/dashboard", warehouse: "/cargo/overview" }[kind];
    return {
      ...plan,
      query: combine([plan.query], result => ({
        kind, day, language: req.lang,
        data: localize(result, req.lang ?? "az", `GET ${route}`, 200),
      })),
    };
  };
  switch (req.get("X-SB-Start")) {
    case "scale": return [
      view("scale", {
        permissions: ["dashboard.full"], matches: u => hasPermission(u, "records.view"),
        query: scaleQuery(day, day),
      }),
      view("shift", {
        permissions: ["dashboard.shift"], matches: u => hasPermission(u, "records.view") && !hasPermission(u, "dashboard.full"),
        query: shiftFor(day, day),
      }),
    ];
    case "hauling": {
      const variant = (leadership: boolean) => view("hauling", {
        permissions: ["hauling.view"],
        matches: u => (u.role === "manager" || u.role === "top_manager") === leadership,
        query: combine([haulingQuery(leadership ? period : day)], data => GetHaulingDashboardResponse.parse(data)),
      });
      return [variant(false), variant(true)];
    }
    case "warehouse": return view("warehouse", {
      permissions: ["warehouse.view"], query: warehouseQuery({ ...period, page: 1 }),
    });
    default: return;
  }
}

// Only these exact read routes can add a projection to the session lookup.
// Invalid input and role-specific filters still go to the regular handlers.
export function dashboardSnapshot(req: Request, sid: string): SessionRead | [SessionRead, SessionRead] | undefined {
  if ((process.env.SEABREEZE_QUERY_SNAPSHOT ?? process.env.SEABREEZE_LOCAL_POOL) !== "1") return;
  switch (req.path) {
    case "/api/auth/me": return firstDashboard(req);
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
        query: shiftFor(dateFrom, dateTo),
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
