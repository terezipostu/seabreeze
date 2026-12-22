import { useSyncExternalStore } from "react";

const readers = new Set<() => void>();
let second = Math.floor(Date.now() / 1000);
let timer: number;
function tick() {
  second = Math.floor(Date.now() / 1000);
  readers.forEach((update) => update());
}
function subscribe(update: () => void) {
  if (!readers.size) {
    tick();
    timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
  }
  readers.add(update);
  return () => {
    readers.delete(update);
    if (!readers.size) {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    }
  };
}
const snapshot = () => second;
export function dwell(seconds: number) {
  const tone =
    seconds <= 3600
      ? "bg-emerald-100 text-emerald-900"
      : seconds <= 7200
        ? "bg-amber-100 text-amber-900"
        : "bg-red-100 text-red-900";
  const time = [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  return { tone, time };
}
export function Dwell({ start }: { start?: string | Date | null }) {
  const now = useSyncExternalStore(subscribe, snapshot);
  const from = start ? new Date(start).getTime() : NaN;
  if (!Number.isFinite(from)) return <>—</>;
  const { tone, time } = dwell(Math.max(0, now - Math.floor(from / 1000)));
  return (
    <time
      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums ${tone}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {time}
    </time>
  );
}
