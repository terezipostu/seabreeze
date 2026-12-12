import bcrypt from "bcryptjs";

/** Credentials for historical one-time migrations only; never print their values. */
export async function legacyAccountHashes(
  entries: readonly { username: string }[],
  supplied?: ReadonlyMap<string, string>,
): Promise<Map<string, string>> {
  const missing = () => new Error("Legacy account migration requires private passwords for every account; no account changes were made.");
  let lookup: (username: string) => unknown;
  if (supplied !== undefined) {
    lookup = username => supplied.get(username);
  } else {
    const raw = process.env.SEABREEZE_LEGACY_ACCOUNT_PASSWORDS_JSON;
    if (!raw) throw missing();
    let parsed: unknown;
    try { parsed = JSON.parse(raw); }
    catch { throw missing(); }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw missing();
    const values = parsed as Record<string, unknown>;
    lookup = username => Object.prototype.hasOwnProperty.call(values, username) ? values[username] : undefined;
  }
  // Validate every password first, without insecure defaults or partial provisioning.
  const values = entries.map(entry => {
    const password = lookup(entry.username);
    if (typeof password !== "string" || password.length === 0 || Buffer.byteLength(password, "utf8") > 72) throw missing();
    return { username: entry.username, password };
  });
  const hashes = new Map<string, string>();
  for (const entry of values) hashes.set(entry.username, await bcrypt.hash(entry.password, 10));
  return hashes;
}
