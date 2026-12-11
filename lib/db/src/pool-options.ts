import type { PoolConfig } from "pg";

function integer(env: NodeJS.ProcessEnv, key: string, fallback: number, min: number, max: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be an integer between ${min} and ${max}`);
  }
  return value;
}

/** Keep pg's current sizing/timeout defaults; tune only after measuring the pool. */
export function poolOptions(env: NodeJS.ProcessEnv): PoolConfig {
  return {
    max: integer(env, "SEABREEZE_DB_POOL_MAX", 10, 1, 50),
    idleTimeoutMillis: integer(env, "SEABREEZE_DB_IDLE_MS", 10_000, 1_000, 120_000),
    connectionTimeoutMillis: integer(env, "SEABREEZE_DB_CONNECT_MS", 0, 0, 60_000),
    // TCP keepalive helps detect stale network connections. It is not a query timeout.
    keepAlive: true,
  };
}
