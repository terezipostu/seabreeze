import { HttpError } from "./http-error";
import { useMainPhoneId } from "./bot-phone";

export const BOT_MEDIA_LIMIT = 10 * 1024 * 1024;
/**
 * `image`: a picture uploaded before (media id) shown above the text, in the same message — needs the buttons.
 * `document`: a file uploaded before (media id, name), carried by the message the same way (one header only: an image OR a document).
 * `pdf`: the signed PDF the message must carry; `sendBotReply` renders it, hands it over and turns it into `document`
 * (when that fails the message goes with the `url` as the last line instead).
 */
export type BotReply = {
  text: string; buttons?: { id: string; title: string }[]; image?: string;
  document?: { id: string; filename: string };
  pdf?: { token: string; url: string | null };
  /** More than three choices: a WhatsApp list (one «button» that opens the rows). Titles are at most 24 characters. */
  list?: { button: string; rows: { id: string; title: string }[] };
};
/** A message from a template approved by Meta: the only kind that may be sent when the recipient has not written for 24 hours. */
export type BotTemplate = { name: string; language: string; bodyParams: string[]; buttonPayload: string };
export interface BotTransport {
  configured(): boolean;
  /** Sends one message and returns the provider's id of it (null when the provider did not name one). */
  send(phoneId: string, to: string, reply: BotReply): Promise<string | null>;
  download(mediaId: string): Promise<Buffer>;
  /** Hands a picture to the provider and returns its media id (needed to send it in a chat). */
  upload(phoneId: string, bytes: Buffer, mimeType: string): Promise<string>;
  /** Sends a picture that was uploaded before. */
  sendImage(phoneId: string, to: string, mediaId: string): Promise<string | null>;
  /** Sends a template message (outside the recipient's 24 hours) and returns the provider's id of it. */
  sendTemplate(phoneId: string, to: string, template: BotTemplate): Promise<string | null>;
  /** The business number people write to, digits only (for a `wa.me` link); null when the provider does not say. */
  businessNumber(phoneId: string): Promise<string | null>;
}

/** The provider refused a message. Only the HTTP status and the numeric error code are kept — never its text. */
export class WhatsAppSendError extends Error {
  constructor(readonly status: number, readonly code: number | null) { super(`WhatsApp send HTTP ${status}`); }
  /** «Re-engagement message»: the recipient has not written within 24 hours and a template is required. */
  get windowClosed() { return this.code === 131047 || this.code === 131051; }
  /** The template does not exist in that language, is not approved yet (132001) or is paused/disabled (132015, 132016). */
  get templateUnavailable() { return this.code === 132001 || this.code === 132015 || this.code === 132016; }
}

function baseUrl(): string {
  // An HTTP override is possible ONLY in a test process, ONLY on loopback.
  const override = process.env["WHATSAPP_TEST_API_URL"];
  if (process.env["NODE_ENV"] === "test" && override) {
    const url = new URL(override);
    if (url.protocol === "http:" && url.hostname === "127.0.0.1") return override.replace(/\/$/, "");
    throw new Error("Invalid test API address");
  }
  const version = process.env["WHATSAPP_API_VERSION"] ?? "v23.0";
  if (!/^v\d+\.\d+$/.test(version)) throw new Error("Invalid WhatsApp API version");
  return `https://graph.facebook.com/${version}`;
}

function authorization() {
  const token = process.env["WHATSAPP_ACCESS_TOKEN"];
  if (!token) throw new HttpError(503, "WhatsApp botu qoşulmayıb");
  return { Authorization: `Bearer ${token}` };
}

/** Stops oversized streaming responses even when Content-Length is missing or false. */
export async function limitedBytes(response: Response): Promise<Buffer> {
  if (Number(response.headers.get("content-length")) > BOT_MEDIA_LIMIT) {
    await response.body?.cancel();
    throw new HttpError(400, "Fayl ən çoxu 10 MB ola bilər");
  }
  if (!response.body) throw new HttpError(400, "Fayl boşdur");
  const chunks: Buffer[] = [];
  let length = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.length;
      if (length > BOT_MEDIA_LIMIT) throw new HttpError(400, "Fayl ən çoxu 10 MB ola bilər");
      chunks.push(Buffer.from(part.value));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

export function sniffBotMedia(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6))) return "image/gif";
  if (bytes.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  return null;
}

/** The business number does not change while the server runs: asked once per phone id. */
const businessNumbers = new Map<string, string>();
async function failure(response: Response): Promise<never> {
  const body = await response.json().catch(() => null) as { error?: { code?: unknown } } | null;
  throw new WhatsAppSendError(response.status, typeof body?.error?.code === "number" ? body.error.code : null);
}
async function providerMessageId(response: Response): Promise<string | null> {
  const sent = await response.json().catch(() => null) as { messages?: { id?: unknown }[] } | null;
  const id = sent?.messages?.[0]?.id;
  return typeof id === "string" && id ? id.slice(0, 300) : null;
}

export const botTransport: BotTransport = {
  configured: () => Boolean(process.env["WHATSAPP_ACCESS_TOKEN"] && process.env["WHATSAPP_APP_SECRET"] && process.env["WHATSAPP_VERIFY_TOKEN"]),
  async send(givenPhoneId, to, reply) {
    const phoneId = useMainPhoneId(givenPhoneId);
    const response = await fetch(`${baseUrl()}/${encodeURIComponent(phoneId)}/messages`, {
      method: "POST",
      headers: { ...authorization(), "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp", recipient_type: "individual", to: to.replace(/^\+/, ""),
        ...(reply.list ? {
          type: "interactive",
          interactive: { type: "list", body: { text: reply.text }, action: { button: reply.list.button, sections: [{ rows: reply.list.rows.map((r) => ({ id: r.id, title: r.title })) }] } },
        } : reply.buttons?.length ? {
          type: "interactive",
          interactive: {
            type: "button", body: { text: reply.text },
            ...(reply.document ? { header: { type: "document", document: { id: reply.document.id, filename: reply.document.filename } } }
              : reply.image ? { header: { type: "image", image: { id: reply.image } } } : {}),
            action: { buttons: reply.buttons.map((b) => ({ type: "reply", reply: b })) },
          },
        } : reply.image ? { type: "image", image: { id: reply.image, caption: reply.text } } : { type: "text", text: { body: reply.text } }),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    // Never log response bodies: upstream error text may contain credentials or phone numbers.
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: { code?: unknown } } | null;
      throw new WhatsAppSendError(response.status, typeof body?.error?.code === "number" ? body.error.code : null);
    }
    const sent = await response.json().catch(() => null) as { messages?: { id?: unknown }[] } | null;
    const id = sent?.messages?.[0]?.id;
    return typeof id === "string" && id ? id.slice(0, 300) : null;
  },
  async upload(givenPhoneId, bytes, mimeType) {
    const phoneId = useMainPhoneId(givenPhoneId);
    const form = new FormData();
    form.set("messaging_product", "whatsapp");
    form.set("type", mimeType);
    form.set("file", new Blob([new Uint8Array(bytes)], { type: mimeType }), mimeType === "application/pdf" ? "document.pdf" : `photo.${mimeType.split("/")[1] ?? "jpg"}`);
    const response = await fetch(`${baseUrl()}/${encodeURIComponent(phoneId)}/media`, {
      method: "POST", headers: authorization(), body: form, signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return failure(response);
    const uploaded = await response.json().catch(() => null) as { id?: unknown } | null;
    if (typeof uploaded?.id !== "string" || !uploaded.id) throw new WhatsAppSendError(502, null);
    return uploaded.id;
  },
  async sendImage(givenPhoneId, to, mediaId) {
    const phoneId = useMainPhoneId(givenPhoneId);
    const response = await fetch(`${baseUrl()}/${encodeURIComponent(phoneId)}/messages`, {
      method: "POST",
      headers: { ...authorization(), "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: to.replace(/^\+/, ""), type: "image", image: { id: mediaId } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return failure(response);
    return providerMessageId(response);
  },
  async sendTemplate(givenPhoneId, to, template) {
    const phoneId = useMainPhoneId(givenPhoneId);
    const response = await fetch(`${baseUrl()}/${encodeURIComponent(phoneId)}/messages`, {
      method: "POST",
      headers: { ...authorization(), "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp", recipient_type: "individual", to: to.replace(/^\+/, ""), type: "template",
        template: {
          name: template.name, language: { code: template.language },
          components: [
            { type: "body", parameters: template.bodyParams.map((text) => ({ type: "text", text })) },
            { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: template.buttonPayload }] },
          ],
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return failure(response);
    return providerMessageId(response);
  },
  async businessNumber(givenPhoneId) {
    const phoneId = useMainPhoneId(givenPhoneId);
    const known = businessNumbers.get(phoneId);
    if (known) return known;
    try {
      const response = await fetch(`${baseUrl()}/${encodeURIComponent(phoneId)}?fields=display_phone_number`, {
        headers: authorization(), signal: AbortSignal.timeout(5_000), redirect: "error",
      });
      if (!response.ok) return null;
      const body = await response.json() as { display_phone_number?: unknown };
      const digits = typeof body.display_phone_number === "string" ? body.display_phone_number.replace(/\D/g, "") : "";
      if (digits.length < 8 || digits.length > 15) return null;
      businessNumbers.set(phoneId, digits);
      return digits;
    } catch { return null; }
  },
  async download(mediaId) {
    const response = await fetch(`${baseUrl()}/${encodeURIComponent(mediaId)}`, {
      headers: authorization(), signal: AbortSignal.timeout(10_000), redirect: "error",
    });
    if (!response.ok) throw new HttpError(503, "WhatsApp sənədi yüklənmədi");
    const meta = await response.json() as { url?: string; file_size?: number };
    if (Number(meta.file_size) > BOT_MEDIA_LIMIT) throw new HttpError(400, "Fayl ən çoxu 10 MB ola bilər");
    const url = new URL(meta.url ?? "");
    const testOrigin = process.env["NODE_ENV"] === "test" ? new URL(baseUrl()).origin : null;
    const trusted = url.protocol === "https:" && ["facebook.com", "fbcdn.net", "fbsbx.com"].some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
    if (!trusted && url.origin !== testOrigin) throw new HttpError(400, "Sənədin ünvanı qəbul edilmir");
    const media = await fetch(url, { headers: authorization(), signal: AbortSignal.timeout(15_000), redirect: "error" });
    if (!media.ok) throw new HttpError(503, "WhatsApp sənədi yüklənmədi");
    return limitedBytes(media);
  },
};

// Read metadata only; bypass the display-number cache for the health check.
export async function probeWhatsApp(): Promise<boolean> {
  const id = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!botTransport.configured() || !id || !/^\d+$/.test(id)) return false;
  try {
    const r = await fetch(`${baseUrl()}/${id}?fields=id`, {
      headers:authorization(), redirect:"error", signal:AbortSignal.timeout(4000),
    });
    return r.ok && (await r.json() as {id?:string}).id === id;
  } catch { return false; }
}
