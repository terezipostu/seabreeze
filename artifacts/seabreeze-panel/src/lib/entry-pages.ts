import { Splash } from "@/components/sb/splash";
import { canPrepareRead, overviewHint } from "./entry-hint";
import { firstScreenHint } from "./early-session";
import { readStoredDepartment } from "./stored-department";
import { preloadRoute, routePage } from "./route-page";

// Keep the public form and the authenticated department routes independent.
// Preloading only fetches code. Access checks still decide which page mounts.
export const SignedIn = routePage(() => import("@/SignedIn"), undefined, Splash);
export const LoginPage = routePage(() => import("@/pages/login"), undefined, Splash);

export function prepareEntry() {
  if (!canPrepareRead()) return;
  const path = location.pathname;
  const route = path.slice(import.meta.env.BASE_URL.length - 1).replace(/\/$/, "") || "/";
  if (route === "/tv" || route.startsWith("/bot-form/")) return;
  const department = readStoredDepartment();
  const current = () => canPrepareRead() && location.pathname === path && readStoredDepartment() === department;
  if (!department) {
    // A new tab can already have a session. Avoid fetching the login form
    // and form library on the way to the department picker.
    void firstScreenHint()?.then(screen => {
      if (screen && current()) void (screen === "login" ? LoginPage : SignedIn).preload();
    });
    return;
  }
  void SignedIn.preload().then(() => {
    if (current() && overviewHint(department, route) === department) void preloadRoute(route);
  });
}
