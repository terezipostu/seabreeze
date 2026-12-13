import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";

export type UrlPatch = Record<string, string | number | null | undefined>;

export type UrlState = {
  /** The value of a parameter; an empty string when the address does not carry it. */
  get: (key: string) => string;
  /** Changes the given parameters and leaves the rest; an empty value takes the parameter out. */
  set: (patch: UrlPatch) => void;
  /** Leaves only the given parameters in the address. */
  reset: (keep?: UrlPatch) => void;
  /** Every parameter the address carries, in its order. */
  entries: () => [string, string][];
};

function write(params: URLSearchParams, patch: UrlPatch) {
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined || value === "") params.delete(key);
    else params.set(key, String(value));
  }
}

/**
 * The filters of a screen kept in its address instead of in memory: a row of
 * a report opens the records list with them, and coming back from a record
 * card finds the screen as it was left.
 *
 * A change rewrites the address in place — it is not a step of the browser
 * history, so «Back» leaves the screen instead of undoing one filter.
 */
export function useUrlState(): UrlState {
  const search = useSearch();
  const [path, go] = useLocation();
  const params = useMemo(() => new URLSearchParams(search), [search]);

  const apply = useCallback(
    (next: URLSearchParams) => {
      const query = next.toString();
      go(query ? `${path}?${query}` : path, { replace: true });
    },
    [path, go],
  );

  return useMemo(
    () => ({
      get: (key) => params.get(key) ?? "",
      // Read at the moment of the change, not of the render: two changes in a row must not undo each other.
      set: (patch) => {
        const next = new URLSearchParams(window.location.search);
        write(next, patch);
        apply(next);
      },
      reset: (keep = {}) => {
        const next = new URLSearchParams();
        write(next, keep);
        apply(next);
      },
      entries: () => [...params.entries()],
    }),
    [params, apply],
  );
}

/**
 * A text field whose value lives in the address: typing is shown at once and
 * written to the address (without the spaces around it) after a short pause;
 * when the address changes by something else — filters cleared, a link from a
 * report — the field follows it.
 */
export function useDebouncedText(value: string, commit: (text: string) => void, ms = 200): [string, (text: string) => void, (text: string) => void] {
  const [text, setText] = useState(value);
  /** The value of the address this field has last seen or written itself. */
  const seen = useRef(value);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  useEffect(() => {
    // The field's own write coming back is not a reason to touch what is being typed (a space at the end stays).
    if (value === seen.current) return;
    seen.current = value;
    setText(value);
  }, [value]);

  const flush = (raw: string) => {
    const next = raw.trim();
    if (next === seen.current) return;
    seen.current = next;
    commitRef.current(next);
  };

  useEffect(() => {
    const next = text.trim();
    if (next === seen.current) return;
    if (!next) return flush(next);
    const id = setTimeout(() => flush(next), ms);
    return () => clearTimeout(id);
  }, [text, ms]);

  return [text, setText, flush];
}

/** A whole number above zero out of a parameter, or nothing. */
export function positiveInt(value: string): number | undefined {
  return /^[1-9]\d{0,9}$/.test(value) ? Number(value) : undefined;
}

export const isYmd = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
