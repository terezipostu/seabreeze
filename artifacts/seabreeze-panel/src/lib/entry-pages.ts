import { Splash } from "@/components/sb/splash";
import { routePage } from "./route-page";

// Keep the public form and the authenticated department routes independent.
// Preloading only fetches code. Access checks still decide which page mounts.
export const SignedIn = routePage(() => import("@/SignedIn"), undefined, Splash);
export const LoginPage = routePage(() => import("@/pages/login"), undefined, Splash);
