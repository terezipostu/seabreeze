import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

export async function installRegistrationGuard(connectionString) {
  const { Client } = createRequire(new URL("../lib/db/package.json", import.meta.url))("pg");
  const client = new Client({ connectionString, connectionTimeoutMillis: 10000,
    statement_timeout: 10000, application_name: "seabreeze-registration" });
  await client.connect();
  try {
    await client.query(readFileSync(new URL("./registration-guard.sql", import.meta.url), "utf8"));
  } finally {
    await client.end();
  }
}
