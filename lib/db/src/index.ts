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
// The VPS runs repeated short, complex statements. Avoid recompiling each
// one with LLVM. Match staging for this application's connections only,
// preserving explicit PostgreSQL options and other deployments.
const vps = localPanel && process.env.NODE_ENV === "production" &&
  (process.env.PUBLIC_APP_URL === "https://sbconstruction.az" ||
   process.env.PUBLIC_APP_URL === "https://test.sbconstruction.az");
const appOptions = vps && !process.env.PGOPTIONS && !/[?&]options=/i.test(process.env.DATABASE_URL)
  ? { options: "-c jit=off" } : {};
export const pool = new Pool({
  ...appOptions,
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
