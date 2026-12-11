import type { RequestHandler } from "express";
import { performance } from "node:perf_hooks";
import { pool } from "@workspace/db";
import { logger } from "./logger";
import { RequestStats, routeLabel } from "./performance-stats";

const INTERVAL_MS = 60_000;
const mib = (bytes: number) => Math.round(bytes / 1024 / 1024 * 10) / 10;

/** Opt-in passive monitor. No additional SQL, files, public endpoint or request data. */
export function createPerformanceMonitor(): RequestHandler {
  if (process.env.SEABREEZE_PERF_METRICS !== "1") return (_req, _res, next) => next();
  const stats = new RequestStats();
  let lastTime = performance.now();
  let lastCpu = process.cpuUsage();
  let lastLoop = performance.eventLoopUtilization();
  const timer = setInterval(() => {
    const now = performance.now();
    const cpu = process.cpuUsage();
    const loop = performance.eventLoopUtilization();
    const intervalMs = Math.max(1, now - lastTime);
    const cpuMicros = cpu.user - lastCpu.user + cpu.system - lastCpu.system;
    const loopDelta = performance.eventLoopUtilization(loop, lastLoop);
    const memory = process.memoryUsage();
    lastTime = now;
    lastCpu = cpu;
    lastLoop = loop;
    logger.info({
      event: "perf.summary", intervalMs: Math.round(intervalMs),
      cpuOneCorePct: Math.round(cpuMicros / (intervalMs * 1000) * 1000) / 10,
      rssMiB: mib(memory.rss), heapUsedMiB: mib(memory.heapUsed),
      heapTotalMiB: mib(memory.heapTotal), externalMiB: mib(memory.external),
      eventLoopPct: Math.round(loopDelta.utilization * 1000) / 10,
      pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount },
      routes: stats.drain(),
    }, "Performance summary");
  }, INTERVAL_MS);
  timer.unref();
  return (req, res, next) => {
    const label = routeLabel(req.method, req.path);
    const start = performance.now();
    let finished = false;
    const record = (status: number | null) => {
      if (finished) return;
      finished = true;
      res.removeListener("finish", onFinish);
      res.removeListener("close", onClose);
      stats.observe(label, performance.now() - start, status);
    };
    const onFinish = () => record(res.statusCode);
    const onClose = () => record(res.writableFinished ? res.statusCode : null);
    res.once("finish", onFinish);
    res.once("close", onClose);
    next();
  };
}
