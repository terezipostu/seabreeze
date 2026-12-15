/**
 * What the offline code needs to know about «Tərəzi məlumatlarının silinməsi». Kept apart from `scale-wipe.ts`,
 * which pulls in the import code; the offline code must not depend on that.
 */
import { getSettings } from "./settings";

/** The text an operation gets back when it was made before the wipe and waited on a post computer. */
export const WIPED_OPERATION_REASON = "Tərəzi məlumatları silindiyi üçün bu əməliyyat qəbul edilmir";

/** True when an operation made at `occurredAt` was made before the last wipe. */
export async function madeBeforeWipe(occurredAt: Date): Promise<boolean> {
  return predatesWipe(occurredAt, (await getSettings()).scaleWipedAt);
}

export function predatesWipe(occurredAt: Date, scaleWipedAt: Date | null) {
  return !!scaleWipedAt && occurredAt.getTime() <= scaleWipedAt.getTime();
}
