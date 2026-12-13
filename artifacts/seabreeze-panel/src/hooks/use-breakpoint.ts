import { useSyncExternalStore } from "react";

// Match Tailwind's viewport boundaries, including fractional CSS pixels.
// Read the correct layout on the first render and subscribe only to crossings.
function breakpoint(minRem: number) {
  const query = typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(`(min-width: ${minRem}rem)`) : null;
  return {
    matches: () => query?.matches ?? true,
    subscribe: (changed: () => void) => {
      query?.addEventListener("change", changed);
      return () => query?.removeEventListener("change", changed);
    },
  };
}

const screens = { sm: breakpoint(40), md: breakpoint(48), lg: breakpoint(64) };

export function useBreakpoint(name: keyof typeof screens) {
  const screen = screens[name];
  return useSyncExternalStore(screen.subscribe, screen.matches, screen.matches);
}
