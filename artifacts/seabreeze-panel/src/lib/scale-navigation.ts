import type { QueryClient } from "@tanstack/react-query";

export const navigationKey = ["/api/dashboard/navigation"] as const;

/** A saved session can still carry the old grants until it reconnects. Use
 * the same effective set for navigation, route guards and record links. */
export function panelPermissions(role: string, permissions: readonly string[]): Set<string> {
  const result = new Set(permissions);
  if (role === "op_1c" || role === "op_excel") result.delete("bot.archive.view");
  if (role !== "admin" && role !== "super_admin") {
    for (const key of ["vehicles.view", "vehicles.manage", "catalogs.view", "catalogs.add", "catalogs.delete", "catalogs.manage"]) {
      result.delete(key);
    }
  }
  return result;
}

/** The dashboard also reports a total to users without a correction queue. */
export function canOpenCorrections(permissions: ReadonlySet<string>): boolean {
  return permissions.has("corrections.create") || permissions.has("corrections.review");
}

export type ScaleNavigation = {
  corrections: number | null;
  devices: number | null;
  requests: number | null;
  cargo: number | null;
};

export function refreshNavigation(client: QueryClient) {
  void client.invalidateQueries({ queryKey: navigationKey });
}

/** Only after a successful decision, while the full counts are refreshing. */
export function removePendingRequest(client: QueryClient, userId: number) {
  client.setQueriesData<ScaleNavigation>({ queryKey: [...navigationKey, userId] }, current =>
    current?.requests == null ? current : { ...current, requests: Math.max(0, current.requests - 1) },
  );
}
