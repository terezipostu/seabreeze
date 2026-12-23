import { onlineManager, type QueryClient } from "@tanstack/react-query";
import {
  getListRecordsQueryKey, listRecords, getListCompaniesQueryKey, listCompanies,
  getListProjectsQueryKey, listProjects,
} from "@workspace/api-client-react";
import { canPrepareRead } from "./entry-hint";
import { templateRead } from "./registration-templates";

// Speculative reads share keys, cancellation, permissions and live invalidation
// with the destination. Never request a default list over a saved filter.
export function warmOperatorRoute(
  client: QueryClient, path: string, search: boolean,
  canCreate: boolean, canLookup: boolean, role: string,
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
  } else if (path === "/records/new" && canCreate) {
    if (role === "op_1c" || role === "op_excel") {
      warm(templateRead.queryKey, signal => templateRead.queryFn({ signal }), templateRead.staleTime);
    } else if (canLookup) {
      warm(getListCompaniesQueryKey(), signal => listCompanies(undefined, { signal, priority: "low" }), 60_000);
    }
    if (canLookup) warm(getListProjectsQueryKey(), signal => listProjects(undefined, { signal, priority: "low" }), 60_000);
  }
}
