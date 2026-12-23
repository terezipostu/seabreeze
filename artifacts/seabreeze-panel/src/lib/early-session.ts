import type { FirstSession } from "./department-queries";
import { customFetch } from "@workspace/api-client-react/custom-fetch";
import { canPrepareRead, entryHint, entryRequest, screenHint } from "./entry-hint";
import { readStoredDepartment } from "./stored-department";
import { preparePanelStorage } from "./offline/storage";
import { CHANNEL, SESSION_CHANGED } from "./offline/session-channel";

// This small entry module can run before React and IndexedDB finish.
// It only starts the normal current-session GET. React Query owns the result
// and all subsequent reads. No additional session store or global response.
function begin() {
  if (!canPrepareRead() || typeof BroadcastChannel !== "function") return;
  const path = location.pathname.slice(import.meta.env.BASE_URL.length);
  if (path === "tv" || path.startsWith("bot-form/") || /^podratci\/?$/.test(path)) return;
  const controller = new AbortController();
  const channel = new BroadcastChannel(CHANNEL);
  const url = location.href;
  const started = performance.now();
  const discard = () => {
    if (claim?.take !== take) return;
    release();
    channel.close();
    controller.abort();
  };
  const timer = window.setTimeout(discard, 1500);
  function release() {
    claim = undefined;
    window.clearTimeout(timer);
    window.removeEventListener("pagehide", discard);
    document.removeEventListener("visibilitychange", discard);
  }
  channel.onmessage = ({ data }) => { if (data === SESSION_CHANGED) discard(); };
  window.addEventListener("pagehide", discard);
  document.addEventListener("visibilitychange", discard);
  let language = "az";
  try { if (localStorage.getItem("sb.lang") === "ru") language = "ru"; } catch { /* default */ }
  const department = readStoredDepartment();
  // Only request a snapshot for the restored home, never for the chooser.
  const hint = entryHint(department, "/" + path);
  const response = customFetch<FirstSession>("/api/auth/me", {
    signal: controller.signal,
    cache: "no-store",
    headers: {
      "X-Language": language,
      ...(hint ? { "X-SB-Start": hint, "X-SB-Overview": "2" } : {}),
    },
  });
  // Give the session request priority over optional route downloads.
  preparePanelStorage();
  document.dispatchEvent(new Event("sb:entry-request"));
  const screen = screenHint(response, controller.signal);
  function take(signal: AbortSignal) {
    if (url !== location.href || performance.now() - started >= 1500 || !canPrepareRead() || signal.aborted) {
      discard();
      return undefined;
    }
    release();
    // The session can still change in another tab after React has claimed
    // the request but before the response arrives. Recheck it in that case.
    let changed = false;
    const cancel = () => controller.abort();
    channel.onmessage = ({ data }) => {
      if (data === SESSION_CHANGED) {
        changed = true;
        cancel();
      }
    };
    signal.addEventListener("abort", cancel, { once: true });
    return response.then(session => changed ? undefined : ({
      session,
      department: hint && !signal.aborted && canPrepareRead() && url === location.href &&
        performance.now() - started < 2500 && department === readStoredDepartment() ? department : null,
    }), error => {
      if (changed && !signal.aborted) return undefined;
      throw error;
    }).finally(() => {
      channel.close();
      signal.removeEventListener("abort", cancel);
    });
  }
  return { take, screen, started };
}

let claim: ReturnType<typeof begin>;
if (import.meta.env.VITE_SEABREEZE_LOCAL_BUILT === "1" ||
    (import.meta.env.PROD && import.meta.env.VITE_SEABREEZE_EARLY_SESSION === "1")) {
  try { claim = begin(); } catch { /* use the ordinary request if startup is restricted */ }
}

export function claimFirstSession(signal: AbortSignal) {
  return claim?.take(signal);
}

export function firstScreenHint() {
  return claim?.screen;
}

// Measure the grace period from the actual GET. Loading the main bundle
// and dictionary already consumed some (or all) of this time.
export function pickerHintDelay() {
  return claim ? Math.max(0, 75 - (performance.now() - claim.started)) : 0;
}

export function pendingDepartment() {
  if (!claim) return null;
  const department = readStoredDepartment();
  return department && entryRequest(department) ? department : null;
}
