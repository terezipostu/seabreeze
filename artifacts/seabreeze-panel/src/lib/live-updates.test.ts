import test from "node:test";
import assert from "node:assert/strict";
import { affected, liveInterval } from "./live-updates";

test("live hints select only their read models and fail back to polling", () => {
  assert.equal(liveInterval(5000)(), 5000);
  assert.ok(affected("/api/records/on-site", ["scale"]));
  assert.ok(affected("/api/bot/requests/count", ["requests"]));
  assert.ok(affected("/api/warehouse/requests", ["requests"]));
  assert.ok(affected("/api/hauling/dashboard", ["hauling"]));
  assert.ok(!affected("/api/hauling/contractor-reports", ["hauling"]));
  assert.ok(!affected("/api/auth/me", ["requests", "scale", "hauling", "__proto__"]));
  assert.ok(!affected("/api/records", ["hauling"]));
});
