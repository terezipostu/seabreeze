import type { ParsedFrame } from "@workspace/scale";

export type Cue = "tone" | "speak" | "dialog";

/** Start a fresh sequence only when readiness changes, not on every keystroke.
 * A sleeping tab catches up with one meaningful cue instead of a burst. */
export function reminderAfter(ageMs: number): { at: number; cue: Cue } {
  if (ageMs < 5_000) return { at: 5_000, cue: "tone" };
  if (ageMs < 10_000) return { at: 10_000, cue: "speak" };
  if (ageMs < 20_000) return { at: 20_000, cue: "dialog" };
  return { at: 35_000 + Math.floor((ageMs - 20_000) / 15_000) * 15_000, cue: "speak" };
}

export function startReminders(cue: (event: Cue) => void) {
  const start = Date.now();
  let timer: ReturnType<typeof setTimeout>;
  const schedule = (age: number) => {
    const step = reminderAfter(age);
    timer = setTimeout(() => {
      const elapsed = Math.max(step.at, Date.now() - start);
      cue(age < 20_000 && elapsed >= 20_000 ? "dialog" : elapsed >= 10_000 ? "speak" : step.cue);
      schedule(elapsed);
    }, step.at - age);
  };
  schedule(0);
  return () => clearTimeout(timer);
}

/** Missing, unstable, held or net frames are never a departure. Allow minor
 * zero drift (up to 20 kg and no more than 1% of this truck's reading). */
export function emptyScale(frame: ParsedFrame | null, truckKg: number) {
  return truckKg > 0 && frame?.type === "weight" && frame.mode === "gross" && frame.stable
    && !frame.hold && Math.abs(frame.weightKg) <= Math.min(20, truckKg / 100);
}
