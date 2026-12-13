// The server enforces a 60 s gap between attempts. Start our window at send
// time so a slow reply cannot extend it. No state is persisted or shared
// across session objects. A refusal says nothing about the next eligible time.
const OPEN_GAP_MS = 60_000;
const requests = new WeakMap<object, { sent: number; result: Promise<number | null> }>();

export function refreshOnOpen(
  session: object,
  start: () => Promise<{ started: boolean }>,
  now: () => number = Date.now,
): Promise<number | null> {
  const sent = now();
  const current = requests.get(session);
  if (current && sent >= current.sent && sent - current.sent < OPEN_GAP_MS) return current.result;

  const result = start().then(
    ({ started }) => started ? now() : null,
    () => null, // The mutation cache still reports transport failures.
  );
  requests.set(session, { sent, result });
  void result.then(confirmed => {
    if (confirmed === null && requests.get(session)?.result === result) requests.delete(session);
  });
  return result;
}

// Reopening midway through a run must not move the fallback reads later.
export function remainingChecks(confirmed: number, now = Date.now()): number[] {
  return [8_000, 30_000].map(ms => ms - Math.max(0, now - confirmed)).filter(ms => ms > 0);
}
