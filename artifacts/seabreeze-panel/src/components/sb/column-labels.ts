import type { CSSProperties } from "react";

/** One set of localized headings per table, also used as phone row labels.
 * Only supply UI strings, never values from the rows. */
export function columnLabels(head: string[]): CSSProperties {
  return Object.fromEntries(head.map((name, i) => ["--sb-col-" + (i + 1), JSON.stringify(name)]));
}
