import type { Department } from "./department";

export function limitedNetwork() {
  const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return network?.saveData || network?.effectiveType?.endsWith("2g");
}

export function canPrepareRead() {
  return navigator.onLine && !document.hidden && !limitedNetwork();
}

export const DEPARTMENT_PREFIX = { hauling: "/dasinma", transport: "/neqliyyat", warehouse: "/anbar" } as const;

export function entryHint(department: Department | null, path: string) {
  if (department === null) return "picker";
  const home = department === "scale" ? "/" : department === "transport" ? null : DEPARTMENT_PREFIX[department];
  if (home && (path.replace(/\/$/, "") || "/") === home) return department;
  return undefined;
}

// Only a local, early session restore can ask for the department choices.
// A deep link (including one with no remembered department) stays ordinary.
export function overviewHint(department: Department | null, path: string) {
  const home = path.replace(/\/$/, "") || "/";
  if (!department) return home === "/" ? "picker" : undefined;
  if (department === "transport") return home === DEPARTMENT_PREFIX.transport ? department : undefined;
  return entryHint(department, path);
}

export function entryRequest(department: Department | null) {
  if (!canPrepareRead()) return;
  const path = location.pathname.slice(import.meta.env.BASE_URL.replace(/\/$/, "").length) || "/";
  const hint = entryHint(department, path);
  if (hint) return { headers: { "X-SB-Start": hint } };
  return undefined;
}

// A 401 may arrive before React mounts. Keep only a code-loading hint, never
// the response or its data. The normal session claim still owns the result.
export function screenHint(response: Promise<unknown>, signal: AbortSignal) {
  return response.then(
    () => signal.aborted ? undefined : "panel" as const,
    (error: unknown) => {
      const status = (error as { status?: number } | null)?.status;
      return !signal.aborted && (status === 401 || status === 403) ? "login" as const : undefined;
    },
  );
}
