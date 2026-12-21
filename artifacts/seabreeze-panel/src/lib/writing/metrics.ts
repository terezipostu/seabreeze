type SourceCounts = Record<"local" | "learned" | "external" | "total", number>;

/** Count applications and accepted choices, including corrections that were
 * later undone. A request, an unused suggestion or an undo is not an application. */
export function localShare({ local, learned, external, total }: SourceCounts) {
  if (![local, learned, external, total].every(n => Number.isSafeInteger(n) && n >= 0) ||
      total === 0 || local + learned + external !== total) return null;
  const count = local + learned;
  // Fewer than 100 corrections means one correction accounts for more than
  // one percentage point. This is a sample-size cue, not a significance test.
  return { count, total, percent: (100 * count) / total, smallSample: total < 100 };
}
