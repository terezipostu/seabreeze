import { test } from "node:test";
import assert from "node:assert/strict";
import { createPasswordChangeThrottle, PASSWORD_FAILURE_LIMIT as limit, PASSWORD_LOCK_MS as lock, PASSWORD_FAILURE_WINDOW_MS as window } from "./password-change-throttle";

const t = 1_000_000;
test("threshold, user isolation, lock expiry and no extension", () => {
  const x = createPasswordChangeThrottle();
  for (let i = 0; i < limit - 1; i++) x.fail(1, t + i);
  assert.equal(x.locked(1, t + limit), false);
  x.fail(1, t + limit);
  assert.equal(x.locked(1, t + limit), true);
  assert.equal(x.locked(2, t + limit), false);
  x.fail(1, t + limit + 100);
  assert.equal(x.locked(1, t + limit + lock), false);
  x.fail(1, t + limit + lock);
  assert.equal(x.locked(1, t + limit + lock + 1), false);
});
test("failure window expiry and clearing after a correct password", () => {
  const y = createPasswordChangeThrottle();
  for (let i = 0; i < limit - 1; i++) y.fail(1, t + i);
  y.fail(1, t + window);
  assert.equal(y.locked(1, t + window), false);
  const z = createPasswordChangeThrottle();
  for (let i = 0; i < limit - 1; i++) z.fail(1, t + i);
  z.clear(1);
  z.fail(1, t + limit);
  assert.equal(z.locked(1, t + limit), false);
});
