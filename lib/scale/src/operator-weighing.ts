type Weight = "gross" | "tare";

/** A truck arriving loaded starts with gross. A truck collecting cargo starts empty. */
export function operatorFirstReading(role: string, direction: string | null): Weight | null {
  if (role !== "op_1c") return null;
  if (direction === "in") return "gross";
  if (direction === "out") return "tare";
  return null;
}

/** Preserve the first reading, including trips opened under the old rules.
 * Existing complete pairs and internal trips keep their previous behavior. */
export function operatorExitReading(
  role: string,
  trip: { direction: string | null; grossKg?: number | null; tareKg?: number | null },
): Weight | null {
  if (!operatorFirstReading(role, trip.direction)) return null;
  if (trip.grossKg != null && trip.tareKg == null) return "tare";
  if (trip.tareKg != null && trip.grossKg == null) return "gross";
  return null;
}
