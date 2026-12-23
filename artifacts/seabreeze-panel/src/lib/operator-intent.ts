import { onlineManager, type QueryClient } from "@tanstack/react-query";
import {
  getListRecordsQueryKey, listRecords, getListCompaniesQueryKey, listCompanies,
  getListProjectsQueryKey, listProjects,
  getGetScaleReportQueryKey, getScaleReport, getGetDailyDigestQueryKey, getDailyDigest,
} from "@workspace/api-client-react";
import { periodRange, type DayRange, type PeriodKey } from "@/dasinma/period-selection";
import { scaleDashboardRequest } from "./department-queries";
import { isLive } from "./live-updates";
import { canPrepareRead } from "./entry-hint";
import { templateRead } from "./registration-templates";

type Intent = {
  activated: boolean;
  can: (permission: string) => boolean;
  role: string;
  views: ReadonlyMap<string, unknown> | null;
};

// Match useDashboardPeriod, including a custom selection in reverse order.
// Do not prefetch today's data when returning to a different saved period.
function homeDates(views: Intent["views"]) {
  const key = views?.get(import.meta.env.BASE_URL + ":key") as PeriodKey | undefined;
  const range = key === "custom"
    ? views?.get(import.meta.env.BASE_URL + ":custom") as DayRange | undefined
    : periodRange(key ?? "today");
  if (!range) return;
  return range.from <= range.to ? { dateFrom: range.from, dateTo: range.to }
    : { dateFrom: range.to, dateTo: range.from };
}

// Speculative reads share keys, cancellation, permissions and live invalidation
// with the destination. Never request a default list over a saved filter.
export function warmOperatorRoute(
  client: QueryClient, path: string, search: boolean,
  { activated, can, role, views }: Intent,
) {
  if (!onlineManager.isOnline() || !canPrepareRead() || client.isMutating()) return;
  const warm = (queryKey: readonly unknown[], read: (signal: AbortSignal) => Promise<unknown>, staleTime?: number) => {
    const q = client.getQueryCache().find({ queryKey, exact: true });
    if (q && (q.isActive() || q.state.fetchStatus !== "idle" ||
       (!q.state.isInvalidated && Date.now() - Math.max(q.state.errorUpdatedAt, q.state.dataUpdatedAt) < 2500))) return;
    void client.prefetchQuery({
      queryKey, queryFn: ({ signal }) => read(signal), retry: false,
      ...(staleTime == null ? {} : { staleTime }),
    });
  };
  if (path === "/records" && !search) {
    const params = { page: 1, pageSize: 50 };
    warm(getListRecordsQueryKey(params), signal => listRecords(params, { signal, priority: "low" }));
  } else if (path === "/records/new" && (can("records.create.scale") || can("records.create.other"))) {
    const canLookup = can("catalogs.lookup") || can("catalogs.view");
    if (role === "op_1c" || role === "op_excel") {
      warm(templateRead.queryKey, signal => templateRead.queryFn({ signal }), templateRead.staleTime);
    } else if (canLookup) {
      warm(getListCompaniesQueryKey(), signal => listCompanies(undefined, { signal, priority: "low" }), 60_000);
    }
    if (canLookup) warm(getListProjectsQueryKey(), signal => listProjects(undefined, { signal, priority: "low" }), 60_000);
  } else if (activated && !search) {
    // Only overlap code and dashboard/report requests on a deliberate
    // activation. A hover, focus or saved report filter never starts one.
    if (path === "/") {
      const dates = homeDates(views);
      const request = dates && scaleDashboardRequest(role, can, dates);
      if (request) warm(request.queryKey, signal => request.queryFn({ signal }));
    } else if (can("dashboard.full") && isLive()) {
      // Without the stream, reports always refetch on mount.
      if (path === "/reports") {
        const { from, to } = periodRange("month");
        const params = { kind: "period", dateFrom: from, dateTo: to, groupBy: "day", page: 1, pageSize: 50 } as const;
        warm(getGetScaleReportQueryKey(params), signal => getScaleReport(params, { signal, priority: "low" }));
      } else if (path === "/daily") {
        const params = { scope: "scale" } as const;
        warm(getGetDailyDigestQueryKey(params), signal => getDailyDigest(params, { signal, priority: "low" }));
      }
    }
  }
}
