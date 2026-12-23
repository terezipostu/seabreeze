import { useQuery } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { templateIndex, type TemplateLists } from "./registration-template-search";
import { liveInterval } from "./live-updates";

function buildIndexes(lists?: TemplateLists) {
  return {
    plates: templateIndex([], lists?.plates ?? [], "plates"),
    makes: templateIndex([], lists?.makes ?? [], "makes"),
    senders: templateIndex([], lists?.senders ?? [], "senders"),
    receivers: templateIndex([], lists?.receivers ?? [], "receivers"),
    products: templateIndex([], lists?.products ?? [], "products"),
    projects: templateIndex([], lists?.projects ?? [], "projects"),
  };
}

// React Query retains an immutable response between visits. Keep its search
// indexes for the same lifetime; a changed catalogue gets fresh indexes.
const cachedIndexes = new WeakMap<TemplateLists, ReturnType<typeof buildIndexes>>();
export function operatorIndexes(lists?: TemplateLists) {
  if (!lists) return buildIndexes();
  const cached = cachedIndexes.get(lists);
  if (cached) return cached;
  const indexes = buildIndexes(lists);
  cachedIndexes.set(lists, indexes);
  return indexes;
}

export const registrationTemplatesKey = ["/api/registration-templates"] as const;
export const templateRead = {
  queryKey: registrationTemplatesKey,
  queryFn: ({ signal }: { signal: AbortSignal }) => customFetch<TemplateLists>(registrationTemplatesKey[0], { signal, responseType: "json", cache: "no-store" }),
  staleTime: 15_000,
};
export function useRegistrationTemplates(enabled: boolean) {
  return useQuery({
    ...templateRead,
    enabled,
    refetchOnReconnect: "always",
    refetchOnWindowFocus: true,
    refetchInterval: liveInterval(30_000),
  });
}
