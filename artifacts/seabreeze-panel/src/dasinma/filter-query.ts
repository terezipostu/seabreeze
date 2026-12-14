/** Match the API client's repeated query keys, including names containing commas. */
export function buildQuery(params: Record<string, string | number | readonly string[] | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined && item !== null && item !== "") sp.append(key, String(item));
    }
  }
  const query = sp.toString();
  return query ? `?${query}` : "";
}
