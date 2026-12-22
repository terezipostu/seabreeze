import { useQuery } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { templateIndex, type TemplateLists } from "./registration-template-search";
import { liveInterval } from "./live-updates";

export function operatorIndexes(lists?: TemplateLists) {
  return {
    plates: templateIndex([], lists?.plates ?? [], "plates"),
    makes: templateIndex([], lists?.makes ?? [], "makes"),
    senders: templateIndex([], lists?.senders ?? [], "senders"),
    receivers: templateIndex([], lists?.receivers ?? [], "receivers"),
    products: templateIndex([], lists?.products ?? [], "products"),
    projects: templateIndex([], lists?.projects ?? [], "projects"),
  };
}

export const registrationTemplatesKey = ["/api/registration-templates"] as const;
export function useRegistrationTemplates(enabled: boolean) {
  return useQuery({
    queryKey: registrationTemplatesKey,
    queryFn: ({ signal }) => customFetch<TemplateLists>(registrationTemplatesKey[0], { signal, responseType: "json", cache: "no-store" }),
    enabled,
    staleTime: 15_000,
    refetchOnReconnect: "always",
    refetchOnWindowFocus: true,
    refetchInterval: liveInterval(30_000),
  });
}
