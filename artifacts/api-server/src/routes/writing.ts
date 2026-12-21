import { Router, type ErrorRequestHandler, type IRouter, type RequestHandler } from "express";
import { requireAuth } from "../lib/auth";
import { HttpError } from "../lib/http-error";
import { ORIGIN, object, requireValid, spelling } from "../lib/writing-policy";
import { adminSnapshot, deleteEntry, dictionary, ensureWriting, logEvents, saveEntry, setSettings, suggest } from "../lib/writing-store";

const forbidden = () => new HttpError(403, "Bu əməliyyat üçün icazəniz yoxdur");
const admin: RequestHandler = (req, _res, next) => {
  const role = req.user?.role;
  next(role === "admin" || role === "super_admin" ? undefined : forbidden());
};
function idOf(value: unknown) {
  requireValid(typeof value === "string" && /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647);
  return Number(value);
}

// An optional assistant must never cause registration failures. No request
// bodies, query parameters, driver errors or data-bearing SQL are logged.
const writingError: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) res.status(err.status).json({ error: err.message });
  else if (err?.code === "23505") res.status(409).json({ error: "Bu ad artıq mövcuddur" });
  else res.status(503).json({ error: "Xidmət müvəqqəti əlçatan deyil" });
};

export function writingRoutes(ready: () => Promise<void>): IRouter {
  const router = Router();
  router.use(requireAuth, async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (!["admin", "super_admin", "op_1c", "op_excel"].includes(req.user!.role)) throw forbidden();
    if (!["GET", "HEAD"].includes(req.method) && (req.get("origin") !== ORIGIN ||
          (req.method !== "DELETE" && !req.is("application/json")))) throw forbidden();
    await ready();
    next();
  });
  router.get("/dictionary", async (_req, res) => { res.json(await dictionary()); });
  router.post("/suggest", async (req, res) => {
    const { kind, original } = object(req.body);
    requireValid(typeof kind === "string" && ["make","material","project"].includes(kind));
    res.json(await suggest(kind, spelling(original)));
  });
  router.post("/events", async (req, res) => {
    await logEvents(object(req.body).events);
    res.json({ ok: true });
  });

  router.use(admin);
  router.get("/admin", async (_req, res) => { res.json(await adminSnapshot()); });
  router.patch("/settings", async (req, res) => {
    await setSettings(object(req.body));
    res.json({ ok: true });
  });
  router.post("/entries", async (req, res) => {
    await saveEntry(object(req.body));
    res.json({ ok: true });
  });
  router.patch("/entries/:id", async (req, res) => {
    await saveEntry(object(req.body), idOf(req.params.id));
    res.json({ ok: true });
  });
  router.delete("/entries/:id", async (req, res) => {
    await deleteEntry(idOf(req.params.id));
    res.json({ ok: true });
  });

  router.use(writingError);
  return router;
}

export default writingRoutes(ensureWriting);
