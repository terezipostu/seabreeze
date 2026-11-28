/**
 * What an exit of a weighbridge trip needs.
 *
 * An exit closes the trip, so by then both weights have to be known and Brutto
 * may not be smaller than Tara. A weight read at entry counts: the truck that
 * came in with Brutto read only needs Tara on the way out, and a record that
 * already has both needs no new reading at all. The server checks the same
 * thing where the exit is stored; this copy tells the operator before anything
 * is sent — or, without internet, before the exit is kept for sending.
 */
export type ExitProblem = "needBoth" | "negative";

export type Weights = { gross: number | null; tare: number | null; net: number | null };

type Reading = { kind: "gross" | "tare"; weightKg: number };

/** The weights of a trip after the readings taken now: the latest reading of a kind replaces what the record had. */
export function weightsAfter(
  had: { grossKg: number | null | undefined; tareKg: number | null | undefined },
  readings: readonly Reading[],
): Weights {
  let gross = had.grossKg ?? null;
  let tare = had.tareKg ?? null;
  for (const r of readings) {
    if (r.kind === "gross") gross = r.weightKg;
    else tare = r.weightKg;
  }
  const net = gross != null && tare != null ? Math.round((gross - tare) * 1000) / 1000 : null;
  return { gross, tare, net };
}

export function exitProblem(w: Pick<Weights, "gross" | "tare">): ExitProblem | null {
  if (w.gross == null || w.tare == null) return "needBoth";
  if (w.gross < w.tare) return "negative";
  return null;
}
