import { test } from "node:test";
import assert from "node:assert/strict";
import { securityEvent } from "./security-audit";

const at = new Date("2026-01-01T00:00:00Z");
const actor = { id: 17, role: "super_admin" };
const event = (method: string, url: string, status: number, who?: typeof actor) =>
  securityEvent({ method, url, status, actor: who, at });

test("login, logout, password change and denied access use fixed labels", () => {
  assert.equal(event("POST", "/api/auth/login", 200, actor)?.outcome, "success");
  assert.equal(event("POST", "/api/auth/login", 401)?.action, "auth.login");
  assert.equal(event("POST", "/api/auth/password", 429, actor)?.outcome, "denied");
  assert.equal(event("POST", "/api/auth/logout", 204, actor)?.action, "auth.logout");
  assert.equal(event("GET", "/api/reports", 403)?.action, "access.denied");
  assert.equal(event("POST", "/api/bot/webhook", 403)?.action, "bot.webhook_denied");
});
test("privileged changes and destructive operations are visible separately", () => {
  assert.equal(event("POST", "/api/system/scale-wipe", 200, actor)?.action, "system.scale_wipe");
  assert.equal(event("POST", "/api/system/initial-reset", 500, actor)?.outcome, "failed");
  assert.equal(event("GET", "/api/system/initial-reset/export", 200, actor)?.action, "system.reset_export");
  assert.equal(event("DELETE", "/api/records/42", 204, actor)?.targetId, 42);
  assert.equal(event("PATCH", "/api/users/9", 200, actor)?.action, "account.update");
  assert.equal(event("POST", "/api/devices/4/reject", 204, actor)?.targetId, 4);
  assert.equal(event("PUT", "/api/settings", 200, actor)?.action, "privileged.write");
});
test("ordinary successful reads and writes do not flood the journal", () => {
  assert.equal(event("GET", "/api/healthz", 200), null);
  assert.equal(event("GET", "/api/records", 200, actor), null);
  assert.equal(event("POST", "/api/records", 201, { id: 2, role: "op_1c" }), null);
  assert.equal(event("POST", "/api/bot/webhook", 200), null);
});
test("unknown path and query values never enter audit output", () => {
  const e = event("GET", "/api/private-token-test?password=not-a-real-password", 403);
  assert.ok(e);
  assert.equal(e.action, "access.denied");
  assert.equal(e.actorId, null);
  assert.doesNotMatch(JSON.stringify(e), /private-token-test|not-a-real-password|password=/);
  assert.equal(event("POST", "/api/auth/login", 200, { id: 2, role: "unexpected-input" })?.actorRole, null);
});
