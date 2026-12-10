/**
 * Serial output of the CAS CI-200 series weighing indicator (manual §11-3).
 *
 * Every frame ends with CR LF. The frame kind is recognised by its length and
 * decoded by position:
 *
 *   22 bytes ("CAS 22", F30 = 0)   ST|US|OL , GS|NT , <device id> <lamp> , <data ×8> <blank> <unit ×2> CR LF
 *   18 bytes ("AND 18", F30 = 2)   ST|US|OL , GS|NT , <data ×8> <unit ×2> CR LF
 *   10 bytes ("CAS 10", F30 = 1)   <data ×8> CR LF
 *
 * The device id is one raw byte (F26, 0–99). The lamp byte is a bit set:
 * bit 7 always 1, bit 6 stable, bit 5 always 0, bit 4 hold, bit 3 printer,
 * bit 2 gross weight, bit 1 tare, bit 0 zero point.
 *
 * The protocol has no checksum, so decoding is strict: anything that does not
 * match one of the three layouts exactly is "unknown" and is never a weight.
 * The 10-byte frame carries neither stability nor unit; it is recognised only
 * so that the set-up screen can say which indicator setting to change.
 *
 * This module is pure (no DOM, no Node APIs): the panel uses it on the bytes
 * read from the port, the server uses it to re-check every stored reading.
 */

export const CR = 0x0d;
export const LF = 0x0a;

/** Bound the diagnostic buffer; overlong lines are discarded until CR LF. */
export const MAX_LINE_BYTES = 64;

export type WeightUnit = "kg" | "t";

export type FrameProblem =
  | "empty"
  | "length"
  | "header"
  | "separator"
  | "lamp"
  | "data"
  | "unit";

export type WeightFrame = {
  type: "weight";
  format: "cas22" | "and18";
  stable: boolean;
  mode: "gross" | "net";
  /** Lamp flags; `null` in the 18-byte format, which has no lamp byte. */
  hold: boolean | null;
  zero: boolean | null;
  tare: boolean | null;
  deviceId: number | null;
  unit: WeightUnit;
  /** The indicated value × 1000 in its own unit — an exact integer. */
  milli: number;
  /** The indicated value in kilograms. */
  weightKg: number;
  /** The 8-byte data field as sent. */
  text: string;
};

export type OverloadFrame = {
  type: "overload";
  format: "cas22" | "and18";
};

export type DiagnosticFrame = {
  type: "diagnostic";
  format: "cas10";
  /** The 8-byte data field as sent. */
  text: string;
};

export type UnknownFrame = {
  type: "unknown";
  problem: FrameProblem;
};

export type ParsedFrame = WeightFrame | OverloadFrame | DiagnosticFrame | UnknownFrame;

const COMMA = 0x2c;
const SPACE = 0x20;

const LAMP_ALWAYS_ONE = 0x80;
const LAMP_STABLE = 0x40;
const LAMP_ALWAYS_ZERO = 0x20;
const LAMP_HOLD = 0x10;
const LAMP_GROSS = 0x04;
const LAMP_TARE = 0x02;
const LAMP_ZERO = 0x01;

function ascii(bytes: Uint8Array, from: number, to: number): string {
  let s = "";
  for (let i = from; i < to; i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

function unknown(problem: FrameProblem): UnknownFrame {
  return { type: "unknown", problem };
}

/**
 * The 8-byte data field: ASCII-space padding on either side of the number,
 * an optional sign, digits and at most three decimals. Real CI-200A output
 * can reserve a trailing space when displaying whole kilograms.
 * Returns the value × 1000 as an exact integer, or `null` otherwise.
 * Never strip control bytes, embedded blanks or invalid characters.
 */
export function parseDataField(text: string): number | null {
  if (text.length !== 8) return null;
  const m = /^ *([+-]?) *(\d+)(?:\.(\d{0,3}))? *$/.exec(text);
  // JS's $ can also match before a final newline. Insist on all eight bytes.
  if (!m || m[0].length !== text.length) return null;
  const whole = Number(m[2]);
  const fraction = Number((m[3] ?? "").padEnd(3, "0"));
  const milli = whole * 1000 + fraction;
  return m[1] === "-" && milli !== 0 ? -milli : milli;
}

function parseUnit(text: string): WeightUnit | null {
  const u = text.toLowerCase();
  if (u === "kg") return "kg";
  if (u === " t" || u === "t ") return "t";
  return null;
}

function toKg(milli: number, unit: WeightUnit): number {
  return unit === "t" ? milli : milli / 1000;
}

type Header = { status: "ST" | "US" | "OL"; mode: "GS" | "NT" };

function parseHeader(body: Uint8Array): Header | FrameProblem {
  const status = ascii(body, 0, 2);
  const mode = ascii(body, 3, 5);
  if (status !== "ST" && status !== "US" && status !== "OL") return "header";
  if (mode !== "GS" && mode !== "NT") return "header";
  if (body[2] !== COMMA || body[5] !== COMMA) return "separator";
  return { status, mode };
}

function parseCas22(body: Uint8Array): ParsedFrame {
  const header = parseHeader(body);
  if (typeof header === "string") return unknown(header);
  if (body[8] !== COMMA) return unknown("separator");
  const lamp = body[7]!;
  if ((lamp & LAMP_ALWAYS_ONE) === 0 || (lamp & LAMP_ALWAYS_ZERO) !== 0) return unknown("lamp");
  if (header.status === "OL") return { type: "overload", format: "cas22" };

  // The header and the lamp byte say the same thing twice; a frame in which
  // they disagree was damaged on the line.
  const stable = header.status === "ST";
  const gross = header.mode === "GS";
  if (((lamp & LAMP_STABLE) !== 0) !== stable) return unknown("lamp");
  if (((lamp & LAMP_GROSS) !== 0) !== gross) return unknown("lamp");

  const text = ascii(body, 9, 17);
  const milli = parseDataField(text);
  if (milli === null) return unknown("data");
  if (body[17] !== SPACE) return unknown("separator");
  const unit = parseUnit(ascii(body, 18, 20));
  if (!unit) return unknown("unit");
  return {
    type: "weight",
    format: "cas22",
    stable,
    mode: gross ? "gross" : "net",
    hold: (lamp & LAMP_HOLD) !== 0,
    zero: (lamp & LAMP_ZERO) !== 0,
    tare: (lamp & LAMP_TARE) !== 0,
    deviceId: body[6]!,
    unit,
    milli,
    weightKg: toKg(milli, unit),
    text,
  };
}

function parseAnd18(body: Uint8Array): ParsedFrame {
  const header = parseHeader(body);
  if (typeof header === "string") return unknown(header);
  if (header.status === "OL") return { type: "overload", format: "and18" };
  const text = ascii(body, 6, 14);
  const milli = parseDataField(text);
  if (milli === null) return unknown("data");
  const unit = parseUnit(ascii(body, 14, 16));
  if (!unit) return unknown("unit");
  return {
    type: "weight",
    format: "and18",
    stable: header.status === "ST",
    mode: header.mode === "GS" ? "gross" : "net",
    hold: null,
    zero: null,
    tare: null,
    deviceId: null,
    unit,
    milli,
    weightKg: toKg(milli, unit),
    text,
  };
}

function parseCas10(body: Uint8Array): ParsedFrame {
  const text = ascii(body, 0, 8);
  if (parseDataField(text) === null) return unknown("data");
  return { type: "diagnostic", format: "cas10", text };
}

/** Decodes one line as received, without its CR LF terminator. */
export function parseFrame(body: Uint8Array): ParsedFrame {
  switch (body.length) {
    case 0:
      return unknown("empty");
    case 20:
      return parseCas22(body);
    case 16:
      return parseAnd18(body);
    case 8:
      return parseCas10(body);
    default:
      return unknown("length");
  }
}

/**
 * Cuts the byte stream of the port into lines. CR LF is the only terminator;
 * a device id of 13 or 10 inside a 22-byte frame can never form that pair,
 * because the byte after the id always has bit 7 set and the byte before it
 * is a comma.
 */
export class FrameSplitter {
  private buffer: number[] = [];
  private discarding = false;
  private discardSawCR = false;

  /**
   * Feeds received bytes; returns completed lines (terminator removed) and
   * one overlong diagnostic sample, oldest first. After an overlong line
   * do not treat its suffix as a new frame, even if it resembles a valid
   * positive weight. Wait for a real CR LF boundary, including across chunks.
   */
  push(chunk: Uint8Array): Uint8Array[] {
    const lines: Uint8Array[] = [];
    for (const byte of chunk) {
      if (this.discarding) {
        if (this.discardSawCR && byte === LF) {
          this.discarding = false;
          this.discardSawCR = false;
        } else {
          this.discardSawCR = byte === CR;
        }
        continue;
      }
      this.buffer.push(byte);
      const n = this.buffer.length;
      if (n >= 2 && this.buffer[n - 2] === CR && this.buffer[n - 1] === LF) {
        lines.push(Uint8Array.from(this.buffer.slice(0, n - 2)));
        this.buffer = [];
      } else if (n > MAX_LINE_BYTES) {
        // Keep a bounded raw sample visible. Its length makes it unrecognised.
        // Drop the remainder of this damaged line, not just the first chunk.
        lines.push(Uint8Array.from(this.buffer));
        this.buffer = [];
        this.discarding = true;
        this.discardSawCR = byte === CR;
      }
    }
    return lines;
  }

  reset(): void {
    this.buffer = [];
    this.discarding = false;
    this.discardSawCR = false;
  }
}

// ---------------------------------------------------------------- hex

export function bytesToHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

/** `null` unless the text is an even number of hex digits. */
export function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** The stored form of a reading's raw frame: the line plus its CR LF, lower-case hex. */
export function frameToHex(body: Uint8Array): string {
  return bytesToHex(body) + "0d0a";
}

/**
 * Decodes a stored raw frame. The text must be the complete frame including
 * its CR LF — anything else is "unknown".
 */
export function parseFrameHex(hex: string): ParsedFrame {
  const bytes = hexToBytes(hex);
  if (!bytes || bytes.length < 2) return unknown("length");
  const n = bytes.length;
  if (bytes[n - 2] !== CR || bytes[n - 1] !== LF) return unknown("length");
  return parseFrame(bytes.subarray(0, n - 2));
}

/** Text rendering of a line for the set-up screen: printable ASCII as is, every other byte as «·». */
export function bytesToPrintable(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : "·";
  return s;
}
