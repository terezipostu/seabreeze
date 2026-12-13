import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

// The local panel often connects over a WAN. Retain recently used sockets
// across short pauses without reserving clients or increasing the pool limit.
const localPanel = process.env.SEABREEZE_LOCAL_POOL === "1";
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ...(localPanel ? { idleTimeoutMillis: 120_000, keepAlive: true } : {}),
});
if (localPanel) {
  // pg removes disconnected idle clients. Do not print driver errors which
  // may contain credentials. Active query failures still go to the caller.
  pool.on("error", () => console.warn("Bazanın boş bağlantısı bağlandı."));
}
export const db = drizzle(pool, { schema });

export * from "./schema";
