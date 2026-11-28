/**
 * Builds indicator frames byte by byte. For tests and for the development-only
 * port stand-in of the panel; nothing in a production build imports this file.
 */
import { bytesToHex, CR, LF } from "./frames";

export type FrameStatus = "ST" | "US" | "OL";
export type FrameMode = "GS" | "NT";

function bytesOf(text: string): number[] {
  return [...text].map((c) => c.charCodeAt(0));
}

function dataField(data: string): number[] {
  if (data.length > 8) throw new Error(`data field longer than 8 bytes: "${data}"`);
  return bytesOf(data.padStart(8, " "));
}

export type Cas22Options = {
  status?: FrameStatus;
  mode?: FrameMode;
  deviceId?: number;
  /** The 8-byte data field; shorter text is right-aligned with spaces. */
  data: string;
  /** The two unit bytes. */
  unit?: string;
  hold?: boolean;
  tare?: boolean;
  zero?: boolean;
  /** Overrides the lamp byte computed from the fields above. */
  lamp?: number;
};

/** A complete 22-byte frame, CR LF included. */
export function cas22Frame(o: Cas22Options): Uint8Array {
  const status = o.status ?? "ST";
  const mode = o.mode ?? "GS";
  const lamp =
    o.lamp ??
    0x80 |
      (status === "ST" ? 0x40 : 0) |
      (o.hold ? 0x10 : 0) |
      (mode === "GS" ? 0x04 : 0) |
      (o.tare ? 0x02 : 0) |
      (o.zero ? 0x01 : 0);
  return Uint8Array.from([
    ...bytesOf(`${status},${mode},`),
    o.deviceId ?? 0,
    lamp,
    ...bytesOf(","),
    ...dataField(o.data),
    0x20,
    ...bytesOf(o.unit ?? "kg"),
    CR,
    LF,
  ]);
}

export type And18Options = {
  status?: FrameStatus;
  mode?: FrameMode;
  data: string;
  unit?: string;
};

/** A complete 18-byte frame, CR LF included. */
export function and18Frame(o: And18Options): Uint8Array {
  return Uint8Array.from([
    ...bytesOf(`${o.status ?? "ST"},${o.mode ?? "GS"},`),
    ...dataField(o.data),
    ...bytesOf(o.unit ?? "kg"),
    CR,
    LF,
  ]);
}

/** A complete 10-byte frame, CR LF included. */
export function cas10Frame(data: string): Uint8Array {
  return Uint8Array.from([...dataField(data), CR, LF]);
}

/** A stable gross 22-byte frame showing `kg` whole kilograms, as stored hex. */
export function stableGrossHex(kg: number): string {
  if (!Number.isInteger(kg) || kg < 0) throw new Error(`whole kilograms expected, got ${kg}`);
  return bytesToHex(cas22Frame({ data: String(kg), zero: kg === 0 }));
}
