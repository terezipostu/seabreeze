import { getGetMetaQueryKey, useGetMeta, type Meta } from "@workspace/api-client-react";
import { getLang, tk } from "@/i18n";

export function useMeta() {
  return useGetMeta({
    query: { queryKey: getGetMetaQueryKey(), staleTime: Infinity, gcTime: Infinity },
  });
}

function pick(list: { key: string; label: string }[] | undefined, key: string | null | undefined) {
  if (!key) return undefined;
  return list?.find((x) => x.key === key)?.label;
}

export function useLabels() {
  const { data: meta } = useMeta();
  return makeLabels(meta);
}

/**
 * The names come from the server together with the field rules. An answer
 * worded in another language (kept on this computer, or still on its way when
 * the language was changed) is not shown: the panel's own dictionary has the
 * same names, so the screen is in one language from the first moment.
 */
function inShownLanguage(meta: Meta | undefined): Meta | undefined {
  const language: unknown = (meta as { language?: unknown } | undefined)?.language;
  return (language ?? "az") === getLang() ? meta : undefined;
}

export function makeLabels(source: Meta | undefined) {
  const meta = inShownLanguage(source);
  return {
    meta: source,
    op: (k?: string | null) => pick(meta?.operationTypes, k) ?? tk("op", k),
    dir: (k?: string | null) => pick(meta?.directions, k) ?? tk("dir", k),
    unit: (k?: string | null) => pick(meta?.units, k) ?? tk("unit", k),
    status: (k?: string | null) => pick(meta?.statuses, k) ?? tk("st", k),
    ws: (k?: string | null) => pick(meta?.weightSources, k) ?? tk("ws", k),
    role: (k?: string | null) => pick(meta?.roles, k) ?? tk("role", k),
    // History rows also name things that are not form fields (readings, receipt №, …).
    // Field names have no copy in the dictionary: until the answer in the shown language arrives they stay as they came.
    field: (k?: string | null) => pick(source?.recordFields, k) ?? pick(source?.historyFields, k) ?? (k || "—"),
  };
}

export const OP_TYPES_SELECTABLE = [
  "scale",
  "invoice",
  "scale_receipt",
  "act",
  "machinery",
  "customs",
  "entry_decl",
  "release_act",
] as const;

export const UNITS = ["kg", "ton", "m3", "pcs", "pallet", "sack", "m", "m2", "l", "set", "roll", "pack"] as const;
/** In the order the role list of «İstifadəçilər» shows them; «Anbar müdiri» (v2.6) opens the Mərkəzi Anbar department only. */
// 25.11.2026: «Mərkəzi Anbar Müdiri» and «Mərkəzi Anbardar» are retired (not offered); the Mərkəzi anbar staff roles are added.
export const ROLES = ["super_admin", "admin", "op_excel", "op_1c", "manager", "top_manager", "project_manager", "site_chief", "site_storekeeper", "chief_storekeeper", "material_coordinator", "warehouse_inspector", "work_executor", "storekeeper_assistant"] as const;
/** The three roles of the field hierarchy: each is tied to one bot number and opens only «Mənim müraciətlərim». */
export const FIELD_ROLES = ["project_manager", "site_chief", "site_storekeeper"] as const;
/** The bot number kind each of them must be linked to. */
export const FIELD_ROLE_KIND = { project_manager: "project_lead", site_chief: "field_chief", site_storekeeper: "storekeeper" } as const;
