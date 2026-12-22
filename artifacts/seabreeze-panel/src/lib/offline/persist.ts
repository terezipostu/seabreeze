/**
 * The few answers of the server the weighbridge screens cannot work without,
 * kept in the browser's own database: who is signed in, the labels and field
 * rules, the receipt settings, the indicator connection, the lists the record
 * form offers, and the trucks on site. With them the panel opens and a record
 * can be written while the server cannot be reached. Everything else is only
 * ever shown from the server.
 *
 * They belong to the signed-in user: signing out, or a session that the
 * server no longer knows, removes them.
 */
import type { QueryClient } from "@tanstack/react-query";
import type { OfflineStorage } from "./types";
import { ensureDeviceKey, readQueue, type KeyMaker } from "./queue";

export const KEPT_QUERIES = [
  "/api/auth/me",
  "/api/meta",
  "/api/settings",
  "/api/scale/connection",
  "/api/companies",
  "/api/projects",
  "/api/products",
  "/api/drivers",
  "/api/vehicles/makes",
  "/api/registration-templates",
  "/api/records/on-site",
] as const;

const kept = new Set<string>(KEPT_QUERIES);
// Earlier releases cached unscoped labels. A still-open older tab must
// never overwrite the scoped list the operator will use offline.
const legacyTemplates = "rq:/api/registration-templates";
const kvKey = (key: string) => key === "/api/registration-templates" ? `${legacyTemplates}:v2` : `rq:${key}`;

type Kept = { data: unknown; at: number };

/** One strict transaction for the device, cached screens and receipt queue.
 * Publish the restored answers only after it commits, including a new key. */
export async function restorePanel(s: OfflineStorage, qc: QueryClient, makeKey: KeyMaker) {
  const [deviceKey, queue, rows] = await s.tx(tx => Promise.all([
    ensureDeviceKey(tx, makeKey),
    readQueue(tx),
    Promise.all(KEPT_QUERIES.map(async key => [key, await tx.kvGet<Kept>(kvKey(key))] as const)),
    // Remove only the obsolete labels, leaving unsent trips and drafts intact.
    tx.kvDelete(legacyTemplates),
  ]));
  for (const [key, row] of rows) {
    // A kept answer must not be dropped from memory just because no screen shows it at the moment.
    // TanStack replaces defaults at this key. Preserve the live freshness policy.
    qc.setQueryDefaults([key], { ...qc.getQueryDefaults([key]), gcTime: Infinity });
    if (row && qc.getQueryData([key]) === undefined) qc.setQueryData([key], row.data, { updatedAt: row.at });
  }
  await qc.invalidateQueries({ predicate: (q) => isKept(q.queryKey), refetchType: "none" });
  return { deviceKey, queue };
}

function isKept(queryKey: readonly unknown[]): queryKey is readonly [string] {
  return queryKey.length === 1 && typeof queryKey[0] === "string" && kept.has(queryKey[0]);
}

/** From now on every fresh answer to one of these requests is written down. */
export function keepQueries(s: OfflineStorage, qc: QueryClient): void {
  qc.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success") return;
    const { queryKey, state } = event.query;
    if (!isKept(queryKey) || state.data === undefined) return;
    const row: Kept = { data: state.data, at: state.dataUpdatedAt };
    void s.tx(async (tx) => tx.kvSet(kvKey(queryKey[0]), row)).catch(() => undefined);
  });
}

export function forgetQueries(s: OfflineStorage): Promise<void> {
  return s.tx(async (tx) => {
    for (const key of KEPT_QUERIES) tx.kvDelete(kvKey(key));
    tx.kvDelete(legacyTemplates);
  });
}
