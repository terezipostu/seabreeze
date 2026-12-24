import type { AuthSession } from "@workspace/api-client-react";
import { useEffect } from "react";
import { type Query, type QueryClient, useQueryClient } from "@tanstack/react-query";

const scopes = {
  // Print history belongs to record detail only. No ids travel in the event.
  prints: /^\/api\/records\/\d+$/,
  billing: /^\/api\/scale-billing(\/|$)/,
  scale: /^\/api\/(records|scale-billing|projects|products|registration-templates|correction-requests|dashboard|cargo|reports\/scale)(\/|$)/,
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

/** Merge a local save with the server signal which follows it. The server
 * sends topics, not record ids. Never guess which row a remote edit changed.
 * Invalidate immediately, coalesce only background reads, and leave one
 * trailing refresh when the signal arrived during an older request. */
type Selector = (q: Query) => boolean;
const activeSchedulers = new WeakMap<QueryClient, (match: Selector) => void>();
const report = /^\/api\/(?:reports\/|dashboard\/(?!navigation)|cargo\/overview|hauling\/dashboard)/;

// Only the two preloaded scale periods have this tag. They are disposable
// on a stream gap, account/role change or permission change.
export function periodOwner(session?: AuthSession) {
  return session && JSON.stringify([session.user.id, session.user.role, session.permissions]);
}

function discardWarmPeriods(client: QueryClient, owner?: string) {
  client.removeQueries({ predicate: q => !!q.meta?.warmPeriod && q.meta.warmPeriod !== owner &&
    !q.getObserversCount() });
}

export function createLiveRefresh(client: QueryClient) {
  const cache = client.getQueryCache();
  const pending = new Set<Query>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let started = 0;
  function schedule(delay = 200) {
    if (timer !== undefined || !pending.size) return;
    if (!started) started = Date.now();
    timer = setTimeout(flush, delay);
  }
  function flush() {
    timer = undefined;
    if (typeof document !== "undefined" && document.hidden) {
      pending.clear(); // already invalidated, resync on visibility
      started = 0;
      return;
    }
    const deferReports = Date.now() - started < 1600 && (client.isMutating() > 0 ||
      client.isFetching({ predicate: q => /^\/api\/(records|scale|vehicles\/lookup)(\/|$)/.test(String(q.queryKey[0])) }) > 0);
    let waiting = false;
    const ready = new Set<Query>();
    for (const q of pending) {
      if (q.state.fetchStatus !== "idle") continue;
      if (deferReports && report.test(String(q.queryKey[0]))) { waiting = true; continue; }
      pending.delete(q);
      ready.add(q);
    }
    if (!pending.size) started = 0;
    if (waiting) schedule(150);
    if (ready.size) void client.invalidateQueries({ predicate: q => ready.has(q) }, { cancelRefetch: false });
  }
  const unsubscribe = cache.subscribe(event => {
    if (event.query.queryKey[0] === "/api/auth/me" && (event.type === "updated" || event.type === "removed")) {
      const auth = event.query.state;
      discardWarmPeriods(client, event.type === "updated" && auth.status === "success" && !auth.isInvalidated
        ? periodOwner(auth.data as AuthSession) : undefined);
    }
    if (!pending.has(event.query)) return;
    if (event.type === "removed") pending.delete(event.query);
    else if (event.type === "updated" && event.query.state.fetchStatus === "idle") schedule(40);
  });
  const queue = (match: Selector) => {
    for (const q of cache.getAll()) {
      if (!match(q)) continue;
      // A write should not turn every busy period switch into a cold load.
      // Keep only a completed snapshot. The next observer immediately
      // revalidates those same dates in place, with a visible status.
      if (q.meta?.idleDashboard && !q.getObserversCount() &&
          (!q.meta.warmPeriod || q.state.status !== "success" || q.state.fetchStatus !== "idle" ||
           q.meta.warmPeriod !== periodOwner(client.getQueryData<AuthSession>(["/api/auth/me"])))) {
        cache.remove(q);
        continue;
      }
      q.invalidate();
      if (q.isActive() || q.state.fetchStatus !== "idle") pending.add(q);
    }
    schedule();
  };
  activeSchedulers.set(client, queue);
  return {
    refresh(topics = Object.keys(scopes)) {
      queue(q => affected(q.queryKey[0], topics, q.queryKey[1]));
    },
    dispose() {
      if (activeSchedulers.get(client) === queue) activeSchedulers.delete(client);
      clearTimeout(timer);
      unsubscribe();
      pending.clear();
    },
  };
}

/** A create cannot alter every existing ticket. Only mark the new ticket's
 * collections, affected references and summaries. Do not repeat an old
 * duplicate check or overwrite the edit version of an unrelated record. */
export function refreshCreatedRecord(client: QueryClient, input: import("@workspace/api-client-react").RecordInput) {
  const keys = new Set(["/api/records", "/api/records/on-site", "/api/registration-templates",
    "/api/dashboard/navigation", "/api/dashboard/summary", "/api/dashboard/construction",
    "/api/dashboard/shift", "/api/reports/scale", "/api/cargo", "/api/cargo/overview", "/api/cargo/count"]);
  if (input.driverName && !input.driverId) keys.add("/api/drivers");
  if ((input.projectName && !input.projectId) || input.additionalProjectNames?.length) keys.add("/api/projects");
  if (input.lines?.some(line => !line.productId)) keys.add("/api/products");
  if ((input.senderCompanyName && !input.senderCompanyId) ||
      (input.receiverCompanyName && !input.receiverCompanyId)) keys.add("/api/companies");
  if (input.cargo) keys.add("/api/bot/requests");
  const match = (q: Query) => {
    const key = q.queryKey[0];
    return keys.has(key as string) || (key === "/api/reports/daily" || key === "/api/reports/tv") &&
      affected(key, ["scale"], q.queryKey[1]);
  };
  const enqueue = activeSchedulers.get(client);
  if (enqueue) enqueue(match);
  else void client.invalidateQueries({ predicate: match });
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
      discardWarmPeriods(qc);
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
