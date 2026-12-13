/**
 * Known asynchronous work that can outlive its HTTP response. Tracking does
 * not alter its result, retry policy, or error handling. Stop producers
 * before awaiting idle so no recurring timer can create a new batch.
 */
export class ShutdownWork {
  private readonly pending = new Set<Promise<unknown>>();
  private stopping = false;
  get draining(): boolean { return this.stopping; }
  begin(): void { this.stopping = true; }

  track<T>(work: Promise<T>): Promise<T> {
    this.pending.add(work);
    // Observe rejection for bookkeeping; preserve the original promise for callers.
    void work.then(() => this.pending.delete(work), () => this.pending.delete(work));
    return work;
  }

  async idle(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.allSettled([...this.pending]);
    }
  }
}

export const shutdownWork = new ShutdownWork();
