import { fromLocalInput, toLocalInput } from "./baku-time";

export type RegistrationTime = { date: string; time: string };

export function registrationClock(now: Date): RegistrationTime {
  const value = toLocalInput(now);
  return { date: value.slice(0, 10), time: value.slice(11) };
}

// Untouched fields use one instant at save, including seconds. Once edited,
// keep the two displayed parts together even across midnight or a retry.
export function registrationInstant(edited: RegistrationTime | null, now: Date): string | null {
  if (!edited) return now.toISOString();
  const local = edited.date + "T" + edited.time;
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local)) return null;
  const instant = fromLocalInput(local);
  return instant && toLocalInput(instant) === local ? instant : null;
}

// Both directions start a scale trip. Only an outbound document is timed at exit.
export function registrationTimeField(operation: string, direction: string): "entryAt" | "exitAt" {
  return operation !== "scale" && direction === "out" ? "exitAt" : "entryAt";
}
