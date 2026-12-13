import type { AuthSession } from "@workspace/api-client-react";
import { customFetch } from "@workspace/api-client-react/custom-fetch";
import { canPrepareRead, entryRequest } from "./entry-hint";
import { readStoredDepartment } from "./stored-department";
import { CHANNEL, SESSION_CHANGED } from "./offline/session-channel";

// This small local-build module can run before React and IndexedDB finish.
// It only starts the normal current-session GET. React Query owns the result
// and all subsequent reads. No additional session store or global response.
function begin() {
  if (!canPrepareRead() || typeof BroadcastChannel !== "function") return;
  const path = location.pathname.slice(import.meta.env.BASE_URL.length);
  if (path === "tv" || path.startsWith("bot-form/")) return;
  const controller = new AbortController();
  const channel = new BroadcastChannel(CHANNEL);
  const url = location.href;
  const started = performance.now();
  const discard = () => {
    if (claim !== take) return;
    release();
    controller.abort();
  };
  const timer = window.setTimeout(discard, 1500);
  function release() {
    claim = undefined;
    channel.close();
    window.clearTimeout(timer);
    window.removeEventListener("pagehide", discard);
    document.removeEventListener("visibilitychange", discard);
  }
  channel.onmessage = ({ data }) => { if (data === SESSION_CHANGED) discard(); };
  window.addEventListener("pagehide", discard);
  document.addEventListener("visibilitychange", discard);
  let language = "az";
  try { if (localStorage.getItem("sb.lang") === "ru") language = "ru"; } catch { /* default */ }
  const request = entryRequest(readStoredDepartment());
  const response = customFetch<AuthSession>("/api/auth/me", {
    signal: controller.signal,
    cache: "no-store",
    headers: { ...request?.headers, "X-Language": language },
  });
  // A normal 401 can arrive before the first observer subscribes.
  void response.catch(() => undefined);
  function take(signal: AbortSignal) {
    if (url !== location.href || performance.now() - started >= 1500 || !canPrepareRead() || signal.aborted) {
      discard();
      return undefined;
    }
    release();
    const cancel = () => controller.abort();
    signal.addEventListener("abort", cancel, { once: true });
    return response.finally(() => signal.removeEventListener("abort", cancel));
  }
  return take;
}

let claim: ReturnType<typeof begin>;
if (import.meta.env.VITE_SEABREEZE_LOCAL_BUILT === "1") {
  try { claim = begin(); } catch { /* use the ordinary request if startup is restricted */ }
}

export function claimFirstSession(signal: AbortSignal) {
  return claim?.(signal);
}
