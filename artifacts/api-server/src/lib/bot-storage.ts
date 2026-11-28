import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { HttpError } from "./http-error";

export interface BotStorage {
  configured(): boolean;
  put(key: string, bytes: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

async function storageFetch(url: string, init: RequestInit): Promise<Response> {
  try { return await fetch(url, init); }
  catch {
    // A signed URL is a temporary credential. Never propagate an upstream
    // network exception that might include it to the generic error logger.
    throw new HttpError(503, "Sənəd yaddaşı əlçatan deyil");
  }
}

/** Server-only signed URLs. They never reach the browser or the database. */
async function sign(key: string, method: "PUT" | "GET" | "DELETE"): Promise<string> {
  const root = process.env["PRIVATE_OBJECT_DIR"]?.replace(/\/$/, "");
  if (!root) throw new HttpError(503, "Sənəd saxlanması qoşulmayıb");
  if (!/^bot\/[a-f0-9]{64}$/.test(key)) throw new Error("Invalid bot object key");
  const [bucket, ...parts] = root.replace(/^\//, "").split("/");
  const response = await storageFetch("http://127.0.0.1:1106/object-storage/signed-object-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      bucket_name: bucket,
      object_name: [...parts, key].join("/"),
      method,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new HttpError(503, "Sənəd saxlanması əlçatan deyil");
  const data = await response.json() as { signed_url?: string };
  if (typeof data.signed_url !== "string") throw new HttpError(503, "Sənəd saxlanması əlçatan deyil");
  return data.signed_url;
}

/**
 * Local computer (outside Replit): LOCAL_STORAGE_DIR keeps the same bot objects as plain files.
 * Used only when Replit's object storage (PRIVATE_OBJECT_DIR) is not configured.
 */
function localFile(key: string): string {
  const dir = process.env["LOCAL_STORAGE_DIR"];
  if (!dir) throw new HttpError(503, "Sənəd saxlanması qoşulmayıb");
  if (!/^bot\/[a-f0-9]{64}$/.test(key)) throw new Error("Invalid bot object key");
  return path.join(path.resolve(dir), "bot", key.slice(4));
}

const localStorageBackend: BotStorage = {
  configured: () => Boolean(process.env["LOCAL_STORAGE_DIR"]),
  async put(key, bytes) {
    const file = localFile(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
  },
  async get(key) {
    try { return await readFile(localFile(key)); }
    catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new HttpError(404, "Sənəd açıla bilmədi");
      throw new HttpError(503, "Sənəd açıla bilmədi");
    }
  },
  async remove(key) {
    try { await rm(localFile(key), { force: true }); }
    catch { throw new HttpError(503, "Sənəd silinmədi"); }
  },
};

const replitStorage: BotStorage = {
  configured: () => Boolean(process.env["PRIVATE_OBJECT_DIR"]),
  async put(key, bytes, mime) {
    const response = await storageFetch(await sign(key, "PUT"), {
      method: "PUT", body: new Uint8Array(bytes), headers: { "Content-Type": mime }, signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new HttpError(503, "Sənəd saxlanmadı");
  },
  async get(key) {
    const response = await storageFetch(await sign(key, "GET"), { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new HttpError(response.status === 404 ? 404 : 503, "Sənəd açıla bilmədi");
    return Buffer.from(await response.arrayBuffer());
  },
  async remove(key) {
    const response = await storageFetch(await sign(key, "DELETE"), { method: "DELETE", signal: AbortSignal.timeout(10_000) });
    if (!response.ok && response.status !== 404) throw new HttpError(503, "Sənəd silinmədi");
  },
};

/** Replit object storage wins when configured; otherwise the local folder (if set). */
export const botStorage: BotStorage = {
  configured: () => replitStorage.configured() || localStorageBackend.configured(),
  put: (key, bytes, mime) => (replitStorage.configured() ? replitStorage : localStorageBackend).put(key, bytes, mime),
  get: (key) => (replitStorage.configured() ? replitStorage : localStorageBackend).get(key),
  remove: (key) => (replitStorage.configured() ? replitStorage : localStorageBackend).remove(key),
};