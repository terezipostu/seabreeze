// At local startup the background jobs can occupy every opening connection.
// Prepare one ordinary pool client and release it immediately. A single early
// session request can use that head start rather than opening a second one.
type Pool = {
  readonly idleCount: number;
  readonly waitingCount: number;
  connect(): Promise<{ release(): void }>;
};

export function firstConnection(maxWaitMs = 250) {
  let available: (() => Promise<void> | undefined) | undefined;

  function prepare(pool: Pool) {
    const ready = pool.connect().then(client => client.release(), () => undefined);
    available = () => {
      if (pool.idleCount || pool.waitingCount) return;
      // Never make a slow or unreachable database a startup dependency.
      return new Promise<void>(resolve => {
        const timer = setTimeout(resolve, maxWaitMs);
        void ready.then(() => { clearTimeout(timer); resolve(); });
      });
    };
    return ready.then(() => { available = undefined; });
  }

  function take() {
    const once = available;
    available = undefined;
    return once?.();
  }

  return { prepare, take };
}

export const localConnection = firstConnection();
