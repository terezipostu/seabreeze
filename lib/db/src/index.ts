import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";
import { poolOptions } from "./pool-options";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({ connectionString: process.env.DATABASE_URL, ...poolOptions(process.env) });

// pg removes the failed idle client itself. An unhandled idle-client error
// can otherwise terminate Node; never print the error object or connection URL.
let lastIdleWarning = 0;
pool.on("error", () => {
  const now = Date.now();
  if (lastIdleWarning === 0 || now - lastIdleWarning >= 30_000) {
    lastIdleWarning = now;
    console.warn("[db-pool] Idle connection failed; the driver discarded it.");
  }
});
export const db = drizzle(pool, { schema });

export * from "./schema";
