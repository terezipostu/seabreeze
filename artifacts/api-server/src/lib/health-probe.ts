/** Concurrent callers share one database readiness query, never a previous result. */
export function createHealthProbe(check: () => Promise<unknown>, timeoutMs = 4_000): () => Promise<boolean> {
  let inFlight: Promise<boolean> | undefined;
  return () => {
    if (inFlight) return inFlight;
    let timer: ReturnType<typeof setTimeout>;
    const actual = Promise.resolve().then(check).then(() => true, () => false);
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    const result = Promise.race([actual, timeout]);
    inFlight = result;
    // A timeout is not cancellation. Keep the same flight until the underlying
    // driver settles so repeated probes cannot accumulate more queued queries.
    void actual.then(() => {
      clearTimeout(timer);
      if (inFlight === result) inFlight = undefined;
    });
    return result;
  };
}
