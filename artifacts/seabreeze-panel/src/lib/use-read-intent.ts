import { useLayoutEffect, useRef, type PointerEvent, type FocusEvent } from "react";
import { onlineManager } from "@tanstack/react-query";
import { canPrepareRead } from "./entry-hint";

export type PrepareRead<T> = (target: T) => Promise<void> | undefined;

// A sweep over several buttons must not enqueue several reports. Once a
// request has started it belongs to the normal query cache, including logout
// cancellation, live invalidation and a possible click while it is pending.
let busy = false;
export function useReadIntent<T>(prepare?: PrepareRead<T>) {
  const current = useRef(prepare);
  const timer = useRef<number | undefined>(undefined);
  const cancel = () => window.clearTimeout(timer.current);
  useLayoutEffect(() => { current.current = prepare; });
  useLayoutEffect(() => cancel, []);

  function schedule(target: T) {
    cancel();
    timer.current = window.setTimeout(() => {
      if (busy || !canPrepareRead() || !onlineManager.isOnline()) return;
      const work = current.current?.(target);
      if (!work) return;
      busy = true;
      void work.finally(() => { busy = false; });
    }, 120);
  }

  return (target: T, skip = false) => !prepare || skip ? {} : {
    onPointerEnter: (event: PointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === "mouse" && event.buttons === 0) schedule(target);
    },
    onFocus: (event: FocusEvent<HTMLButtonElement>) => {
      if (event.currentTarget.matches(":focus-visible")) schedule(target);
    },
    onPointerLeave: cancel,
    onPointerDown: cancel,
    onBlur: cancel,
    onKeyDown: cancel,
  };
}
