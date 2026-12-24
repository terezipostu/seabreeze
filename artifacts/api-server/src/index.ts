import { reconcileStagingWarehouse } from "./lib/cargo-reconcile";
import { ensureScaleBilling } from "./lib/scale-billing";
import { ensureRecordProjects } from "./lib/record-projects";
import { repairCargoActs } from "./lib/cargo-act-repair";
import { createServer } from "node:http";
import { db, pool } from "@workspace/db";
import app from "./app";
import { localConnection } from "./lib/first-connection";
import { shutdownWork } from "./lib/shutdown-work";
import { createGracefulShutdown } from "./lib/graceful-shutdown";
import { logger } from "./lib/logger";
import { seedIfEmpty } from "./lib/seed";
import { ensureFormLists } from "./lib/form-lists";
import { applyAccountRoster, ensureAccounts } from "./lib/account-roster";
import { applyStaffUpdate } from "./lib/staff-update";
import { retireBotKinds } from "./lib/bot-kind-retire";
import { moveContactsToMainNumber } from "./lib/bot-phone";
import { ensureCentralStaff } from "./lib/central";
import { applyTemporaryAuthority, restoreTemporaryAuthority } from "./lib/temp-authority";
import { startHaulingScheduler, stopHaulingScheduler } from "./lib/hauling/sync";
import { startImports } from "./lib/imports";
import { startHaulingOperations } from "./lib/hauling/operations/resolve";
import { botServices } from "./lib/bot-intake";
import { startBotOutbox, stopBotOutbox } from "./lib/bot-outbox";
import { startBotExpiry, stopBotExpiry } from "./lib/bot-expiry";
import { openDispatches } from "./lib/warehouse-dispatch";
import { backfillRequestCreators } from "./lib/bot-backfill";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

if (process.env.SEABREEZE_LOCAL_POOL === "1" && process.env.SEABREEZE_WARM_CONNECTION !== "0") {
  void shutdownWork.track(localConnection.prepare(pool));
}

shutdownWork.track(seedIfEmpty()
  .then(() => applyAccountRoster())
  .then(() => ensureAccounts())
  .then(() => applyStaffUpdate())
  .then(() => retireBotKinds())
  .then(() => ensureFormLists())
  .then(() => ensureCentralStaff())
  .then(() => backfillRequestCreators())
  .then(() => applyTemporaryAuthority())
  // The owner's orders of 27.11.2026: Ağahüseyn Hüseynov and Şakir Quliyev go back to their earlier states. Safe to repeat; remove after Publish.
  .then(() => restoreTemporaryAuthority(["Ağahüseyn Hüseynov", "Şakir Quliyev"]))
  .then(() => moveContactsToMainNumber())
  .then(() => db.transaction(tx => openDispatches(tx)))
  .catch((err) => logger.error({ err }, "Seed or account roster failed")));
startHaulingScheduler();
if (process.env.PUBLIC_APP_URL === "https://test.sbconstruction.az" && Reflect.get(globalThis, Symbol.for("sbstage-entry-1")) === true) {
  await ensureRecordProjects();
  await ensureScaleBilling();
  await reconcileStagingWarehouse();
  await repairCargoActs("stage");
  await db.transaction(tx => openDispatches(tx));
}

// Keep the ordinary Express behavior; only new requests during a drain are refused.
const server = createServer((req, res) => {
  if (shutdownWork.draining) {
    res.writeHead(503, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", Connection: "close", "Retry-After": "5" });
    res.end(JSON.stringify({ error: "Server dayandırılır. Bir qədər sonra yenidən cəhd edin." }));
    return;
  }
  app(req, res);
});
const shutdown = createGracefulShutdown({
  server,
  work: shutdownWork,
  stopSchedulers: () => {
    stopHaulingScheduler();
    stopBotOutbox();
    stopBotExpiry();
  },
  closeDatabase: () => pool.end(),
});
let stopping = false;
function stop(reason: "SIGINT" | "SIGTERM" | "local-command" | "parent-disconnect"): void {
  if (stopping) return;
  stopping = true;
  logger.info({ event: "shutdown.start", reason }, "Graceful shutdown started");
  void shutdown().then((result) => {
    const code = result === "complete" ? 0 : 1;
    if (code === 0) logger.info({ event: "shutdown.complete" }, "HTTP and tracked work drained; database pool closed");
    else logger.warn({ event: "shutdown.incomplete", result }, "Graceful shutdown incomplete; recovery may be needed on next start");
    // Give the logger a bounded chance to write its final message.
    const fallback = setTimeout(() => process.exit(code), 1000);
    try {
      logger.flush(() => { clearTimeout(fallback); process.exit(code); });
    } catch {
      clearTimeout(fallback);
      process.exit(code);
    }
  });
}
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
if (typeof process.send === "function") {
  process.on("message", (message) => {
    if (message === "seabreeze:shutdown") stop("local-command");
  });
  process.on("disconnect", () => stop("parent-disconnect"));
}
server.on("error", (err) => {
  logger.error({ err }, "Error listening on port");
  process.exit(1);
});
server.listen({ port, host: process.env.SEABREEZE_BIND_HOST?.trim() || undefined }, () => {
  if (shutdownWork.draining) return;
  logger.info({ port }, "Server listening");
  // In the background: nothing waits for it on startup, but shutdown tracks it.
  void shutdownWork.track(startImports());
  void shutdownWork.track(startHaulingOperations());
  startBotOutbox(botServices);
  startBotExpiry(botServices);
});
