import app from "./app";
import { logger } from "./lib/logger";
import { pool } from "@workspace/db";
import { seedIfEmpty } from "./lib/seed";
import { ensureFormLists } from "./lib/form-lists";
import { applyAccountRoster, ensureAccounts } from "./lib/account-roster";
import { applyStaffUpdate } from "./lib/staff-update";
import { retireBotKinds } from "./lib/bot-kind-retire";
import { moveContactsToMainNumber } from "./lib/bot-phone";
import { ensureCentralStaff } from "./lib/central";
import { applyTemporaryAuthority, restoreTemporaryAuthority } from "./lib/temp-authority";
import { startHaulingScheduler } from "./lib/hauling/sync";
import { startImports } from "./lib/imports";
import { startHaulingOperations } from "./lib/hauling/operations/resolve";
import { botServices } from "./lib/bot-intake";
import { startBotOutbox } from "./lib/bot-outbox";
import { startBotExpiry } from "./lib/bot-expiry";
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

seedIfEmpty()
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
  .catch((err) => logger.error({ err }, "Seed or account roster failed"));
startHaulingScheduler();

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  // Observe the existing pool without extra SQL or any public diagnostics route.
  // No timer keeps the process alive. Normal traffic is logged only on opt-in.
  const poolMetrics = setInterval(() => {
    const counts = { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount };
    if (counts.waiting > 0) logger.warn({ event: "db.pool.waiting", ...counts }, "Database pool has queued requests");
    else if (process.env.SEABREEZE_DB_POOL_METRICS === "1") logger.info({ event: "db.pool.metrics", ...counts }, "Database pool metrics");
  }, 30_000);
  poolMetrics.unref();
  // In the background: nothing waits for it, and it reports its own failures.
  void startImports();
  void startHaulingOperations();
  startBotOutbox(botServices);
  startBotExpiry(botServices);
});
