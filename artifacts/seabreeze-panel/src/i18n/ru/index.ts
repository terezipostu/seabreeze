import type { AzKey } from "../az";
import { part1 } from "./part1";
import { part2 } from "./part2";
import { part3 } from "./part3";
import { part4 } from "./part4";
import { part5 } from "./part5";

/**
 * The Russian dictionary: the same keys as the Azerbaijani one, in the same order.
 * The type makes a missing key a compile error; `i18n.test.ts` also checks the
 * placeholders and the words that must not appear in any language.
 *
 * A noun that follows a number is written with its three forms —
 * `{n} {n|строка|строки|строк}` — and the form is chosen from the value of `n`.
 */
export const ru: Record<AzKey, string> = { ...part1, ...part2, ...part3, ...part4, ...part5 };
