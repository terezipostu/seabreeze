/**
 * Whether an address belongs to Google's own network (Google Cloud and the
 * other Google ranges). The panel is hosted there: an address in these ranges
 * in `X-Forwarded-For` is a hosting proxy of the platform, not a visitor, and
 * it sits in a data centre (for example Belgium) far from the person signing
 * in. `client-ip.ts` skips such addresses when it looks for the visitor.
 *
 * The list is Google's published `cloud.json` + `goog.json`
 * (https://www.gstatic.com/ipranges/), fetched on 23.11.2026. A visitor never
 * comes from these ranges (a phone or an office line is not inside them).
 * Refresh the file from the same two addresses when it is old.
 */
import { ipBytes } from "./mmdb";
import ranges from "./google-ranges.json" with { type: "json" };

type Net = { bytes: Buffer; bits: number };
const v4: Net[] = [];
const v6: Net[] = [];
for (const prefix of (ranges as { prefixes: string[] }).prefixes) {
  const [address, length] = prefix.split("/");
  const bytes = ipBytes(address!);
  if (!bytes) continue;
  (bytes.length === 4 ? v4 : v6).push({ bytes, bits: Number(length) });
}

function inside(bytes: Buffer, net: Net): boolean {
  const whole = net.bits >> 3;
  for (let i = 0; i < whole; i += 1) if (bytes[i] !== net.bytes[i]) return false;
  const rest = net.bits & 7;
  if (!rest) return true;
  const mask = (0xff << (8 - rest)) & 0xff;
  return (bytes[whole]! & mask) === (net.bytes[whole]! & mask);
}

/** `address` must be in the canonical spelling `cleanIp` returns (IPv4 or IPv6, no wrapper). */
export function isGoogleAddress(address: string): boolean {
  const bytes = ipBytes(address);
  if (!bytes) return false;
  return (bytes.length === 4 ? v4 : v6).some((net) => inside(bytes, net));
}
