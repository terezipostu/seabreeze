import type { RequestHandler } from "express";
import { appendFile, realpath, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

export type SecurityEvent = {
  version: 1;
  at: string;
  action: string;
  method: string;
  status: number;
  outcome: "success" | "denied" | "failed";
  actorId: number | null;
  actorRole: string | null;
  targetId: number | null;
};

type Input = {
  method: string;
  url: string;
  status: number;
  actor?: { id: number; role: string };
  at?: Date;
};

const MUTATIONS = new Set(["POST", "PATCH", "PUT", "DELETE"]);
const AUTH_ROLES = new Set(["super_admin", "admin", "manager", "top_manager", "op_1c", "op_excel", "project_manager", "site_chief", "site_storekeeper", "chief_storekeeper", "material_coordinator", "warehouse_inspector", "work_executor", "storekeeper_assistant"]);

function numericId(raw: string | undefined): number | null {
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Allowlisted labels only: no raw paths, query strings, request bodies, cookies, tokens, IPs or usernames. */
export function securityEvent(input: Input): SecurityEvent | null {
  const method = input.method.toUpperCase();
  const route = (input.url.split("?")[0] ?? "").replace(/\/+$/, "").toLowerCase();
  if (!route.startsWith("/api/")) return null;
  let action: string | undefined;
  let targetId: number | null = null;
  const denied = [401, 403, 429].includes(input.status);
  const user = /^\/api\/users\/(\d+)$/.exec(route);
  const device = /^\/api\/devices\/(\d+)\/(approve|reject|unblock)$/.exec(route);
  const record = /^\/api\/records\/(\d+)$/.exec(route);

  if (method === "POST" && route === "/api/auth/login") action = "auth.login";
  else if (method === "POST" && route === "/api/auth/logout") action = "auth.logout";
  else if (method === "POST" && route === "/api/auth/password") action = "auth.password_change";
  else if (method === "POST" && route === "/api/users") action = "account.create";
  else if (method === "PATCH" && user) { action = "account.update"; targetId = numericId(user[1]); }
  else if (method === "POST" && device) { action = "device." + device[2]; targetId = numericId(device[1]); }
  else if (method === "DELETE" && record) { action = "record.delete"; targetId = numericId(record[1]); }
  else if (method === "POST" && route === "/api/system/initial-reset") action = "system.initial_reset";
  else if (method === "GET" && route === "/api/system/initial-reset/export") action = "system.reset_export";
  else if (method === "POST" && route === "/api/system/scale-wipe") action = "system.scale_wipe";
  else if (route === "/api/bot/webhook" && denied) action = "bot.webhook_denied";
  else if (denied) action = "access.denied";
  else if (input.actor?.role === "super_admin" && MUTATIONS.has(method)) action = "privileged.write";
  if (!action) return null;

  return {
    version: 1, at: (input.at ?? new Date()).toISOString(), action,
    method: ["GET", "HEAD", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"].includes(method) ? method : "OTHER",
    status: input.status,
    outcome: input.status >= 200 && input.status < 300 ? "success" : denied ? "denied" : "failed",
    actorId: numericId(String(input.actor?.id ?? "")),
    actorRole: input.actor && AUTH_ROLES.has(input.actor.role) ? input.actor.role : null,
    targetId,
  };
}

/** Observes finished HTTP responses; no changes to business decisions or response bodies. */
export function observeSecurity(emit: (event: SecurityEvent) => void): RequestHandler {
  return (req, res, next) => {
    res.once("finish", () => {
      try {
        const event = securityEvent({ method: req.method, url: req.originalUrl, status: res.statusCode, actor: req.user });
        if (event) emit(event);
      } catch {
        // Audit must not interrupt the business request. The configured sink reports its own failures.
      }
    });
    next();
  };
}

function inside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep));
}

function checkoutRoot(): string {
  let current = process.cwd();
  while (true) {
    if (existsSync(path.join(current, ".git"))) return current;
    const parent = path.dirname(current);
    if (parent === current) return process.cwd();
    current = parent;
  }
}

/**
 * Optional separate daily JSONL files in a pre-created protected directory outside the checkout.
 * Bounded serial queue, append only; no database, no retention deletion, no response wait.
 * Not tamper-proof or guaranteed durable on crash. Use an external protected sink for that.
 */
export function createSecurityFileSink(directory: string | undefined, warn: () => void): ((event: SecurityEvent) => void) | undefined {
  if (!directory) return undefined;
  let pending = 0;
  let tail = Promise.resolve();
  let lastWarning = 0;
  const warnLimited = () => {
    if (Date.now() - lastWarning >= 60_000) {
      lastWarning = Date.now();
      try { warn(); } catch { /* never affect requests */ }
    }
  };
  return (event) => {
    if (pending >= 256) { warnLimited(); return; }
    pending++;
    tail = tail.then(async () => {
      if (!path.isAbsolute(directory)) throw new Error("absolute audit directory required");
      const dir = await realpath(directory);
      const repo = await realpath(checkoutRoot());
      if (inside(repo, dir) || !(await stat(dir)).isDirectory()) throw new Error("external audit directory required");
      const day = event.at.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("invalid audit date");
      await appendFile(path.join(dir, "security-" + day + ".jsonl"), JSON.stringify(event) + "\n", { encoding: "utf8", flag: "a", mode: 0o600 });
    }).catch(warnLimited).finally(() => { pending--; });
  };
}
