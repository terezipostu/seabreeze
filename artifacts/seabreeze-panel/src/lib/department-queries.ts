import { hashKey, onlineManager, type QueryClient } from "@tanstack/react-query";
import {
  customFetch, getDashboardSummary, getGetDashboardSummaryQueryKey,
  getGetHaulingDashboardQueryKey, getHaulingDashboard, getGetShiftSummaryQueryKey,
  getGetMeQueryKey, type AuthSession, type ShiftSummary,
} from "@workspace/api-client-react";
import type { ConstructionGroup } from "@workspace/scale";
import type { Department } from "./department";
import { bakuYmd } from "./baku-time";
import { isLeadershipRole } from "./leadership";

type Period = { dateFrom: string; dateTo: string };

export function constructionQuery(period: Period) {
  return {
    queryKey: ["/api/dashboard/construction", period],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      customFetch<{ rows: ConstructionGroup[] }>("/api/dashboard/construction?" + new URLSearchParams(period), { signal }),
  };
}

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

export function scaleDashboardRequest(role: string, can: (perm: string) => boolean, dates: Period) {
  if (can("records.view")) {
    if (can("dashboard.full")) {
      if (isLeadershipRole(role)) return { kind: "construction", ...constructionQuery(dates) };
      const params = { ...dates, projection: "panel" } as const;
      return {
        kind: "scale",
        queryKey: getGetDashboardSummaryQueryKey(dates),
        queryFn: ({ signal }: { signal: AbortSignal }) => getDashboardSummary(params, { signal }),
      };
    }
    if (can("dashboard.shift")) return { kind: "shift", ...shiftQuery(dates) };
  }
  return undefined;
}

// The picker, initial session and a confirmed click share the exact keys
// used by mounted screens. Saved filters have their own separate keys.
function dashboardRequest(department: Department, role: string, can: (perm: string) => boolean) {
  const today = bakuYmd();
  const dates = { dateFrom: today, dateTo: today };
  if (department === "scale") return scaleDashboardRequest(role, can, dates);
  if (department === "hauling" && can("hauling.view")) {
    const params = isLeadershipRole(role) ? dates : {};
    return {
      kind: "hauling",
      queryKey: getGetHaulingDashboardQueryKey(params),
      queryFn: ({ signal }: { signal: AbortSignal }) => getHaulingDashboard(params, { signal }),
    };
  }
  if (department === "warehouse" && can("warehouse.view")) {
    // A previous server may still send today's snapshot during a rolling update.
    return { kind: "warehouse-all", ...overviewQuery("page=1") };
  }
  return undefined;
}

export function startDashboardRead(
  client: QueryClient, department: Department, role: string, can: (perm: string) => boolean,
  previewSession?: AuthSession,
) {
  if (!onlineManager.isOnline()) return;
  const request = dashboardRequest(department, role, can);
  if (!request) return;
  const existing = client.getQueryCache().find({ queryKey: request.queryKey, exact: true });
  if (existing && (existing.getObserversCount() || existing.state.fetchStatus !== "idle")) return;
  if (previewSession) {
    const current = client.getQueryState<AuthSession>(getGetMeQueryKey());
    if (current?.data !== previewSession || current.status !== "success" ||
        current.isInvalidated || current.fetchStatus !== "idle") return;
  }
  return client.prefetchQuery<unknown>({
    queryKey: request.queryKey, queryFn: request.queryFn,
    ...(previewSession ? { retry: false, meta: { idleDashboard: true } } : {}),
  });
}

type InitialView = { kind: string; day: string; language: string; data: unknown };
export type FirstSession = AuthSession & {
  firstDashboard?: InitialView;
  dashboardChoices?: InitialView[];
};

// An offline session can mount a dashboard before the live account check
// finishes. Only its exact default key may wait for the same response.
export function landingKey(session: AuthSession | undefined, department: Department | null) {
  if (!department || !session) return;
  const view = dashboardRequest(department, session.user.role, p => session.permissions.includes(p));
  return view && hashKey(view.queryKey);
}

// Strip both optional fields before /auth/me can reach IndexedDB. Only
// seed the exact keys the live account can open, never a saved filter.
export function receiveSession(
  client: QueryClient, response: FirstSession, department: Department | "picker" | null, language: string,
): AuthSession {
  const { firstDashboard, dashboardChoices, ...session } = response;
  if (!department || !onlineManager.isOnline() || (!firstDashboard && !dashboardChoices)) return session;
  const saved = client.getQueryData<AuthSession>(getGetMeQueryKey());
  if (saved && (saved.user.id !== session.user.id || saved.user.role !== session.user.role)) return session;
  const today = bakuYmd();
  for (const target of ["scale", "hauling", "warehouse"] as const) {
    const view = dashboardRequest(target, session.user.role, p => session.permissions.includes(p));
    if (!view || (saved && landingKey(saved, target) !== hashKey(view.queryKey))) continue;
    const snapshot = dashboardChoices?.find(item => item.kind === view.kind) ??
      (department === target ? firstDashboard : undefined);
    if (!snapshot || view.kind !== snapshot.kind || snapshot.day !== today ||
        snapshot.language !== language || snapshot.data == null) continue;
    const current = client.getQueryState(view.queryKey);
    if (department === target) {
      if (!current || (current.status === "pending" && current.fetchStatus === "idle" && !current.isInvalidated)) {
        client.setQueryData(view.queryKey, snapshot.data);
      }
    } else if (!current) {
      // Match the idle scheduler: live changes drop an unused result.
      // A snapshot from before the live stream is only useful briefly.
      // If the page never mounts, drop it at the ordinary freshness limit.
      const options = client.defaultQueryOptions({
        queryKey: view.queryKey, gcTime: 2_000, meta: { idleDashboard: true, landingChoice: true },
      });
      client.getQueryCache().build(client, options).setData(snapshot.data);
    }
  }
  return session;
}
