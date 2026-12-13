// Share overlapping reads only. Every caller is authorized by its own route
// before joining. Input must include every access boundary used by the query.
const pending = new Map<string, Promise<unknown>>();

export function forgetSharedReads() { pending.clear(); }

export function sharedRead<T>(key: readonly unknown[], run: () => Promise<T>): Promise<T> {
  const id = JSON.stringify(key);
  const existing = pending.get(id);
  if (existing) return existing as Promise<T>;
  if (pending.size >= 256) return run();
  const reading = run().finally(() => {
    if (pending.get(id) === reading) pending.delete(id);
  });
  pending.set(id, reading);
  return reading;
}
