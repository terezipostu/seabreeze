import { useQuery } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import type { TemplateLists } from "./registration-template-search";
export const registrationTemplatesKey = ["/api/registration-templates"] as const;
export function useRegistrationTemplates(enabled: boolean) {
  return useQuery({
    queryKey: registrationTemplatesKey,
    queryFn: ({ signal }) => customFetch<TemplateLists>(registrationTemplatesKey[0], { signal, responseType: "json" }),
    enabled,
    staleTime: 60_000,
  });
}
