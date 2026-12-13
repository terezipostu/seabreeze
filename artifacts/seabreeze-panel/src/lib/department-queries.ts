import { hashKey, onlineManager, type QueryClient } from "@tanstack/react-query";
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

// The picker, initial session and a confirmed click share the exact keys
// used by mounted screens. Saved filters have their own separate keys.
function dashboardRequest(department: Department, role: string, can: (perm: string) => boolean) {
  const today = bakuYmd();
  const dates = { dateFrom: today, dateTo: today };
  if (department === "scale" && can("records.view")) {
    if (can("dashboard.full")) {
      return {
        kind: "scale",
        queryKey: getGetDashboardSummaryQueryKey(dates),
        queryFn: ({ signal }: { signal: AbortSignal }) => getDashboardSummary(dates, { signal }),
      };
    }
    if (can("dashboard.shift")) return { kind: "shift", ...shiftQuery(dates) };
  }
  if (department === "hauling" && can("hauling.view")) {
    const params = isLeadershipRole(role) ? dates : {};
    return {
      kind: "hauling",
      queryKey: getGetHaulingDashboardQueryKey(params),
      queryFn: ({ signal }: { signal: AbortSignal }) => getHaulingDashboard(params, { signal }),
    };
  }
  if (department === "warehouse" && can("warehouse.view")) {
    const params = new URLSearchParams({ ...dates, page: "1" });
    return { kind: "warehouse", ...overviewQuery(params.toString()) };
  }
  return undefined;
}

export function startDashboardRead(
  client: QueryClient, department: Department, role: string, can: (perm: string) => boolean,
  onlyMissing = false,
) {
  if (!onlineManager.isOnline()) return;
  const request = dashboardRequest(department, role, can);
  if (!request || (onlyMissing && client.getQueryState(request.queryKey))) return;
  return client.prefetchQuery<unknown>({
    queryKey: request.queryKey, queryFn: request.queryFn,
    ...(onlyMissing ? { retry: false, meta: { idleDashboard: true } } : {}),
  });
}

export type FirstSession = AuthSession & {
  firstDashboard?: { kind: string; day: string; language: string; data: unknown };
};

// An offline session can mount a dashboard before the live account check
// finishes. Only its exact default key may wait for the same response.
export function landingKey(session: AuthSession | undefined, department: Department | null) {
  if (!department || !session) return;
  const view = dashboardRequest(department, session.user.role, p => session.permissions.includes(p));
  return view && hashKey(view.queryKey);
}

// Strip the extra field before React Query can persist /auth/me to IndexedDB.
// A normal screen read wins if it already started, including offline restores.
export function receiveSession(
  client: QueryClient, response: FirstSession, department: Department | null, language: string,
): AuthSession {
  const { firstDashboard: first, ...session } = response;
  if (!first || !department || first.day !== bakuYmd() || first.language !== language ||
      first.data == null || !onlineManager.isOnline()) return session;
  const saved = client.getQueryData<AuthSession>(getGetMeQueryKey());
  if (saved && (saved.user.id !== session.user.id || saved.user.role !== session.user.role ||
      landingKey(saved, department) !== landingKey(session, department))) return session;
  const view = dashboardRequest(department, session.user.role, p => session.permissions.includes(p));
  if (!view || view.kind !== first.kind) return session;
  const current = client.getQueryState(view.queryKey);
  if (!current || (current.status === "pending" && current.fetchStatus === "idle" && !current.isInvalidated)) {
    client.setQueryData(view.queryKey, first.data);
  }
  return session;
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

// A direct landing or a fast click can close the chooser before it has
// started every requested read. Fill only missing entries, serially. Never
// evict or refresh an existing view during idle time.
export function prepareFirstVisits(
  client: QueryClient, session: AuthSession, choices: Department[],
  visible: () => boolean, live: () => boolean,
) {
  const queue = [...new Set(choices)];
  const allowed = new Set(session.permissions);
  let stopped = false;
  let attempts = 0;
  let reads = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function schedule() {
    if (!stopped && queue.length && attempts < 20 && reads < 2) {
      timer = setTimeout(next, 300);
    }
  }
  function next() {
    if (stopped || !visible() || !onlineManager.isOnline()) return;
    const me = client.getQueryState<AuthSession>(getGetMeQueryKey());
    if (me?.data !== session || me.status !== "success") return;
    attempts++;
    if (!live() || me.isInvalidated || client.isFetching() || client.isMutating()) {
      schedule();
      return;
    }
    while (queue.length) {
      const task = startDashboardRead(client, queue.shift()!, session.user.role, p => allowed.has(p), true);
      if (task) {
        reads++;
        void task.then(schedule);
        return;
      }
    }
  }
  schedule();
  return () => { stopped = true; clearTimeout(timer); };
}
