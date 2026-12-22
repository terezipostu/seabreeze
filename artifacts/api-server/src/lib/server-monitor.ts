import os from "node:os";
import { connect } from "node:tls";
import { readFile, statfs } from "node:fs/promises";
import { pool } from "@workspace/db";
import { ORIGIN } from "./writing-policy";
import { probeWhatsApp } from "./bot-transport";

function ticks() {
  let idle = 0,
    sum = 0;
  for (const { times } of os.cpus()) {
    idle += times.idle;
    sum += Object.values(times).reduce((a, b) => a + b, 0);
  }
  return { idle, sum };
}
let prev = ticks(),
  cpu: number | null = null,
  last = Date.now();
function sampleCpu() {
  if (Date.now() - last < 1000) return cpu;
  const next = ticks();
  const delta = next.sum - prev.sum;
  if (delta > 0)
    cpu = Math.min(
      100,
      Math.max(
        0,
        Math.round((1 - (next.idle - prev.idle) / delta) * 1000) / 10,
      ),
    );
  prev = next;
  last = Date.now();
  return cpu;
}
function certificate() {
  return new Promise<number | null>((resolve) => {
    const socket = connect({
      host: "127.0.0.1",
      port: 443,
      servername: new URL(ORIGIN).hostname,
      timeout: 3000,
    });
    const finish = (value: number | null) => {
      socket.destroy();
      resolve(value);
    };
    socket.once("secureConnect", () => {
      const time = Date.parse(socket.getPeerCertificate().valid_to);
      finish(Number.isFinite(time) ? time : null);
    });
    socket.once("error", () => finish(null));
    socket.once("timeout", () => finish(null));
    socket.once("close", () => resolve(null));
  }).catch(() => null);
}
async function lastBackup() {
  try {
    // The API can only read the verified timestamp, never the dump or key files.
    const seconds = Number(await readFile("/run/sbc-monitor/backup", "utf8"));
    return seconds > 0 && seconds * 1000 <= Date.now() ? seconds * 1000 : null;
  } catch {
    return null;
  }
}
let checks: Promise<[number | null, boolean | null, number | null]> | undefined,
  retryAt = 0;
function external(live: boolean) {
  if (!checks || Date.now() >= retryAt) {
    retryAt = Date.now() + 60000;
    checks = Promise.all([
      live ? certificate() : null,
      live ? probeWhatsApp() : null,
      live ? lastBackup() : null,
    ]);
  }
  return checks;
}
export async function monitor() {
  const start = performance.now();
  const {
    rows: [info],
  } = await pool.query(`select current_database()='seabreeze_live' as live,
    (select finished_at from public.hauling_sync_runs where status='ok' and trigger='interval'
      order by started_at desc limit 1) as last_sync,
    (select status from public.hauling_sync_runs where trigger='interval' and status<>'running'
      order by started_at desc limit 1) as last_state`);
  const dbMs = Math.round((performance.now() - start) * 10) / 10;
  const live =
    info.live &&
    ORIGIN === "https://sbconstruction.az" &&
    process.env.PUBLIC_APP_URL === ORIGIN;
  const [disk, [ssl, bot, backup]] = await Promise.all([
    statfs("/").catch(() => null),
    external(live),
  ]);
  const syncAt: number | null =
    live && info.last_sync ? +new Date(info.last_sync) : null;
  return {
    at: Date.now(),
    live,
    cpu: sampleCpu(),
    ram: os.totalmem() - os.freemem(),
    total: os.totalmem(),
    free: disk && disk.bavail * disk.bsize,
    size: disk && disk.blocks * disk.bsize,
    dbMs,
    ssl,
    bot,
    backup,
    syncAt,
    sync: live
      ? Boolean(
          syncAt &&
          Date.now() - syncAt < 15 * 60000 &&
          info.last_state === "ok",
        )
      : null,
  };
}
