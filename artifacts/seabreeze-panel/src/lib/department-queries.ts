import { onlineManager, type QueryClient } from "@tanstack/react-query";
import {
  customFetch, getDashboardSummary, getGetDashboardSummaryQueryKey,
  getGetHaulingDashboardQueryKey, getHaulingDashboard, getGetShiftSummaryQueryKey,
  getGetMeQueryKey, type AuthSession, type ShiftSummary,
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

/** The picker, a confirmed click and the mounted screen use the same key.
 * Restored views own their filters. Never trigger a refresh mutation here. */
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

// A visible picker overlaps the user's decision with at most two summary
// requests. Never poll in the background or speculate about saved filters.
export function prepareChoices(
  client: QueryClient, session: Pick<AuthSession, "permissions" | "user">,
  choices: Department[], visible: () => boolean,
) {
  const queue = [...new Set(choices)];
  let stopped = false;
  const allowed = new Set<string>(session.permissions);
  const can = (permission: string) => allowed.has(permission);
  const next = async () => {
    while (!stopped && queue.length && visible() && onlineManager.isOnline()) {
      const current = client.getQueryData<AuthSession>(getGetMeQueryKey());
      if (current !== session) return;
      const department = queue.shift()!;
      await startDashboardRead(client, department, session.user.role, can);
      // Leave already-started requests alone. A mounted observer can now own
      // them, and the normal query cache cancellation handles sign-out.
    }
  };
  void next();
  void next();
  return () => { stopped = true; };
}
