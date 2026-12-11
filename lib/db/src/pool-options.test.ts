import { test } from "node:test";
import assert from "node:assert/strict";
import { poolOptions } from "./pool-options";

test("preserves pool size and timeout defaults and enables TCP keepalive", () => {
  assert.deepEqual(poolOptions({}), { max: 10, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 0, keepAlive: true });
});
test("explicit bounded settings can be used without modifying the connection URL", () => {
  assert.deepEqual(poolOptions({ SEABREEZE_DB_POOL_MAX: "5", SEABREEZE_DB_IDLE_MS: "30000", SEABREEZE_DB_CONNECT_MS: "12000" }), {
    max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 12_000, keepAlive: true,
  });
});
test("invalid settings fail safely and never disclose supplied values", () => {
  for (const [key, value] of [
    ["SEABREEZE_DB_POOL_MAX", "0"], ["SEABREEZE_DB_POOL_MAX", "51"],
    ["SEABREEZE_DB_POOL_MAX", "1.5"], ["SEABREEZE_DB_POOL_MAX", "1e1"],
    ["SEABREEZE_DB_IDLE_MS", "0"], ["SEABREEZE_DB_CONNECT_MS", "-1"],
    ["SEABREEZE_DB_POOL_MAX", "not-a-real-secret"],
  ] as const) {
    assert.throws(() => poolOptions({ [key]: value }), (err: unknown) => err instanceof Error && err.message.includes(key) && !err.message.includes("not-a-real-secret"));
  }
});
