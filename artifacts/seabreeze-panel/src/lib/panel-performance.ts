import { useEffect } from "react";
import type { Department } from "./department";

// Only numeric samples and fixed labels survive the observer callback. This
// collector has no network transport, browser storage, timer or React state.
export function requestGroup(name: string, api: URL) {
  try {
    const url = new URL(name);
    if (url.origin !== api.origin || !url.pathname.startsWith(api.pathname)) return;
    const path = url.pathname.slice(api.pathname.length);
    if (path === "live/changes" || path === "healthz") return;
    if (path === "hauling/receipts") return "hl.rc.title";
    if (path.startsWith("hauling/")) return "dept.hauling";
    if (/^(cargo|warehouse)(\/|$)/.test(path)) return "dept.warehouse";
    if (/^(drivers|vehicles)(\/|$)/.test(path)) return "nav.vehicles";
    if (/^(records|dashboard)(\/|$)/.test(path)) return "dept.scale";
    return "perf.other";
  } catch { return; }
}
type Sample = { label: NonNullable<ReturnType<typeof requestGroup>>; ms: number };

export function measurements() {
  const requests: Sample[] = [];
  let transition: number | undefined;
  let figures: number | undefined;
  let waiting: { department: Department; at: number } | undefined;
  let stalls = 0;
  return {
    add(label: Sample["label"], ms: number) {
      if (!Number.isFinite(ms) || ms < 0) return;
      if (requests.length === 60) requests.shift();
      requests.push({ label, ms: Math.round(ms) });
    },
    change(ms: number, target?: { department: Department; at: number }) {
      if (!Number.isFinite(ms) || ms < 0) return;
      transition = Math.round(ms);
      figures = undefined;
      waiting = target;
    },
    ready(department: Department, now: number) {
      if (waiting?.department !== department || now < waiting.at) return;
      figures = Math.round(now - waiting.at);
      waiting = undefined;
    },
    leave(department: Department) {
      if (waiting?.department === department) waiting = undefined;
    },
    stall() { stalls++; },
    read() {
      const times = requests.map(r => r.ms).sort((a, b) => a - b);
      const n = times.length;
      return {
        count: n, recent: requests.slice(-5).reverse(), transition, figures, stalls,
        median: n ? Math.round((times[(n - 1) >> 1]! + times[n >> 1]!) / 2) : undefined,
        p95: times[Math.ceil(n * 0.95) - 1],
      };
    },
  };
}

let samples = measurements();
let start = 0;
let resources = false;
let longTasks = false;
export function resetMeasurements() {
  start = performance.now();
  samples = measurements();
}
export const readMeasurements = () => ({ ...samples.read(), resources, longTasks });

export function observePanel(base: string) {
  resetMeasurements();
  const api = new URL(base + "api/", location.origin);
  const observers: PerformanceObserver[] = [];
  function watch(type: string, consume: (entry: PerformanceEntry) => void) {
    if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes(type)) return false;
    try {
      const observer = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) if (entry.startTime >= start) consume(entry);
      });
      observer.observe({ type });
      observers.push(observer);
      return true;
    } catch { return false; }
  }
  resources = watch("resource", entry => {
    const kind = (entry as PerformanceResourceTiming).initiatorType;
    if (kind !== "fetch" && kind !== "xmlhttprequest") return;
    const group = requestGroup(entry.name, api);
    if (group) samples.add(group, entry.duration);
  });
  longTasks = watch("longtask", () => samples.stall());
  const switched = (event: Event) => {
    const { at, duration, department, dashboard } = (event as CustomEvent<{
      at: number; duration: number; department: Department; dashboard: boolean;
    }>).detail;
    samples.change(duration, dashboard ? { department, at } : undefined);
  };
  window.addEventListener("sb:department-commit", switched);
  return () => {
    window.removeEventListener("sb:department-commit", switched);
    for (const observer of observers) observer.disconnect();
    resources = longTasks = false;
    resetMeasurements();
  };
}

// Count the first frame with real summary data, including an exact cache hit.
// Ignore skeletons, later background refetches and abandoned navigations.
export function useDashboardFigures(department: Department, ready: boolean) {
  useEffect(() => () => samples.leave(department), [department]);
  useEffect(() => {
    if (!ready) return undefined;
    const frame = requestAnimationFrame(() => samples.ready(department, performance.now()));
    return () => cancelAnimationFrame(frame);
  }, [department, ready]);
}
