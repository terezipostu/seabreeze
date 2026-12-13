/**
 * In-process stand-in for the source of the unloading data, on the contract
 * in `docs/ads-api/ADS_API_v1_OpenAPI.json`: seven `GET` resources, the key in
 * `X-Api-Key`, receipts and catalogs as bare JSON arrays, shifts as
 * `{ total, page, pageSize, rows }` filtered by `from`/`to` on the shift's
 * `date`. Every request is recorded — method, path, query and header names —
 * so a test can prove what was (and was not) sent.
 *
 * The stub listens on plain HTTP on 127.0.0.1. The code under test only ever
 * sends to an `https:` address, so tests configure `SOURCE_TEST_ADDRESS` and
 * hand `stub.transport` to the sync: it carries exactly the request the sync
 * built (path, query, headers, no redirect following) to the local stub.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createTlsServer } from "node:https";
import type { AddressInfo } from "node:net";
import type { SyncLog, Transport } from "../lib/hauling/sync";
import { SOURCE_TEST_ADDRESS, type Raw, type SourceFixture } from "./hauling-fixture";

export type RecordedRequest = { method: string; path: string; query: Record<string, string>; headers: Record<string, string>; authorized: boolean };

export type StubAnswer = { status: number; body?: unknown; headers?: Record<string, string>; raw?: string };

export type SourceStub = {
  data: SourceFixture;
  requests: RecordedRequest[];
  /** Shift pages never exceed this many rows, whatever `pageSize` was asked for. */
  shiftPageCap: number | null;
  /** The source ignores `page`: every page is the whole list. */
  ignorePaging: boolean;
  /** Answers instead of the normal handler when it returns something. Reset with `reset()`. */
  override: ((req: RecordedRequest) => StubAnswer | undefined) | null;
  transport: Transport;
  /** Where the stub really listens (plain HTTP). */
  localUrl: string;
  reset(): void;
  paths(): string[];
  pagesAsked(): string[];
  close(): Promise<void>;
};

const PATHS: Record<string, keyof SourceFixture> = {
  "/api/v1/points": "points",
  "/api/v1/units": "units",
  "/api/v1/goods-types": "transportTypes",
  "/api/v1/axle-types": "peredoks",
  "/api/v1/projects": "projects",
  "/api/v1/shifts": "shifts",
  "/api/v1/receipts": "receipts",
};

/**
 * With `tls` the stub listens on HTTPS with that certificate instead, for the
 * tests of the real transport; `stub.localUrl` is then an `https:` address.
 */
export async function startSourceStub(data: SourceFixture, apiKey: string, tls?: { key: string; cert: string }): Promise<SourceStub> {
  const requests: RecordedRequest[] = [];
  const configured = new URL(SOURCE_TEST_ADDRESS);
  const prefix = configured.pathname.replace(/\/+$/, "");
  let server: Server;
  const stub: SourceStub = {
    data,
    requests,
    shiftPageCap: null,
    ignorePaging: false,
    override: null,
    localUrl: "",
    transport: async (url, headers, signal) => {
      if (url.origin !== configured.origin) throw new Error("test transport: unexpected origin");
      const res = await fetch(new URL(url.pathname + url.search, stub.localUrl), { method: "GET", headers, signal, redirect: "manual" });
      return { status: res.status, etag: res.headers.get("etag"), json: () => res.json(), bytes: () => res.arrayBuffer(), discard: () => void res.body?.cancel().catch(() => {}) };
    },
    reset() {
      stub.shiftPageCap = null;
      stub.ignorePaging = false;
      stub.override = null;
      requests.length = 0;
    },
    paths: () => requests.map((r) => r.path),
    pagesAsked: () => requests.filter((r) => r.path === "/api/v1/shifts").map((r) => r.query["page"] ?? ""),
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    const data = stub.data;
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const query = Object.fromEntries(url.searchParams.entries());
    const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : (v ?? "")]));
    const path = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : `!${url.pathname}`;
    const recorded: RecordedRequest = { method: req.method ?? "", path, query, headers, authorized: req.headers["x-api-key"] === apiKey };
    requests.push(recorded);
    const send = (a: StubAnswer) => {
      res.writeHead(a.status, { "content-type": "application/json", ...(a.headers ?? {}) });
      res.end(a.raw ?? JSON.stringify(a.body ?? null));
    };
    const forced = stub.override?.(recorded);
    if (forced) return send(forced);
    if (!recorded.authorized) return send({ status: 401, body: { error: "invalid api key" } });
    const resource = PATHS[path];
    if (req.method !== "GET" || !resource) return send({ status: 404, body: { error: "not found" } });
    if (resource !== "shifts") return send({ status: 200, body: data[resource] });

    const from = query["from"];
    const to = query["to"];
    const list = data.shifts.filter((s: Raw) => {
      const day = String(s["date"] ?? "");
      return (!from || day >= from) && (!to || day <= to);
    });
    const page = Number(query["page"] ?? 1);
    const asked = Number(query["pageSize"] ?? 100);
    const size = stub.shiftPageCap ? Math.min(asked, stub.shiftPageCap) : asked;
    if (stub.ignorePaging) return send({ status: 200, body: { total: list.length, page: 1, pageSize: list.length, rows: list } });
    return send({ status: 200, body: { total: list.length, page, pageSize: size, rows: list.slice((page - 1) * size, page * size) } });
  };
  server = tls ? createTlsServer(tls, handler) : createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  stub.localUrl = `${tls ? "https" : "http"}://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return stub;
}

export type LogLine = { level: string; fields: Record<string, unknown>; message: string };

/** Collects what the sync would have written to the server log. */
export function logSink(): { lines: LogLine[]; log: SyncLog } {
  const lines: LogLine[] = [];
  return { lines, log: (level, fields, message) => void lines.push({ level, fields, message }) };
}
