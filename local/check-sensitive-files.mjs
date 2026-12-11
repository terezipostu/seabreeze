// Read-only check of the Git index. Does not open files, print their contents, or change the index.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

function isPrivate(file) {
  const parts = file.split("/");
  const name = parts.at(-1);
  if (parts.slice(0, -1).some((part) => part === "local-data" || part === "backups")) return true;
  if (name === ".env" || (name.startsWith(".env.") && ![".env.example", ".env.local.example"].includes(name))) return true;
  return /\.(?:dump|pgdump|backup|sql\.gz)$/i.test(name);
}

if (process.argv.includes("--self-test")) {
  for (const file of [".env", ".env.local", "a/.env.production", "artifacts/api-server/local-data/bot/photo", "backups/db.dump", "db.sql.gz", "a/db.backup"]) {
    assert.equal(isPrivate(file), true, file);
  }
  for (const file of [".env.example", ".env.local.example", "a/.env.example", "lib/db/src/index.ts", "docs/backup-guide.md", "src/local-data.ts"]) {
    assert.equal(isPrivate(file), false, file);
  }
  console.log("Private path checks passed.");
} else {
  try {
    const paths = execFileSync("git", ["ls-files", "-z", "--full-name"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }).split("\0").filter(Boolean);
    const blocked = [...new Set(paths.filter(isPrivate))];
    if (blocked.length) {
      console.error("Private runtime/backup paths are tracked or staged. Review these paths locally:");
      for (const file of blocked) console.error(JSON.stringify(file));
      process.exitCode = 1;
    } else {
      console.log("No tracked or staged private runtime/backup paths found.");
    }
  } catch {
    console.error("Git index could not be checked.");
    process.exitCode = 2;
  }
}
