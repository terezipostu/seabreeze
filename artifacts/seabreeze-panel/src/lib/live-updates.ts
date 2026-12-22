import { useEffect } from "react";
import { type Query, type QueryClient, useQueryClient } from "@tanstack/react-query";

const scopes = {
  scale: /^\/api\/(records|projects|products|registration-templates|correction-requests|dashboard|cargo|reports\/scale)(\/|$)/,
  requests: /^\/api\/(bot\/requests|warehouse|my\/requests|cargo|dashboard\/navigation)(\/|$)/,
  hauling: /^\/api\/hauling\/(?!contractor-reports)/,
};
type Topic = keyof typeof scopes;
let connectedAt: number | undefined;
export function readFreshness(updatedAt: number, since: number | undefined, fallback: number) {
  // A response predating the stream may have missed a change. A disconnected
  // tab falls back immediately. Explicit invalidation always beats staleTime.
  return since !== undefined && updatedAt >= since ? 15_000 : fallback;
}
export const liveFreshness = (fallback = 0) => (query: { state: { dataUpdatedAt: number } }) =>
  readFreshness(query.state.dataUpdatedAt, connectedAt, fallback);

export const isLive = () => connectedAt !== undefined;
const readyListeners = new Set<() => void>();

export function onLiveReady(listener: () => void) {
  readyListeners.add(listener);
  return () => { readyListeners.delete(listener); };
}

export const liveInterval = (fallbackMs: number) => () => isLive() ? Math.max(60_000, fallbackMs) : fallbackMs;

export function affected(key: unknown, topics: string[], params?: unknown) {
  if (key === "/api/reports/daily" || key === "/api/reports/tv") {
    const scope = params && typeof params === "object" && "scope" in params ? params.scope : "scale";
    return (scope === "scale" || scope === "hauling") && topics.includes(scope);
  }
  return typeof key === "string" && topics.some(t =>
    Object.hasOwn(scopes, t) && scopes[t as Topic].test(key));
}

/** Also invalidate after local mutations: the stream can be unavailable. */
export function refreshScale(client: QueryClient, refetchType: "active" | "none" = "active") {
  return client.invalidateQueries({
    predicate: q => affected(q.queryKey[0], ["scale"], q.queryKey[1]),
    refetchType,
  });
}

/** Do not cancel a slow background response on every write. Keep one
 * trailing refresh per query instance, including hints during its first load.
 * Object identity keeps queued work out of any subsequent login. */
export function createLiveRefresh(client: QueryClient) {
  const cache = client.getQueryCache();
  const pending = new Set<Query>();
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    const ready = new Set<Query>();
    for (const query of pending) {
      if (query.state.fetchStatus !== "idle") continue;
      pending.delete(query);
      ready.add(query);
    }
    // Inactive pages are invalidated too, but only active ones fetch.
    if (ready.size) void client.invalidateQueries(
      { predicate: q => ready.has(q) }, { cancelRefetch: false },
    );
  };
  const unsubscribe = cache.subscribe(event => {
    if (!pending.has(event.query)) return;
    if (event.type === "removed") pending.delete(event.query);
    else if (event.type === "updated" && event.query.state.fetchStatus === "idle" && !scheduled) {
      scheduled = true;
      queueMicrotask(flush);
    }
  });
  return {
    refresh(topics = Object.keys(scopes)) {
      for (const query of cache.getAll()) {
        if (!affected(query.queryKey[0], topics, query.queryKey[1])) continue;
        // A speculative first visit has no previous screen to preserve.
        // Drop it (including an unfinished read) instead of flashing known
        // stale figures on entry. Mounted screens keep their trailing refresh.
        if (query.meta?.idleDashboard && !query.getObserversCount()) {
          cache.remove(query);
          continue;
        }
        pending.add(query);
      }
      flush();
    },
    dispose() {
      unsubscribe();
      pending.clear();
    },
  };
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
    const { refresh, dispose } = createLiveRefresh(qc);
    const close = () => {
      clearTimeout(timer);
      source?.close();
      source = undefined;
      connectedAt = undefined;
    };
    const failed = () => {
      const wasLive = isLive();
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
        if (data === "ready") {
          connectedAt = Date.now();
          retries = 0;
          for (const listener of readyListeners) listener();
        } else if (data !== "ping") refresh(data.split(","));
      };
    }
    connect();
    document.addEventListener("visibilitychange", connect);
    window.addEventListener("online", connect);
    window.addEventListener("offline", connect);
    return () => {
      close();
      dispose();
      document.removeEventListener("visibilitychange", connect);
      window.removeEventListener("online", connect);
      window.removeEventListener("offline", connect);
    };
  }, [enabled, qc]);
}
