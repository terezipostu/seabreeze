import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

const scopes = {
  scale: /^\/api\/(records|correction-requests|dashboard|reports\/daily)(\/|$)/,
  requests: /^\/api\/(bot\/requests|warehouse|my\/requests|cargo)(\/|$)/,
  hauling: /^\/api\/(hauling\/(?!contractor-reports)|reports\/daily)/,
};
type Topic = keyof typeof scopes;
let live = false;

export const isLive = () => live;
export const liveInterval = (fallbackMs: number) => () => live ? Math.max(60_000, fallbackMs) : fallbackMs;

export function affected(key: unknown, topics: string[]) {
  return typeof key === "string" && topics.some(t =>
    Object.hasOwn(scopes, t) && scopes[t as Topic].test(key));
}

/** One stream per visible signed-in panel. A missed signal is repaired by
 * periodic reconciliation, reconnect and the first read after tab focus. */
export function useLiveUpdates(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    let source: EventSource | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let outage = false;
    let retries = 0;
    const refresh = (topics = Object.keys(scopes)) => {
      void qc.invalidateQueries({ predicate: q => affected(q.queryKey[0], topics) });
    };
    const close = () => {
      clearTimeout(timer);
      source?.close();
      source = undefined;
      live = false;
    };
    const failed = () => {
      const wasLive = live;
      close();
      if (wasLive) {
        outage = true;
        refresh(); // reset the query timers to their normal polling frequency
      }
      timer = setTimeout(connect, Math.min(60_000, 2000 * 2 ** Math.min(retries++, 5)));
    };
    function connect() {
      close();
      if (document.hidden || !navigator.onLine) { outage = true; return; }
      if (outage) { refresh(); outage = false; }
      const channel = new EventSource(import.meta.env.BASE_URL + "api/live/changes");
      source = channel;
      timer = setTimeout(failed, 8000);
      channel.onerror = () => { if (source === channel) failed(); };
      channel.onmessage = ({ data }) => {
        if (source !== channel) return;
        clearTimeout(timer);
        timer = setTimeout(failed, 45_000);
        if (data === "ready") { live = true; retries = 0; }
        else if (data !== "ping") refresh(data.split(","));
      };
    }
    connect();
    document.addEventListener("visibilitychange", connect);
    window.addEventListener("online", connect);
    window.addEventListener("offline", connect);
    return () => {
      close();
      document.removeEventListener("visibilitychange", connect);
      window.removeEventListener("online", connect);
      window.removeEventListener("offline", connect);
    };
  }, [enabled, qc]);
}
