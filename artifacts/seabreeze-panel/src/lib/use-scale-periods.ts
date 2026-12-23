import { useEffect } from "react";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { getGetMeQueryKey, type AuthSession } from "@workspace/api-client-react";
import { periodRange } from "@/dasinma/period-selection";
import { canPrepareRead } from "./entry-hint";
import { isLive, periodOwner } from "./live-updates";
import { scaleDashboardRequest } from "./department-queries";

// Only after the visible dashboard is ready. Sequential reads share the picker
// keys, so a click can claim the in-flight request. Never warm on every update.
export function useWarmScalePeriods(session: AuthSession) {
  const client = useQueryClient();
  const { id, role } = session.user;
  useEffect(() => {
    if (!canPrepareRead()) return;
    const deadline = Date.now() + 8_000;
    const periods = ["month", "year"] as const;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const stop = () => { stopped = true; clearTimeout(timer); };
    const schedule = (i: number, delay: number) => {
      if (!stopped && i < periods.length) timer = setTimeout(() => prepare(i), delay);
    };
    function prepare(i: number) {
      if (stopped || Date.now() >= deadline || !onlineManager.isOnline() || !canPrepareRead()) return;
      const auth = client.getQueryState<AuthSession>(getGetMeQueryKey());
      if (!auth?.data || auth.data.user.id !== id || auth.data.user.role !== role || auth.status !== "success") return;
      if (!isLive() || auth.isInvalidated || client.isMutating() ||
          client.isFetching({ predicate: q => !q.meta?.departmentBadge })) return schedule(i, 200);
      const { from, to } = periodRange(periods[i]);
      const { permissions } = auth.data;
      const view = scaleDashboardRequest(role, p => permissions.includes(p), { dateFrom: from, dateTo: to });
      if (!view) return;
      const cache = client.getQueryCache();
      const active = cache.find({ queryKey: [view.queryKey[0]], type: "active", exact: false });
      if (!active || active.state.status !== "success" || active.state.isInvalidated) return;
      if (cache.find({ queryKey: view.queryKey, exact: true })) return schedule(i + 1, 50);
      void client.prefetchQuery<unknown>({
        queryKey: view.queryKey, queryFn: view.queryFn, retry: false, meta: { idleDashboard: true, warmPeriod: periodOwner(auth.data) },
      }).then(() => schedule(i + 1, 80));
    }
    schedule(0, 300);
    document.addEventListener("visibilitychange", stop);
    return () => { stop(); document.removeEventListener("visibilitychange", stop); };
  }, [client, id, role]);
}
