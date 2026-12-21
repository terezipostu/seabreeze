import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The files the PDF needs (a font with the Azerbaijani letters, the logo) live next to the server, not in the system. */
function assetPath(name: string): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "..", "..", "assets", name), path.resolve(here, "..", "assets", name),
    path.resolve(process.cwd(), "assets", name), path.resolve(process.cwd(), "artifacts", "api-server", "assets", name),
  ];
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error(`PDF resursu tapılmadı: ${name}`);
  return found;
}
// Only static build assets are shared here. User signatures are looked up for
// each request and remain part of its render key. Failed reads are retryable.
const assets = new Map<string, Promise<Buffer>>();
export function asset(name: "DejaVuSans.ttf" | "DejaVuSans-Bold.ttf" | "logo.png" | "stamp-central.png") {
  let loading = assets.get(name);
  if (!loading) {
    loading = readFile(assetPath(name)).catch(error => {
      assets.delete(name);
      throw error;
    });
    assets.set(name, loading);
  }
  return loading;
}
