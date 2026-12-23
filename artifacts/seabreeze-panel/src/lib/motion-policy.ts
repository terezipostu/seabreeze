import { useLayoutEffect } from "react";

type DeviceHints = {
  hardwareConcurrency?: number;
  deviceMemory?: number;
  connection?: { saveData?: boolean };
};

export function needsLightMotion(device: DeviceHints): boolean {
  return (device.hardwareConcurrency ?? Infinity) <= 2 ||
    (device.deviceMemory ?? Infinity) <= 2 || !!device.connection?.saveData;
}

/** One bounded sample per app mount. No permanent frame loop or React renders.
 * CSS handles prefers-reduced-motion, including changes while a page is open. */
export function useMotionPolicy() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    let frame = 0;
    let previous = 0;
    let count = 0;
    let slow = 0;
    function sample(now: number) {
      if (document.hidden) return;
      if (previous && now - previous > 28) slow++;
      previous = now;
      if (++count < 21) frame = requestAnimationFrame(sample);
      else if (slow >= 8) root.dataset.sbMotion = "lite";
    }
    if (needsLightMotion(navigator)) root.dataset.sbMotion = "lite";
    else if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      frame = requestAnimationFrame(sample);
    return () => {
      cancelAnimationFrame(frame);
      delete root.dataset.sbMotion;
    };
  }, []);
}
