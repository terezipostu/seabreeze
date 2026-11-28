import type { ParsedFrame, WeightUnit } from "./frames";

/**
 * Why a frame cannot become an official weight.
 *
 * - `unrecognised` — the line is not one of the known frame layouts
 * - `diagnostic`   — the 10-byte layout: a number with no stability or unit
 * - `overload`     — the indicator reports overload
 * - `hold`         — the indicator is holding an earlier value (hold lamp)
 * - `unstable`     — the weight is still moving
 * - `net`          — the indicator shows a net weight (a tare is set on it)
 * - `not_positive` — zero or below
 */
export type OfficialReject =
  | "unrecognised"
  | "diagnostic"
  | "overload"
  | "hold"
  | "unstable"
  | "net"
  | "not_positive";

export type OfficialCheck =
  | { ok: true; weightKg: number; milli: number; unit: WeightUnit }
  | { ok: false; reason: OfficialReject };

/**
 * The only weight the panel and the server ever accept: a recognised frame
 * that is stable, gross, not held, not overloaded and above zero.
 */
export function checkOfficial(frame: ParsedFrame): OfficialCheck {
  if (frame.type === "unknown") return { ok: false, reason: "unrecognised" };
  if (frame.type === "diagnostic") return { ok: false, reason: "diagnostic" };
  if (frame.type === "overload") return { ok: false, reason: "overload" };
  if (frame.hold) return { ok: false, reason: "hold" };
  if (!frame.stable) return { ok: false, reason: "unstable" };
  if (frame.mode !== "gross") return { ok: false, reason: "net" };
  if (frame.milli <= 0) return { ok: false, reason: "not_positive" };
  return { ok: true, weightKg: frame.weightKg, milli: frame.milli, unit: frame.unit };
}

/** A frame older than this is not "the reading of this moment". */
export const FRESH_MS = 2000;

export type TimedFrame = {
  /** Arrival time in milliseconds on any clock, as long as `now` uses the same one. */
  at: number;
  frame: ParsedFrame;
  /** The complete frame (with CR LF) as lower-case hex. */
  hex: string;
};

/**
 * - `no_data`  — nothing arrived within the last {@link FRESH_MS}
 * - `settling` — the latest frame is acceptable but the one before it was
 *   missing, old or different; the protocol has no checksum, so one frame
 *   alone is not trusted
 */
export type LiveReject = OfficialReject | "no_data" | "settling";

export type LiveDecision =
  | { ok: true; weightKg: number; hex: string; at: number }
  | { ok: false; reason: LiveReject };

function isFresh(at: number, now: number): boolean {
  const age = now - at;
  return age >= 0 && age <= FRESH_MS;
}

/**
 * Decides whether «read from the scale» may take a weight right now. `last`
 * and `previous` are the two most recent lines of the port, whatever they
 * contained.
 */
export function decideLive(
  last: TimedFrame | null,
  previous: TimedFrame | null,
  now: number,
): LiveDecision {
  if (!last || !isFresh(last.at, now)) return { ok: false, reason: "no_data" };
  const check = checkOfficial(last.frame);
  if (!check.ok) return check;
  if (!previous || !isFresh(previous.at, now)) return { ok: false, reason: "settling" };
  const before = checkOfficial(previous.frame);
  if (!before.ok || before.milli !== check.milli || before.unit !== check.unit)
    return { ok: false, reason: "settling" };
  return { ok: true, weightKg: check.weightKg, hex: last.hex, at: last.at };
}
