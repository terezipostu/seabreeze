import { pool } from "@workspace/db";
import { cleanName } from "./text";

export const aliasKey = (s: string) =>
  s.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("az");
let names = new Map<string, string>();
let ready: Promise<void> | undefined;

// Load before any registration or import lookup. The live importer runs
// with the service stopped. The staging transaction refreshes after commit.
export function installAliases(rows: { source: string; target: string }[]) {
  names = new Map(rows.map((r) => [aliasKey(r.source), r.target]));
  ready = Promise.resolve();
}
export function ensureAliases() {
  return (ready ??= (async () => {
    const {
      rows: [state],
    } = await pool.query(
      "select to_regclass('sb_registration.catalog_aliases') as available",
    );
    if (state.available)
      installAliases(
        (
          await pool.query(
            "select source,target from sb_registration.catalog_aliases",
          )
        ).rows,
      );
  })().catch((e) => {
    ready = undefined;
    throw e;
  }));
}
export function catalogName(raw?: string | null) {
  const value = cleanName(raw);
  return value && (names.get(aliasKey(value)) ?? value);
}
export function canonicalLabel(s: string) {
  return names.get(aliasKey(s)) ?? s;
}
export function isReservedLabel(s: string) {
  return names.has(aliasKey(s));
}
