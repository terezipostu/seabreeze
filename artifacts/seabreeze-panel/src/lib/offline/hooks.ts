import { useMemo, useSyncExternalStore } from "react";
import {
  getListCompaniesQueryKey, getListDriversQueryKey, getListProductsQueryKey, getListProjectsQueryKey,
  useListCompanies, useListDrivers, useListProducts, useListProjects,
} from "@workspace/api-client-react";
import { buildTrips, type LocalTrip } from "./local-trip";
import { offline, type OfflineState } from "./runtime";
import type { OfflineOp } from "./types";

// Queue and receipt-number changes should not redraw the entire signed-in panel.
const readOnline = () => offline.getState().online;
export function useOnline() {
  return useSyncExternalStore(offline.subscribe, readOnline);
}

export function useOffline(): OfflineState {
  return useSyncExternalStore(offline.subscribe, offline.getState);
}

const readOps = () => offline.getState().ops;

// Only the operation states and record identities affect shell counters.
// Detail screens still resolve local names through useLocalTrips below.
const indicators = new WeakMap<readonly OfflineOp[], LocalTrip[]>();
const noOps: readonly OfflineOp[] = [];
export function useTripIndicators(enabled = true): LocalTrip[] {
  const ops = useSyncExternalStore(offline.subscribe, enabled ? readOps : () => noOps);
  return useMemo(() => {
    const existing = indicators.get(ops);
    if (existing) return existing;
    const trips = buildTrips(ops, {});
    indicators.set(ops, trips);
    return trips;
  }, [ops]);
}

/**
 * The trips that have something kept on this computer. The lists are only
 * needed to spell the names of a record made here the way the server will, so
 * they are asked for only when there is such a record.
 */
export function useLocalTrips(): LocalTrip[] {
  const ops = useSyncExternalStore(offline.subscribe, readOps);
  const enabled = ops.some((o) => o.kind === "record");
  const companies = useListCompanies(undefined, { query: { queryKey: getListCompaniesQueryKey(), enabled, staleTime: 60_000 } });
  const projects = useListProjects(undefined, { query: { queryKey: getListProjectsQueryKey(), enabled, staleTime: 60_000 } });
  const products = useListProducts(undefined, { query: { queryKey: getListProductsQueryKey(), enabled, staleTime: 60_000 } });
  const drivers = useListDrivers(undefined, { query: { queryKey: getListDriversQueryKey(), enabled, staleTime: 60_000 } });
  return useMemo(
    () => buildTrips(ops, { companies: companies.data, projects: projects.data, products: products.data, drivers: drivers.data }),
    [ops, companies.data, projects.data, products.data, drivers.data],
  );
}

export type Waiting = {
  /** Not sent yet. */
  pending: number;
};

/** How many of the operations kept here still need something — the signed-in user's own, and everybody's. */
export function countWaiting(ops: readonly OfflineOp[], userId: number): { mine: Waiting; others: Waiting } {
  const mine: Waiting = { pending: 0 };
  const others: Waiting = { pending: 0 };
  for (const op of ops) {
    if (op.state !== "pending") continue;
    (op.userId === userId ? mine : others).pending++;
  }
  return { mine, others };
}
