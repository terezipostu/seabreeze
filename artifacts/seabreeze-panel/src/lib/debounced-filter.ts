import { useViewState } from "./view-memory";
import { useEffect, useRef, useState } from "react";

export const SEARCH_PAUSE_MS = 200;
type SearchFilter = { search: string };

/** Only nonempty free-text edits wait. Date/direction edits and clearing apply immediately. */
export function filterDelay<T extends SearchFilter>(previous: T, next: T): number {
  if (!next.search.trim()) return 0;
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const key of keys) {
    if (key !== "search" && !Object.is(previous[key as keyof T], next[key as keyof T])) return 0;
  }
  return previous.search !== next.search ? SEARCH_PAUSE_MS : 0;
}

/**
 * A draft is shown immediately. The committed filter drives the query key and
 * export URL. Only a committed change resets pagination; timers are cancelled
 * when a newer edit arrives or when the page unmounts.
 */
export function useFilterDraft<T extends SearchFilter>(initial: T, apply: (next: T) => void) {
  const [draft, setDraft] = useState(initial);
  const latest = useRef(initial);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const change = (next: T) => {
    const delay = filterDelay(latest.current, next);
    latest.current = next;
    setDraft(next);
    cancel();
    const commit = () => {
      timer.current = null;
      apply(next);
    };
    if (delay === 0) commit();
    else timer.current = setTimeout(commit, delay);
  };
  function flush() {
    if (timer.current === null) return;
    cancel();
    apply(latest.current);
  }
  return { draft, change, flush };
}

/** Only the filter bar owns keystrokes. The list observes a committed filter
 * and page together, including instant reset on a new date or direction. */
export function usePagedFilter<T extends SearchFilter>(initial: T, scope = "list") {
  const [page, setPage] = useViewState(scope + ".page", 1);
  const [filter, setFilter] = useViewState(scope + ".filter", initial);
  function applyFilter(next: T) {
    setFilter(next);
    setPage(1);
  }
  return { page, setPage, filter, applyFilter };
}

/** Keep the input responsive, send the settled text once and clear immediately. */
export function useSettledSearch(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (settled === value) return;
    if (!value) {
      setSettled("");
      return;
    }
    const timer = setTimeout(() => setSettled(value), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [value, settled]);
  return [value ? settled : "", setSettled] as const;
}
