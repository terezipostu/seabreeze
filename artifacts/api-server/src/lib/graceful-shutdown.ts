import { closeLiveStreams } from "./live-updates";
import type { Server } from "node:http";
import type { ShutdownWork } from "./shutdown-work";

export const SHUTDOWN_TIMEOUT_MS = 120_000;
export type ShutdownResult = "complete" | "timeout" | "error";

function closeHttp(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => {
      if (err && (err as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING") reject(err);
      else resolve();
    });
    // Also release idle keep-alive sockets on older supported Node versions.
    server.closeIdleConnections();
  });
}

/**
 * Reject new work at the HTTP entry point, stop scheduled producers, wait for
 * open HTTP connections and explicitly tracked background work, THEN end the
 * pool. Deadline covers the whole drain. On timeout the caller exits nonzero;
 * durable jobs use their existing interrupted-run recovery on next start.
 */
export function createGracefulShutdown(options: {
  server: Server;
  work: ShutdownWork;
  stopSchedulers: () => void;
  closeDatabase: () => Promise<void>;
  timeoutMs?: number;
}): () => Promise<ShutdownResult> {
  let result: Promise<ShutdownResult> | undefined;
  return () => {
    if (result) return result;
    options.work.begin();
    let timedOut = false;
    let timer: NodeJS.Timeout;
    const timeout = new Promise<ShutdownResult>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        resolve("timeout");
      }, options.timeoutMs ?? SHUTDOWN_TIMEOUT_MS);
    });
    const drain = (async (): Promise<ShutdownResult> => {
      try {
        options.stopSchedulers();
        closeLiveStreams();
        await closeHttp(options.server);
        if (timedOut) return "timeout";
        await options.work.idle();
        if (timedOut) return "timeout";
        await options.closeDatabase();
        return timedOut ? "timeout" : "complete";
      } catch {
        return "error";
      }
    })();
    result = Promise.race([drain, timeout]).finally(() => clearTimeout(timer));
    return result;
  };
}
