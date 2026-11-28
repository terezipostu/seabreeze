/**
 * The address a request really came from.
 *
 * The server sits behind the hosting proxies, so the socket peer is always one
 * of them. Each proxy appends the address it received the request from to
 * `X-Forwarded-For`; whatever a client typed into that header itself ends up
 * to the LEFT of what the proxies add. The rule therefore reads the chain from
 * the right and takes the first address that is not an internal one: that is
 * the address the outermost proxy saw, and a client cannot forge it.
 *
 * Addresses inside Google's own network (the platform's hosting proxies, in a
 * data centre such as Belgium) are passed over: they are not the visitor.
 *
 * When every address in the chain is internal (the workspace preview, a test)
 * the leftmost one is returned, so the screen still shows where it came from.
 */
import type { IncomingHttpHeaders } from "node:http";
import { ipBytes } from "./mmdb";
import { isGoogleAddress } from "./hosting";

export type IpClass = "public" | "private" | "loopback" | "invalid";

/**
 * Strips what may surround an address in a header or a socket field: spaces,
 * quotes, IPv6 brackets, a port, a zone, and the IPv4-in-IPv6 wrapper.
 * Returns the address in a canonical spelling, or null when it is not one.
 */
export function cleanIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim().replace(/^"|"$/g, "");
  if (value === "" || value.toLowerCase() === "unknown") return null;
  const bracket = /^\[([^\]]+)\](?::\d+)?$/.exec(value);
  if (bracket) value = bracket[1]!;
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(value)) value = value.slice(0, value.lastIndexOf(":"));
  const zone = value.indexOf("%");
  if (zone >= 0) value = value.slice(0, zone);
  const bytes = ipBytes(value);
  if (!bytes) return null;
  if (bytes.length === 4) return [...bytes].join(".");
  const mapped = bytes.subarray(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  if (mapped) return [...bytes.subarray(12)].join(".");
  return formatIpv6(bytes);
}

/** Canonical text of 16 bytes: lower-case groups, the longest run of zero groups folded into «::». */
function formatIpv6(bytes: Buffer): string {
  const groups: number[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(bytes.readUInt16BE(i));
  let bestStart = -1;
  let bestLength = 0;
  for (let i = 0; i < 8; ) {
    if (groups[i] !== 0) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < 8 && groups[j] === 0) j += 1;
    if (j - i > bestLength) {
      bestStart = i;
      bestLength = j - i;
    }
    i = j;
  }
  const hex = groups.map((g) => g.toString(16));
  if (bestLength < 2) return hex.join(":");
  return `${hex.slice(0, bestStart).join(":")}::${hex.slice(bestStart + bestLength).join(":")}`;
}

/** Whether an address belongs to the public internet, to a private network or to the machine itself. */
export function classifyIp(address: string | null | undefined): IpClass {
  const cleaned = cleanIp(address);
  if (!cleaned) return "invalid";
  const bytes = ipBytes(cleaned)!;
  if (bytes.length === 4) {
    const [a, b] = [bytes[0]!, bytes[1]!];
    if (a === 127) return "loopback";
    if (a === 10) return "private";
    if (a === 172 && b >= 16 && b <= 31) return "private";
    if (a === 192 && b === 168) return "private";
    if (a === 100 && b >= 64 && b <= 127) return "private"; // carrier-grade NAT, 100.64.0.0/10
    if (a === 169 && b === 254) return "private"; // link-local
    if (a === 0 || a >= 224) return "invalid"; // «this network», multicast, reserved, broadcast
    return "public";
  }
  if (bytes.subarray(0, 15).every((x) => x === 0)) return bytes[15] === 1 ? "loopback" : "invalid"; // ::1, ::
  if ((bytes[0]! & 0xfe) === 0xfc) return "private"; // unique local, fc00::/7
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return "private"; // link-local, fe80::/10
  if (bytes[0] === 0xff) return "invalid"; // multicast
  return "public";
}

export type ClientAddress = {
  /** The address to show and to look up; null when the request carried none that can be read. */
  ip: string | null;
  /**
   * The chain as classes only, left to right, the socket peer last — e.g.
   * «public,private,loopback». Safe to log: it tells how the proxies are laid
   * out without recording anybody's address.
   */
  shape: string;
};

export function clientAddress(headers: IncomingHttpHeaders, socketAddress: string | null | undefined): ClientAddress {
  const header = headers["x-forwarded-for"];
  const raw = (Array.isArray(header) ? header.join(",") : (header ?? "")).split(",");
  raw.push(socketAddress ?? "");
  const chain: { ip: string; kind: IpClass; hosting: boolean }[] = [];
  const shape: string[] = [];
  for (const item of raw) {
    if (item.trim() === "") continue;
    const ip = cleanIp(item);
    const kind = ip ? classifyIp(ip) : "invalid";
    // A public address inside Google's network is a hosting proxy, not a visitor: marked «hosting» and passed over.
    const hosting = ip !== null && kind === "public" && isGoogleAddress(ip);
    shape.push(hosting ? "hosting" : kind);
    if (ip && kind !== "invalid") chain.push({ ip, kind, hosting });
  }
  let chosen: string | null = null;
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    if (chain[i]!.kind === "public" && !chain[i]!.hosting) {
      chosen = chain[i]!.ip;
      break;
    }
  }
  // No public visitor address. An internal chain (the preview, a test) shows its leftmost address; but when a platform proxy is in the
  // chain and no visitor was found behind it, nothing is shown — the proxy's data centre is never given as the place somebody signed in from.
  if (!chosen) chosen = chain.some((c) => c.hosting) ? null : (chain[0]?.ip ?? null);
  return { ip: chosen, shape: shape.join(",") };
}
