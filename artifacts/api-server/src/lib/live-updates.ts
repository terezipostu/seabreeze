import { recordAdmin } from "./record-admin";
import { forgetSharedReads } from "./shared-read";
import type { RequestHandler, Response } from "express";
import { hasPermission, type Permission } from "./permissions";

// Data-free hints only. All reads still go through the ordinary authenticated endpoints.
const scope = {
  scale: ["records.view", "dashboard.full", "dashboard.shift", "corrections.review"],
  prints: ["records.view", "records.print"],
  requests: ["bot.requests.view", "cargo.view", "warehouse.view", "myrequests.view"],
  hauling: ["hauling.view"],
} satisfies Record<string, Permission[]>;
type Topic = keyof typeof scope | "billing";
const clients = new Map<Response, Set<Topic>>();
const pending = new Set<Topic>();
let flush: NodeJS.Timeout | undefined;

export function changed(topic: Topic) {
  if (topic !== "billing") forgetSharedReads();
  if (!clients.size) return;
  pending.add(topic);
  flush ??= setTimeout(() => {
    flush = undefined;
    for (const [res, allowed] of clients) {
      const topics = [...pending].filter(k => allowed.has(k));
      if (topics.length && !res.write("data: " + topics.join(",") + "\n\n")) res.end();
    }
    pending.clear();
  }, 120).unref();
}

export function closeLiveStreams() {
  clearTimeout(flush);
  flush = undefined;
  pending.clear();
  for (const res of clients.keys()) res.end();
  clients.clear();
}

export const subscribe: RequestHandler = (req, res) => {
  const allowed = new Set<Topic>((Object.keys(scope) as (keyof typeof scope)[]).filter(k =>
    scope[k].some(permission => hasPermission(req.user!, permission))));
  if (recordAdmin(req.user!)) allowed.add("billing");
  if (!allowed.size) {
    res.status(403).json({ error: "Bu əməliyyat üçün icazəniz yoxdur" });
    return;
  }
  // JSON clients and plain navigations must never occupy a streaming socket.
  if (!req.get("Accept")?.toLowerCase().split(",").some(t => t.trim() === "text/event-stream")) {
    res.status(406).end();
    return;
  }
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "private, no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  res.write("data: ready\n\n");
  clients.set(res, allowed);
  // Bound connection lifetime for fresh authentication and permissions.
  let ticks = 0;
  const timer = setInterval(() => {
    if (++ticks >= 12 || !res.write("data: ping\n\n")) res.end();
  }, 20_000).unref();
  res.once("close", () => { clients.delete(res); clearInterval(timer); });
};

export const notifyWrites: RequestHandler = (req, res, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    if (/^\/scale-billing(?:\/|$)/.test(req.path)) return next(); // Admin-only ledger events come from the route.
    res.once("finish", () => { if (res.statusCode < 300) forgetSharedReads(); });
    // A reserved number or a logged print does not change shipments, stock
    // or weights. Refresh print histories without broadcasting a record ID.
    if (req.method === "POST") {
      if (/^\/offline\/receipt-ranges\/?$/.test(req.path)) return next();
      const print = /^\/records\/\d+\/receipt-prints\/?$/.test(req.path) ||
        (/^\/offline\/operations\/?$/.test(req.path) && req.body?.kind === "print");
      if (print) {
        res.once("finish", () => { if (res.statusCode >= 200 && res.statusCode < 300) changed("prints"); });
        return next();
      }
    }
    const group = req.path.split("/")[1];
    const scale = ["records", "correction-requests", "offline"].includes(group);
    const catalog = group === "projects" || group === "products";
    const requests = ["bot", "warehouse", "cargo", "my"].includes(group);
    const hauling = group === "hauling" && !/^\/hauling\/refresh\/?$/.test(req.path);
    if (scale || requests || hauling || catalog) res.once("finish", () => {
      if (res.statusCode < 200 || res.statusCode >= 300) return;
      if (scale || requests) { changed("scale"); changed("requests"); }
      if (catalog) {
        changed("scale");
        if (group === "products") changed("requests");
      }
      if (hauling) changed("hauling");
    });
  }
  next();
};
