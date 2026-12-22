import { Splash } from "@/components/sb/splash";
import { canPrepareRead, overviewHint } from "./entry-hint";
import { firstScreenHint, pickerHintDelay } from "./early-session";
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
  if (route === "/tv" || route.startsWith("/bot-form/") || route === "/podratci") return;
  const department = readStoredDepartment();
  const current = () => canPrepareRead() && location.pathname === path && readStoredDepartment() === department;
  if (!department) {
    const hint = firstScreenHint();
    if (!hint) return;
    // A guest normally gets a quick 401. If the root session check is still
    // waiting on the database, overlap only the picker's code with that wait.
    // Importing SignedIn never mounts a screen or asks for department data.
    const timer = route === "/" ? window.setTimeout(() => {
      if (current()) void SignedIn.preload();
    }, pickerHintDelay()) : undefined;
    void hint.then(screen => {
      window.clearTimeout(timer);
      if (screen && current()) void (screen === "login" ? LoginPage : SignedIn).preload();
    });
    return;
  }
  void SignedIn.preload().then(() => {
    if (current() && overviewHint(department, route) === department) void preloadRoute(route);
  });
}
