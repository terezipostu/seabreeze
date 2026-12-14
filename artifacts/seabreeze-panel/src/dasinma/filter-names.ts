import type { HaulingFiltersNamesById } from "@workspace/api-client-react";

type NamedSelections = Record<keyof HaulingFiltersNamesById, string[]>;

/** Keep a selection tied to the ADS ID it had when picked. Never infer an ID
 * from a similar spelling or choose between two IDs with the same name. */
export function followRenames<T extends NamedSelections>(
  state: T, previous?: HaulingFiltersNamesById, current?: HaulingFiltersNamesById,
): T {
  if (!previous || !current || previous === current) return state;
  let result = state;
  for (const field of ["point", "project", "transportType"] as const) {
    if (!state[field].length || previous[field] === current[field]) continue;
    const ids = new Map<string, string | null>();
    for (const [id, name] of Object.entries(previous[field])) {
      ids.set(name, ids.has(name) ? null : id);
    }
    const labels = state[field].map(name => {
      const id = ids.get(name);
      return id && Object.hasOwn(current[field], id) ? current[field][id] : name;
    });
    if (labels.some((name, i) => name !== state[field][i])) {
      result = { ...result, [field]: [...new Set(labels)] };
    }
  }
  return result;
}
