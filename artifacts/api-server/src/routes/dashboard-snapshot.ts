import { constructionQuery, constructionRole } from "../lib/construction-dashboard";
import { haulingFilterParams } from "../lib/hauling/filter-values";
import type { Request } from "express";
import { and, or, sql } from "drizzle-orm";
import { pool, sessionsTable } from "@workspace/db";
import {
  GetDashboardSummaryQueryParams, GetHaulingDashboardQueryParams,
  GetHaulingDashboardResponse, ListCargoQueryParams,
} from "@workspace/api-zod";
import { sessionAccountMatches, type SessionRead } from "../lib/auth";
import { combine } from "../lib/summary-query";
import { preparingTopic } from "../lib/shared-read";
import { periodOf } from "../lib/record-measures";
import { bakuDayEnd, bakuDayStart, bakuDateString, dateProblem } from "../lib/time";
import { isConfigured, sourceStateQuery } from "../lib/hauling/sync";
import { haulingQuery, pointShiftActivityQuery, pointShiftReceiptsQuery } from "../lib/hauling/queries";
import { mergesLeadershipActs } from "../lib/bot-records";
import { warehouseQuery } from "../lib/cargo";
import { navigationQuery, scaleQuery, shiftQuery } from "./dashboard";
import { haulingPeriod, mayReadPointReceipts, pointReceiptParams } from "./hauling";
import { driversQuery, vehiclesQuery } from "./fleet";
import { companiesQuery, productsQuery, projectsQuery } from "./catalogs";
import { onSiteQuery } from "./records";
import { matchReviewCountQuery } from "../lib/hauling/operations/reviews";
import { recordDetailQuery } from "../lib/record-detail";
import { recordScope } from "../lib/records";
import { FLEET_LOOKUP, hasPermission, ROLE_PERMISSIONS, visibleOperationTypes } from "../lib/permissions";
import { localize } from "../lib/i18n/response";

function sessionRecordScope() {
  // Unrestricted accounts share the first predicate. Reuse each restricted
  // role's normal row scope, even if a new operator role is introduced.
  const restricted = (Object.keys(ROLE_PERMISSIONS) as (keyof typeof ROLE_PERMISSIONS)[])
    .filter(role => visibleOperationTypes(role)?.length);
  return or(
    sessionAccountMatches(u => visibleOperationTypes(u.role) === null),
    ...restricted.map(role => and(sessionAccountMatches(u => u.role === role), recordScope({ role }))),
  );
}

function shiftFor(dateFrom: string, dateTo: string) {
  return shiftQuery(sql`${sessionsTable.userId}`, bakuDayStart(dateFrom), bakuDayEnd(dateTo), `${dateFrom} — ${dateTo}`, true);
}

// The browser can only request a department. Dates, scope and applicable
// variants come from the server. No arbitrary URL or filters are executed.
function firstDashboard(req: Request): SessionRead[] | undefined {
  // Checking the session is on the critical path of every initial visit.
  // Keep large aggregates out of its SQL plan, even for remembered sessions.
  // The selected screen will issue its normal authorized read afterwards.
  if (process.env.SEABREEZE_SESSION_DASHBOARD !== "1") return;
  const hint = req.get("X-SB-Start");
  const version = req.get("X-SB-Overview");
  if ((version !== "1" && version !== "2") || pool.waitingCount ||
      (process.env.SEABREEZE_ENTRY_READS ?? process.env.SEABREEZE_LOCAL_POOL) !== "1") return;
  const day = bakuDateString(new Date());
  const period = { dateFrom: day, dateTo: day };
  const view = (kind: "scale" | "construction" | "shift" | "hauling" | "warehouse-all", plan: SessionRead): SessionRead => {
    const route = { construction: "/dashboard/construction", scale: "/dashboard/summary", shift: "/dashboard/shift", hauling: "/hauling/dashboard", "warehouse-all": "/cargo/overview" }[kind];
    return {
      ...plan,
      query: combine([plan.query], result => ({
        kind, day, language: req.lang,
        data: localize(result, req.lang ?? "az", `GET ${route}`, 200),
      })),
    };
  };
  const scale = () => [
    view("scale", {
      permissions: ["dashboard.full"], matches: u => !constructionRole(u) && hasPermission(u, "records.view"),
      query: scaleQuery(day, day),
    }),
    view("construction", {
      permissions: ["dashboard.full"], matches: u => constructionRole(u) && hasPermission(u, "records.view"),
      query: constructionQuery(day, day),
    }),
    view("shift", {
      permissions: ["dashboard.shift"], matches: u => hasPermission(u, "records.view") && !hasPermission(u, "dashboard.full"),
      query: shiftFor(day, day),
    }),
  ];
  const hauling = () => [false, true].map(leadership => view("hauling", {
    permissions: ["hauling.view"],
    matches: u => (u.role === "manager" || u.role === "top_manager") === leadership,
    query: combine([haulingQuery(leadership ? period : day)], data => GetHaulingDashboardResponse.parse(data)),
  }));
  const warehouse = () => [view("warehouse-all", {
    permissions: ["warehouse.view"], query: warehouseQuery({ page: 1 }, sessionAccountMatches(u => mergesLeadershipActs(u.role))),
  })];

  // A local first visit may include the other default views in the same
  // statement. The variants per department are mutually exclusive.
  // Keep ordinary restores and busy servers on the single-view path.
  const choices = version === "2" && process.env.SEABREEZE_SESSION_CHOICES === "1" &&
    pool.totalCount - pool.idleCount < 6;
  if (choices && (hint === "scale" || hint === "hauling" || hint === "warehouse" ||
      hint === "transport" || hint === "picker")) {
    return [...scale(), ...hauling(), ...warehouse()];
  }
  switch (hint) {
    case "scale": return scale();
    case "hauling": return hauling();
    case "warehouse": return warehouse();
    default: return;
  }
}

// Only these exact read routes can add a projection to the session lookup.
// Invalid input and role-specific filters still go to the regular handlers.
export function dashboardSnapshot(req: Request, sid: string): SessionRead | SessionRead[] | undefined {
  if ((process.env.SEABREEZE_QUERY_SNAPSHOT ?? process.env.SEABREEZE_LOCAL_POOL) !== "1") return;
  const detail = /^\/api\/records\/([1-9]\d{0,9})$/.exec(req.path);
  if (detail && Number(detail[1]) <= 2147483647) {
    return {
      permissions: ["records.view"],
      query: recordDetailQuery(Number(detail[1]), sessionRecordScope(), p => sessionAccountMatches(u => hasPermission(u, p))),
    };
  }
  switch (req.path) {
    case "/api/auth/me": return firstDashboard(req);
    case "/api/vehicles":
    case "/api/drivers": {
      const query = req.path === "/api/vehicles" ? vehiclesQuery(req.query) : driversQuery(req.query);
      return query && { permissions: req.path === "/api/drivers" ? FLEET_LOOKUP : ["vehicles.view"], query };
    }
    case "/api/companies":
    case "/api/projects":
    case "/api/products": {
      const prepare = req.path === "/api/companies" ? companiesQuery :
        req.path === "/api/projects" ? projectsQuery : productsQuery;
      const query = prepare(req.query);
      return query && { permissions: ["catalogs.lookup", "catalogs.view"], query };
    }
    case "/api/dashboard/navigation": return {
      permissions: ["records.view"],
      query: navigationQuery(sql`${sessionsTable.userId}`, p => sessionAccountMatches(u => hasPermission(u, p))),
    };
    case "/api/records/on-site": {
      return { permissions: ["records.view"], query: onSiteQuery(sessionRecordScope()) };
    }
    case "/api/hauling/status":
      return isConfigured() ? { permissions: ["hauling.view"], query: sourceStateQuery() } : undefined;
    case "/api/hauling/match-reviews/count": return {
      permissions: ["hauling.manage"], query: matchReviewCountQuery(),
    };
    case "/api/dashboard/construction": {
      if (preparingTopic(sid, "construction")) return;
      const q = GetDashboardSummaryQueryParams.safeParse(req.query);
      if (!q.success || dateProblem(q.data)) return;
      const { dateFrom, dateTo } = periodOf(q.data, new Date());
      // Coalesce identical multi-day reads in the route after authentication,
      // instead of embedding every large aggregate in a session statement.
      if (dateFrom !== dateTo) return;
      return {
        permissions: ["dashboard.full"], matches: u => constructionRole(u) && hasPermission(u, "records.view"),
        query: constructionQuery(dateFrom, dateTo),
      };
    }
    case "/api/dashboard/summary":
    case "/api/dashboard/shift": {
      const shift = req.path.endsWith("/shift");
      if (preparingTopic(sid, shift ? "shift" : "dashboard")) return;
      const q = GetDashboardSummaryQueryParams.safeParse(req.query);
      if (!q.success || dateProblem(q.data)) return;
      const { dateFrom, dateTo } = periodOf(q.data, new Date());
      if (!shift) {
        if (dateFrom !== dateTo) return;
        return { permissions: ["dashboard.full"], query: scaleQuery(dateFrom, dateTo, req.query.projection === "panel") };
      }
      if (!q.data.date && !q.data.dateFrom && !q.data.dateTo) return;
      // Correlate every count and row with the session in this same statement.
      return {
        permissions: ["dashboard.shift", "dashboard.full"],
        query: shiftFor(dateFrom, dateTo),
      };
    }
    case "/api/hauling/point-shift-activity": {
      const q = GetHaulingDashboardQueryParams.safeParse(haulingFilterParams(req.query));
      if (!q.success || dateProblem(q.data)) return;
      return { permissions: ["hauling.view"], query: pointShiftActivityQuery(q.data.dateFrom, q.data.dateTo, new Date(), q.data.dateRanges) };
    }
    case "/api/hauling/point-shift-receipts": {
      const params = pointReceiptParams(req.query);
      if (typeof params === "string") return;
      return {
        permissions: ["hauling.view"], matches: mayReadPointReceipts,
        query: pointShiftReceiptsQuery(params.filter, params.page, params.pageSize),
      };
    }
    case "/api/hauling/dashboard": {
      if (preparingTopic(sid, "hauling")) return;
      const q = GetHaulingDashboardQueryParams.safeParse(haulingFilterParams(req.query));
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
      return { permissions: ["warehouse.view"], query: warehouseQuery(q.data, sessionAccountMatches(u => mergesLeadershipActs(u.role))) };
    }
    default: return;
  }
}
