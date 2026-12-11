import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { createHealthProbe } from "../lib/health-probe";

const router: IRouter = Router();
const probe = createHealthProbe(() => db.execute(sql`select 1`));

router.get("/healthz", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!(await probe())) {
    res.status(503).json({ status: "unavailable" });
    return;
  }
  res.json(HealthCheckResponse.parse({ status: "ok" }));
});

export default router;
