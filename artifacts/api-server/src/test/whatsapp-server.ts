/**
 * Local Cloud API stand-in: serves media metadata/bytes, collects outgoing
 * replies and signs real webhook notifications. Never used by the application.
 */
import { createHmac, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export class WhatsAppTestServer {
  readonly secret = randomBytes(32).toString("hex");
  readonly replies: any[] = [];
  /** The path of every POST the server received (the business number id is its first part). */
  readonly paths: string[] = [];
  /** Arrival time (performance.now) of every collected reply, parallel to `replies`. */
  readonly times: number[] = [];
  /** Pretend provider latency for every outgoing message. */
  sendDelayMs = 0;
  readonly files = new Map<string, Buffer>();
  failSend = false;
  /** Provider answer code for a refused send (e.g. 131047) instead of a bare 500. */
  failCode: number | null = null;
  sentCount = 0;
  failMedia = false;
  /** Pictures handed over by the application (POST …/media), by the id answered. */
  readonly uploads = new Map<string, { size: number; type: string; bytes: Buffer }>();
  uploadDelayMs = 0;
  failUpload = false;
  /** What GET /<phone id> answers as the business number. */
  displayNumber = "+1 555 184 7913";
  private server: Server;
  url = "";
  constructor() {
    this.server = createServer(async (req, res) => {
      const path = new URL(req.url!, "http://localhost").pathname;
      if (req.method === "POST") this.paths.push(path);
      if (req.method === "POST" && path.endsWith("/messages")) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        if (this.failSend) { res.writeHead(this.failCode ? 400 : 500, { "Content-Type": "application/json" }).end(this.failCode ? JSON.stringify({ error: { code: this.failCode } }) : "{}"); return; }
        if (this.sendDelayMs) await new Promise((r) => setTimeout(r, this.sendDelayMs));
        this.replies.push(JSON.parse(Buffer.concat(chunks).toString()));
        this.times.push(performance.now());
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ messages: [{ id: `wamid.${++this.sentCount}` }] })); return;
      }
      if (req.method === "POST" && path.endsWith("/media")) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        if (this.failUpload) { res.writeHead(500).end("{}"); return; }
        if (this.uploadDelayMs) await new Promise((r) => setTimeout(r, this.uploadDelayMs));
        const id = `upload-${this.uploads.size + 1}`;
        const bytes = Buffer.concat(chunks);
        this.uploads.set(id, { size: bytes.length, type: String(req.headers["content-type"] ?? ""), bytes });
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ id })); return;
      }
      if (req.method === "GET" && /^\/\d+$/.test(path)) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ id: path.slice(1), display_phone_number: this.displayNumber })); return;
      }
      if (this.failMedia) { res.writeHead(503).end(); return; }
      const id = path.split("/").pop()!;
      const bytes = this.files.get(id);
      if (!bytes) { res.writeHead(404).end(); return; }
      if (path.startsWith("/bytes/")) { res.end(bytes); return; }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ id, url: `${this.url}/bytes/${id}`, file_size: bytes.length }));
    });
  }
  async start() {
    this.server.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => this.server.once("listening", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  close() { return new Promise<void>((resolve) => this.server.close(() => resolve())); }
  signature(raw: string) { return `sha256=${createHmac("sha256", this.secret).update(raw).digest("hex")}`; }
  envelope(from: string, id: string, content: Record<string, unknown>) {
    return { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { phone_number_id: "10001" },
      messages: [{ from, id, timestamp: "1795154400", ...content }],
    } }] }] };
  }
  /** A delivery status notification of an earlier outgoing message (no `messages` in it). */
  statusEnvelope(messageId: string, status: string, errorCode?: number) {
    return { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { phone_number_id: "10001" },
      statuses: [{ id: messageId, status, timestamp: "1795154400", recipient_id: "994500000099", ...(errorCode ? { errors: [{ code: errorCode }] } : {}) }],
    } }] }] };
  }
  async notify(endpoint: string, payload: unknown, options: { badSignature?: boolean; pretty?: boolean } = {}) {
    const raw = JSON.stringify(payload, null, options.pretty ? 2 : undefined);
    return fetch(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": options.badSignature ? `sha256=${"0".repeat(64)}` : this.signature(raw) },
      body: raw,
    });
  }
  lastText(): string {
    const r = this.replies.at(-1);
    return r?.text?.body ?? r?.interactive?.body?.text ?? "";
  }
}
