import { useEffect } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { getGetRecordQueryOptions, useGetRecord, type RecordDetail, type TripRecord } from "@workspace/api-client-react";

// Only a click or a successful save starts a read. If it finishes before
// the route mounts, reuse that exact result once. Invalidation, a new
// response or clearing the client replaces the state object automatically.
const arrivals = new WeakSet<object>();

// A successful create can return the complete authorized card. A queued
// receipt, a duplicate delivery or an older API still needs the ordinary GET.
function isDetail(row: TripRecord | undefined, id: number): row is RecordDetail {
  return row?.id === id && row.version === 1 && "history" in row && Array.isArray(row.history)
    && "readings" in row && Array.isArray(row.readings) && "receiptPrints" in row && Array.isArray(row.receiptPrints)
    && "correctionRequests" in row && Array.isArray(row.correctionRequests) && "cargo" in row && "source" in row;
}

export async function prepareRecord(client: QueryClient, id: number, created?: TripRecord) {
  const options = getGetRecordQueryOptions(id);
  if (isDetail(created, id) && !client.getQueryState(options.queryKey)) {
    client.setQueryData(options.queryKey, created);
  } else {
    await client.prefetchQuery({ ...options, retry: false });
  }
  const query = client.getQueryCache().find({ queryKey: options.queryKey });
  if (query && !query.getObserversCount() && query.state.status === "success")
    arrivals.add(query.state);
}

export function useOpenedRecord(id: number) {
  const client = useQueryClient();
  const { queryKey } = getGetRecordQueryOptions(id);
  const state = client.getQueryState(queryKey);
  const arrived = state && arrivals.has(state) && !state.isInvalidated && Date.now() - state.dataUpdatedAt < 1000;
  useEffect(() => {
    if (state) arrivals.delete(state);
  }, [state]);
  return useGetRecord(id, { query: { enabled: !!id, queryKey, refetchOnMount: !arrived } });
}
