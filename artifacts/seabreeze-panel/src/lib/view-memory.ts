import { createContext, useContext, useLayoutEffect, useState } from "react";

// One map per authenticated React tree. No browser storage, record bodies,
// modal state or unsaved forms. Only opted-in read filters are remembered.
export const ViewMemory = createContext<Map<string, unknown> | null>(null);
export function useViewState<T>(field: string, initial: T | (() => T)) {
  const memory = useContext(ViewMemory);
  const [key] = useState(() => (typeof location === "undefined" ? "" : location.pathname) + ":" + field);
  const [value, setValue] = useState<T>(() => {
    if (memory?.has(key)) return memory.get(key) as T;
    return typeof initial === "function" ? (initial as () => T)() : initial;
  });
  useLayoutEffect(() => {
    if (!memory) return;
    memory.set(key, value);
    if (memory.size > 128) memory.delete(memory.keys().next().value!);
  }, [key, value, memory]);
  return [value, setValue] as const;
}

const screens = {
  scale: /^\/(records|reports|daily|on-site|requests|archive-documents|vehicles|journal|corrections|catalogs)?$/,
  hauling: /^\/dasinma(\/(cekler|novbeler|hesabatlar(\/detalli)?|gundelik-icmal|podratci(\/setirler)?))?$/,
  warehouse: /^\/anbar(\/muracietler)?$/,
  transport: /^\/neqliyyat(\/(texnika|sifarisler|saatlar|hesabatlar))?$/,
};

export function listAddress(dept: keyof typeof screens, path: string, search: string) {
  if (!screens[dept].test(path)) return;
  const params = new URLSearchParams(search);
  for (const k of ["cargo", "open", "detail", "token"]) params.delete(k);
  const query = params.toString();
  return query ? path + "?" + query : path;
}

// Lazy code and data can arrive after navigation. Stop as soon as the offset
// exists, the user intervenes, or the route changes.
export function restorePosition(top: number) {
  const href = location.href;
  const restore = () => {
    if (href !== location.href) return true;
    window.scrollTo({ top, behavior: "instant" });
    return Math.abs(window.scrollY - top) < 2;
  };
  if (restore() || typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(() => { if (restore()) stop(); });
  const inputs = ["pointerdown", "wheel", "keydown", "touchstart"];
  const timer = window.setTimeout(stop, 3000);
  function stop() {
    clearTimeout(timer);
    observer.disconnect();
    for (const name of inputs) window.removeEventListener(name, stop, true);
  }
  for (const name of inputs) window.addEventListener(name, stop, { capture: true, passive: true });
  observer.observe(document.body);
  return stop;
}
