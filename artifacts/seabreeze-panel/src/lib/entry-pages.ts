import { Splash } from "@/components/sb/splash";
import { canPrepareRead, DEPARTMENT_PREFIX, overviewHint } from "./entry-hint";
import { readStoredDepartment } from "./stored-department";
import { preloadRoute, routePage } from "./route-page";

// Keep the public form and the authenticated department routes independent.
// Preloading only fetches code. Access checks still decide which page mounts.
export const SignedIn = routePage(() => import("@/SignedIn"), undefined, Splash);
export const LoginPage = routePage(() => import("@/pages/login"), undefined, Splash);

// Register the four landing modules alongside the shell. A returning tab can
// request both in parallel. The actual routes share these same resources.
export const Home = routePage(() => import("@/pages/home"), "/");
export const TransportApp = routePage(() => import("@/neqliyyat/app"), DEPARTMENT_PREFIX.transport);
export const HaulingApp = routePage(() => import("@/dasinma/app"), DEPARTMENT_PREFIX.hauling);
export const WarehouseApp = routePage(() => import("@/anbar/app"), DEPARTMENT_PREFIX.warehouse);

export function prepareEntry() {
  if (!canPrepareRead()) return;
  const path = location.pathname.slice(import.meta.env.BASE_URL.length - 1);
  if (path === "/tv" || path.startsWith("/bot-form/")) return;
  const department = readStoredDepartment();
  if (!department) { void LoginPage.preload(); return; }
  void SignedIn.preload();
  if (overviewHint(department, path) === department) void preloadRoute(path.replace(/\/$/, "") || "/");
}
