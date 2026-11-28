import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "./http-error";

/**
 * The «PDF sənədi» link inside a WhatsApp message. It holds no account secret, only a signed pointer:
 *  - `d-<number id>-<draft start ms>-<sig>`: the unsent form of one sender; it shows the draft as it is NOW (so an edit
 *    refreshes it); once the draft is sent it shows the request made from it; it stops working when the draft is cancelled or expires;
 *  - `r-<request id>-<sig>`: a sent request; it shows the request as it is NOW (approvals included).
 * The signature uses its own prefix, so a form link can never be used as a PDF link.
 */
export type BotPdfTarget = { kind: "draft"; numberId: number; startedAt: number } | { kind: "request"; requestId: number };

function sign(payload: string): string {
  const secret = process.env["SESSION_SECRET"];
  if (!secret) throw new HttpError(503, "Server sazlanmayıb");
  return createHmac("sha256", secret).update(`bot-pdf:${payload}`).digest("hex").slice(0, 32);
}
export const botDraftPdfToken = (numberId: number, startedAt: Date): string => `d-${numberId}-${startedAt.getTime()}-${sign(`d:${numberId}:${startedAt.getTime()}`)}`;
export const botRequestPdfToken = (requestId: number): string => `r-${requestId}-${sign(`r:${requestId}`)}`;
export const botPdfUrl = (origin: string, token: string): string => `${origin.replace(/\/$/, "")}/api/bot/pdf/${token}`;

function same(expected: string, given: string): boolean {
  const a = Buffer.from(expected), b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function parseBotPdfToken(token: string): BotPdfTarget | null {
  const draft = /^d-(\d{1,9})-(\d{10,16})-([a-f0-9]{32})$/.exec(token);
  if (draft) {
    const numberId = Number(draft[1]), startedAt = Number(draft[2]);
    return same(sign(`d:${numberId}:${startedAt}`), draft[3]!) ? { kind: "draft", numberId, startedAt } : null;
  }
  const request = /^r-(\d{1,9})-([a-f0-9]{32})$/.exec(token);
  if (request) {
    const requestId = Number(request[1]);
    return same(sign(`r:${requestId}`), request[2]!) ? { kind: "request", requestId } : null;
  }
  return null;
}

/**
 * The address the people who receive a notice open the PDF from. A message made while the sender's own request is handled
 * knows the address that request came in on; one made later by the outbox uses the app's own domain (the first of
 * `REPLIT_DOMAINS`). With neither, no link is written — the message is never sent with a broken one.
 */
export function botPublicOrigin(fallback?: string | null): string | null {
  // Explicit deployment URL also works outside Replit, including outbox jobs.
  const configured = process.env["PUBLIC_APP_URL"]?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
        if (!url.username && !url.password && url.pathname === "/" && !url.search && !url.hash) return url.origin;
      }
    } catch { /* Fall back to the request or hosting domain. */ }
  }
  if (fallback) return fallback;
  const domain = (process.env["REPLIT_DOMAINS"] ?? "").split(",")[0]?.trim() || process.env["REPLIT_DEV_DOMAIN"]?.trim();
  return domain ? `https://${domain}` : null;
}
