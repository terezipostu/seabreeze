import type { CorsOptions } from "cors";

/**
 * Origins allowed to make credentialed cross-origin requests to the API.
 *
 * The panel is served from the same origin as the API (path-based routing:
 * `/` → panel, `/api` → server), so its requests never need CORS headers.
 * Only the origins collected here may read responses cross-origin:
 *  - `CORS_ALLOWED_ORIGINS` — comma-separated explicit list, e.g.
 *    `https://panel.example.com,https://tv.example.com`
 *  - the Replit-provided domains of this app (`REPLIT_DOMAINS`, `REPLIT_DEV_DOMAIN`)
 */
export function allowedOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const origins = new Set<string>();
  const add = (value: string | undefined, scheme?: string) => {
    for (const raw of (value ?? "").split(",")) {
      const item = raw.trim().replace(/\/+$/, "");
      if (!item) continue;
      const origin = scheme && !/^https?:\/\//i.test(item) ? `${scheme}://${item}` : item;
      try {
        origins.add(new URL(origin).origin);
      } catch {
        // ignore malformed entries rather than silently trusting them
      }
    }
  };
  add(env["CORS_ALLOWED_ORIGINS"]);
  add(env["REPLIT_DOMAINS"], "https");
  add(env["REPLIT_DEV_DOMAIN"], "https");
  return origins;
}

/** Explicit allow-list; anything else gets no CORS headers at all. */
export function corsOptions(allowed: Set<string> = allowedOrigins()): CorsOptions {
  return {
    origin(origin, callback) {
      // No Origin header: same-origin navigation or non-browser client → no CORS headers needed.
      if (!origin) {
        callback(null, false);
        return;
      }
      callback(null, allowed.has(origin));
    },
    credentials: true,
  };
}
