import { startTransition, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

/** Give visible dashboard cards the first paint when the rest of the data
 * is already here. Mount lower sections even without scrolling so text can
 * be found. Keyboard navigation and printing must include them immediately. */
export function DashboardTail({ belowFold, height, children }: {
  belowFold: boolean; height: number; children: ReactNode;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(() =>
    !belowFold || typeof IntersectionObserver === "undefined" ||
    typeof window.requestIdleCallback !== "function" || window.scrollY > 0);
  useLayoutEffect(() => {
    if (ready) return;
    let active = true;
    let idle: number | undefined;
    const show = () => flushSync(() => setReady(true));
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "Tab" || (event.ctrlKey || event.metaKey) && event.code === "KeyF") show();
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (!active) return;
      if (entry?.isIntersecting) setReady(true);
      else if (idle === undefined) {
        idle = window.requestIdleCallback(() => startTransition(() => setReady(true)), { timeout: 500 });
      }
    }, { rootMargin: "80px 0px" });
    observer.observe(slot.current!);
    window.addEventListener("beforeprint", show);
    window.addEventListener("keydown", keyboard, true);
    return () => {
      active = false;
      observer.disconnect();
      if (idle !== undefined) window.cancelIdleCallback(idle);
      window.removeEventListener("beforeprint", show);
      window.removeEventListener("keydown", keyboard, true);
    };
  }, [ready]);

  return ready ? <>{children}</> : <div ref={slot} aria-busy="true" style={{ height }} />;
}
