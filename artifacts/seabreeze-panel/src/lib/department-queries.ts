import { onlineManager, type QueryClient } from "@tanstack/react-query";
import {
  customFetch, getDashboardSummary, getGetDashboardSummaryQueryKey,
  getGetHaulingDashboardQueryKey, getHaulingDashboard, getGetShiftSummaryQueryKey,
  type ShiftSummary,
} from "@workspace/api-client-react";
import type { Department } from "./department";
import { bakuYmd } from "./baku-time";
import { isLeadershipRole } from "./leadership";

type Period = { dateFrom: string; dateTo: string };

export function shiftQuery(period: Period) {
  return {
    queryKey: [...getGetShiftSummaryQueryKey(), period],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      customFetch<ShiftSummary>("/api/dashboard/shift?" + new URLSearchParams(period), { signal }),
  };
}

export function overviewQuery<T>(params: string) {
  return {
    queryKey: ["/api/cargo/overview", params],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      customFetch<T>("/api/cargo/overview?" + params, { signal, responseType: "json" }),
  };
}

/** Called only on a confirmed click while the first dashboard module is loading.
 * The mounted page observes the same query, including normal live invalidation.
 * Hover and idle preloads never fetch data. Restored views own their filters. */
export function startDashboardRead(
  client: QueryClient, department: Department, role: string, can: (perm: string) => boolean,
) {
  if (!onlineManager.isOnline() || department === "transport") return;
  const today = bakuYmd();
  const dates = { dateFrom: today, dateTo: today };
  if (department === "scale" && can("records.view")) {
    if (can("dashboard.full")) {
      return client.prefetchQuery({
        queryKey: getGetDashboardSummaryQueryKey(dates),
        queryFn: ({ signal }) => getDashboardSummary(dates, { signal }),
      });
    }
    if (can("dashboard.shift")) return client.prefetchQuery(shiftQuery(dates));
  }
  if (department === "hauling" && can("hauling.view")) {
    const params = isLeadershipRole(role) ? dates : {};
    return client.prefetchQuery({
      queryKey: getGetHaulingDashboardQueryKey(params),
      queryFn: ({ signal }) => getHaulingDashboard(params, { signal }),
    });
  }
  if (department === "warehouse" && can("warehouse.view")) {
    const params = new URLSearchParams({ ...dates, page: "1" });
    return client.prefetchQuery(overviewQuery(params.toString()));
  }
  return undefined;
}
