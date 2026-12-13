import { QueryObserver, type QueryClient } from "@tanstack/react-query";
import { getGetCurrentNoticeQueryKey, getGetMetaQueryKey, getListOnSiteVehiclesQueryKey } from "@workspace/api-client-react";
import { navigationKey } from "./scale-navigation";

/**
 * A switch unmounts one sidebar before the next one subscribes. Keep a
 * passive subscriber for just the shared shell reads during that gap.
 * It never fetches, polls or renders. The mounted screens still own the
 * intervals and freshness. Explicit query cancellation still aborts fetch.
 */
export function retainShellReads(client: QueryClient, userId: number, role: string, tracksTrips: boolean) {
  const keys = [
    getGetCurrentNoticeQueryKey(),
    getGetMetaQueryKey(),
    [...navigationKey, userId, role],
    ...(tracksTrips ? [getListOnSiteVehiclesQueryKey()] : []),
  ];
  const release = keys.map(queryKey => {
    const existing = client.getQueryCache().find({ queryKey, exact: true });
    const passive = new QueryObserver(client, {
      ...existing?.options, queryKey, enabled: false, notifyOnChangeProps: [],
    });
    return passive.subscribe(() => {});
  });
  return () => { for (const unsubscribe of release) unsubscribe(); };
}
