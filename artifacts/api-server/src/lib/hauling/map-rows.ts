import { RowError } from "./mapping";

export function mapRows<T extends { extId: string }>(raw: unknown[], map: (row: unknown) => T): { rows: T[]; rejected: number; reasons: string[] } {
  // Ids are unique: when the same id comes twice, the later row stands.
  const byId = new Map<string, T>();
  const reasons = new Set<string>();
  let rejected = 0;
  for (const row of raw) {
    try {
      const mapped = map(row);
      byId.set(mapped.extId, mapped);
    } catch (err) {
      if (!(err instanceof RowError)) throw err;
      rejected++;
      reasons.add(err.message);
    }
  }
  return { rows: [...byId.values()], rejected, reasons: [...reasons] };
}
