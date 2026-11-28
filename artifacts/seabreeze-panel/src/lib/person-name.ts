/**
 * «Sürücü» field (v2.6): the first letter of a word the operator types becomes
 * a capital letter of the Azerbaijani alphabet — i → İ, ı → I. Nothing else
 * changes: the other letters stay as typed, the text keeps its length (so the
 * cursor stays where it was), and text that was already in the field — a name
 * filled from the vehicle card or picked from the list — is never rewritten.
 *
 * A word starts at the beginning of the field and after a space.
 */
import type { ChangeEvent } from "react";

const SPECIAL_UPPER: Record<string, string> = { i: "İ", ı: "I" };

/** Upper-case form of one letter in the Azerbaijani alphabet, or the letter itself when it has no single-letter capital. */
function upperLetter(ch: string): string {
  const special = SPECIAL_UPPER[ch];
  if (special) return special;
  const up = ch.toUpperCase();
  // «ß» → «SS» and the like would change the length of the text; such letters stay as typed.
  return up.length === ch.length ? up : ch;
}

function isSpace(ch: string | undefined): boolean {
  return ch === " " || ch === "\u00a0" || ch === "\t";
}

/**
 * The part of `next` the operator has just typed, as [from, to).
 *
 * With the cursor position known, the typed text ends at the cursor and
 * everything after it is the unchanged tail of `previous`; that settles cases
 * a plain comparison cannot ("a a" → "a aa": which «a» is new?). Without it,
 * the range is whatever differs between the two texts.
 */
function typedRange(previous: string, next: string, caret: number | null): [number, number] {
  let to = next.length;
  let tail = 0;
  const maxTail = Math.min(previous.length, next.length);
  if (caret !== null && caret >= 0 && caret <= next.length && previous.endsWith(next.slice(caret))) {
    to = caret;
    tail = next.length - caret;
  } else {
    while (tail < maxTail && previous[previous.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
    to = next.length - tail;
  }
  const headLimit = Math.min(previous.length - tail, to);
  let from = 0;
  while (from < headLimit && previous[from] === next[from]) from++;
  return [from, to];
}

/**
 * `next` with the first letter of every word inside the just-typed part made
 * a capital. `previous` is the text of the field before the keystroke, `caret`
 * the cursor position after it.
 */
export function capitaliseTyped(previous: string, next: string, caret: number | null = null): string {
  const [from, to] = typedRange(previous, next, caret);
  if (to <= from) return next;
  let out = next.slice(0, from);
  for (let i = from; i < to; i++) {
    const ch = next[i]!;
    out += i === 0 || isSpace(next[i - 1]) ? upperLetter(ch) : ch;
  }
  return out + next.slice(to);
}

/** Typing, pasting and dropping are the operator's own text; a value picked from a suggestion list is not. */
const TYPED_INPUT = new Set(["insertText", "insertFromPaste", "insertFromDrop"]);

/**
 * For the `onChange` of a name input: applies {@link capitaliseTyped} to the
 * element (cursor kept) and returns the text to store.
 */
export function applyNameCapitals(e: ChangeEvent<HTMLInputElement>, previous: string): string {
  const el = e.target;
  const next = el.value;
  const inputType = (e.nativeEvent as Partial<InputEvent>).inputType;
  if (!inputType || !TYPED_INPUT.has(inputType)) return next;
  const caret = el.selectionStart;
  const fixed = capitaliseTyped(previous, next, caret);
  if (fixed !== next) {
    el.value = fixed;
    if (caret !== null) el.setSelectionRange(caret, caret);
  }
  return fixed;
}
