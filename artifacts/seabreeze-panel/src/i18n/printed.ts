import { az } from "./az";
import { fill, type TKey } from "./index";

/**
 * Always Azerbaijani, whatever language the panel is shown in. For what leaves
 * the panel as a document of the company: the printed receipt.
 */
export function tAz(key: TKey, vars?: Record<string, string | number>): string {
  return fill(az[key] ?? key, vars);
}

/** `tk` in Azerbaijani, whatever language the panel is shown in. */
export function tkAz(prefix: string, key: string | null | undefined): string {
  if (!key) return "—";
  return (az as Record<string, string>)[`${prefix}.${key}`] ?? key;
}
