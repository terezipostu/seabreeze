// Display clocks only. Hardware, durable writes and connectivity are independent.
export function visibleClock(tick: () => void, ms: number) {
  let timer: number | undefined;
  function resume() {
    window.clearInterval(timer);
    if (document.hidden) return;
    tick(); // read real time instead of counting missed ticks
    timer = window.setInterval(tick, ms);
  }
  document.addEventListener("visibilitychange", resume);
  resume();
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", resume);
  };
}
