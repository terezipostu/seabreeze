import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { customFetch, getListCompaniesQueryKey, useListCompanies } from "@workspace/api-client-react";
import { useAuth } from "../auth";
import { templateIndex } from "../registration-template-search";

type Company = { id: number; name: string };

/** Share the record form's existing cache, including its offline copy. Only
 * request the compact directory when the standard list may be truncated.
 * Both queries are invalidated together after a catalogue change. */
export function useCompanyNames(enabled = true) {
  const { canAny } = useAuth();
  const allowed = enabled && canAny("catalogs.lookup", "catalogs.view");
  const key = getListCompaniesQueryKey();
  const list = useListCompanies(undefined, { query: { queryKey: key, enabled: allowed, staleTime: 60_000 } });
  const truncated = (list.data?.length ?? 0) >= 1000;
  const all = useQuery({
    queryKey: [...key, "writing-names"],
    queryFn: ({ signal }) => customFetch<Company[]>("/api/companies/writing-names", { signal, responseType: "json" }),
    enabled: allowed && truncated,
    staleTime: 60_000,
    retry: false,
  });
  return useMemo(() => {
    const rows = !allowed ? [] : truncated && all.data ? all.data : (list.data ?? []).filter(c => c.isActive);
    const names = rows.map(c => c.name);
    return { rows, names, index: templateIndex(names, [], "senders") };
  }, [allowed, list.data, truncated, all.data]);
}
