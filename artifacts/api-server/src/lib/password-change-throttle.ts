/** Limits only authenticated current-password guesses; does not block login or other work. */
export const PASSWORD_FAILURE_LIMIT = 8;
export const PASSWORD_FAILURE_WINDOW_MS = 15 * 60_000;
export const PASSWORD_LOCK_MS = 5 * 60_000;

type Failure = { count: number; since: number; until: number };

export function createPasswordChangeThrottle() {
  const failures = new Map<number, Failure>();
  let nextSweep = 0;
  function prune(now: number) {
    if (now < nextSweep) return;
    nextSweep = now + 60_000;
    for (const [id, f] of failures) {
      if (f.until ? f.until <= now : now - f.since >= PASSWORD_FAILURE_WINDOW_MS) failures.delete(id);
    }
  }
  function current(id: number, now: number): Failure | undefined {
    prune(now);
    const f = failures.get(id);
    if (f && (f.until ? f.until <= now : now - f.since >= PASSWORD_FAILURE_WINDOW_MS)) {
      failures.delete(id);
      return undefined;
    }
    return f;
  }
  return {
    locked(id: number, now = Date.now()) {
      return (current(id, now)?.until ?? 0) > now;
    },
    fail(id: number, now = Date.now()) {
      const f = current(id, now) ?? { count: 0, since: now, until: 0 };
      if (f.until > now) return; // concurrent failures must not extend an existing lock
      if (++f.count >= PASSWORD_FAILURE_LIMIT) f.until = now + PASSWORD_LOCK_MS;
      failures.set(id, f);
    },
    clear(id: number) { failures.delete(id); },
  };
}
