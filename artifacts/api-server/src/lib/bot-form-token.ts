import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "./http-error";

/**
 * The web form behind the link the bot sends (WhatsApp Flows are not available on this connection: the bot is a
 * plain Cloud API client). The link holds no secret of the account, only a signed pointer to one unfinished
 * request: `<number id>-<draft start in ms>-<signature>`. It stops working the moment the request is sent,
 * cancelled or expires, because the draft it points to is gone. A request lives 20 minutes from its start —
 * counted from the stored start time only, never prolonged by a message or by saving the form.
 */
export const BOT_DRAFT_TTL_MS = 20 * 60 * 1000;

function sign(numberId: number, startedAt: number): string {
  const secret = process.env["SESSION_SECRET"];
  if (!secret) throw new HttpError(503, "Server sazlanmayıb");
  return createHmac("sha256", secret).update(`bot-form:${numberId}:${startedAt}`).digest("hex").slice(0, 32);
}
export function botFormToken(numberId: number, startedAt: Date): string {
  return `${numberId}-${startedAt.getTime()}-${sign(numberId, startedAt.getTime())}`;
}
export function botFormUrl(origin: string, numberId: number, startedAt: Date): string {
  return `${origin.replace(/\/$/, "")}/bot-form/${botFormToken(numberId, startedAt)}`;
}
export function parseBotFormToken(token: string): { numberId: number; startedAt: number } | null {
  const m = /^(\d{1,9})-(\d{10,16})-([a-f0-9]{32})$/.exec(token);
  if (!m) return null;
  const numberId = Number(m[1]), startedAt = Number(m[2]);
  const expected = Buffer.from(sign(numberId, startedAt)), given = Buffer.from(m[3]!);
  return expected.length === given.length && timingSafeEqual(expected, given) ? { numberId, startedAt } : null;
}

