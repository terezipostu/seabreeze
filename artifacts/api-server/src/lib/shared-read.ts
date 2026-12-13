import { createHash } from "node:crypto";

// Ordinary reads only share overlapping work, after per-request authorization.
const pending = new Map<string, Promise<unknown>>();
export type Summary<T = unknown> = { key: readonly unknown[]; run: () => Promise<T> };

// A sign-in or session restore may give the next matching request a head start.
// One use, exact session and scope, no cookies, no persisted results.
const prepared = new Map<string, { reading: Promise<unknown>; expires: number; timer: NodeJS.Timeout }>();

export function forgetSharedReads() {
  pending.clear();
  for (const entry of prepared.values()) clearTimeout(entry.timer);
  prepared.clear();
}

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

function ticket(session: string, key: readonly unknown[]) {
  return createHash("sha256").update(JSON.stringify([session, ...key])).digest("hex");
}

export function prepareSummary(session: string, task: Summary) {
  if (prepared.size >= 12) return;
  const id = ticket(session, task.key);
  if (prepared.has(id)) return;
  const reading = sharedRead(task.key, task.run);
  const discard = () => {
    const current = prepared.get(id);
    if (current?.reading !== reading) return;
    clearTimeout(current.timer);
    prepared.delete(id);
  };
  const ttl = 2500;
  prepared.set(id, { reading, expires: performance.now() + ttl, timer: setTimeout(discard, ttl).unref() });
  void reading.catch(discard);
}

export function readSummary<T>(session: string | undefined, task: Summary<T>): Promise<T> {
  if (session && prepared.size) {
    const id = ticket(session, task.key);
    const entry = prepared.get(id);
    if (entry) {
      clearTimeout(entry.timer);
      prepared.delete(id);
      if (entry.expires > performance.now()) return entry.reading as Promise<T>;
    }
  }
  return sharedRead(task.key, task.run);
}
