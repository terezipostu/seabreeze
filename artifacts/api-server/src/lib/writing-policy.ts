import { lstat } from "node:fs/promises";
import { request } from "node:http";
import publicWords from "./writing-public.json" with { type: "json" };
import { HttpError } from "./http-error";

export const ORIGIN = "https://test.sbconstruction.az";
export const MODEL = "@cf/google/gemma-4-26b-a4b-it";
const SOCKET = "/run/sbstage-ai/ai.sock";

export const categories = ["project", "material", "make", "place", "company", "option", "unit"];
export const anonymous = ["person", "text", "query"];
const events = new Set(["apply", "accept", "undo"]);
const sources = new Set(["local", "learned", "external"]);

export function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new HttpError(400, "Yanlış sorğu");
}
export function object(input: unknown): Record<string, unknown> {
  requireValid(input && typeof input === "object" && !Array.isArray(input));
  return input as Record<string, unknown>;
}
export function spelling(value: unknown) {
  requireValid(typeof value === "string" && value.length <= 160 && !/[\p{Cc}\p{Cf}]/u.test(value));
  const trimmed = value.normalize("NFC").trim().replace(/\s+/gu, " ");
  requireValid(trimmed && /\p{L}/u.test(trimmed));
  return trimmed;
}

export const key = (value: string) => value.toLocaleLowerCase("az");
const digits = (s: string) => s.match(/\p{N}+/gu)?.join("/") ?? "";
// Keep administrator edits within the same coverage the browser can apply.
// A company form or numeric designation cannot be silently rewritten.
const allowed = (s: string) => /^[\p{L}\p{M}\d .(),&’'–—‐-]+$/u.test(s) &&
  !/(?:\d.*\d.*\d|www\.|\p{L}\.\p{L}|(?:^| )(?:token|password|şifrə|пароль)(?: |$))/iu.test(s);
const suffix = (s: string) => s.toLowerCase().match(/(?:^| )(mmc|asc|qsc|ltd|llc|inc|ojsc|cjsc|jsc)$/u)?.[1];

export function entryInput(input: unknown) {
  const { kind, original, replacement, approved } = object(input);
  requireValid(typeof kind === "string" && categories.includes(kind) && typeof approved === "boolean");
  const a = spelling(original), b = spelling(replacement);
  requireValid(a !== b && allowed(a) && allowed(b) && digits(a) === digits(b));
  if (kind === "company" || kind === "option") requireValid(!suffix(a) || suffix(a) === suffix(b));
  return { kind, original: a, normalized: key(a), replacement: b, approved };
}

export function eventInput(input: unknown) {
  const { kind, source, action, original, replacement, entryId } = object(input);
  requireValid(typeof kind === "string" && (categories.includes(kind) || anonymous.includes(kind)));
  requireValid(typeof source === "string" && sources.has(source));
  requireValid(typeof action === "string" && events.has(action));
  // Do not persist person, unstructured text, private company strings or search data,
  // even when a client accidentally includes the fields.
  const linked = source === "learned" && typeof entryId === "number" && Number.isSafeInteger(entryId) &&
    entryId > 0 && entryId <= 2147483647 ? entryId : null;
  const base = { kind, source, action, entryId: linked, original: "", normalized: "", replacement: "" };
  if (linked || anonymous.includes(kind) || kind === "company" || kind === "option" || !original || !replacement) return base;
  try {
    const row = entryInput({ kind, original, replacement, approved: false });
    return { ...base, original: row.original, normalized: row.normalized, replacement: row.replacement };
  } catch {
    return base;
  }
}

// Deliberately closed vocabulary. A misspelling is mapped locally to *existing*
// public word indexes. Reject unmatched words, all numbers and mixed content.
// The bridge independently validates indexes and builds its own prompt.
type PublicKind = "make" | "material" | "project";
export type Hint = { version: number; kind: PublicKind; ids: number[] };
const fold = (s: string) => key(s).replace(/[ı]/g, "i").replace(/ə/g, "e")
  .normalize("NFD").replace(/\p{M}/gu, "");
function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j++) {
      next.push(Math.min(1 + next[j]!, 1 + row[j + 1]!, (a[i] === b[j] ? 0 : 1) + row[j]!));
    }
    row = next;
  }
  return row[b.length]!;
}

export function publicHint(kind: string, original: string): Hint | null {
  if (kind !== "make" && kind !== "material" && kind !== "project") return null;
  if (!/^[\p{L} -]{3,60}$/u.test(original)) return null;
  const parts = fold(original).split(/[ -]+/u);
  const list = publicWords[kind];
  if (parts.length > 4 || parts.some(s => !s || s.length > 20) ||
      list.labels.some(s => fold(s) === fold(original))) return null;
  const ids: number[] = [];
  for (const part of parts) {
    let best = part.length >= 8 ? 2 : part.length >= 4 ? 1 : 0;
    let id = -1;
    for (const [i, word] of list.hints.entries()) {
      const d = distance(part, fold(word));
      if (d > best) continue;
      if (!d) { id = i; break; }
      id = (id !== -1 && d === best) ? -2 : i;
      best = d;
    }
    if (id < 0) return null;
    ids.push(id);
  }
  return { version: publicWords.version, kind, ids };
}

export async function bridgePresent() {
  try { return (await lstat(SOCKET)).isSocket(); }
  catch { return false; }
}

type State = "ok" | "unavailable" | "limited" | "invalid";
export type Answer = { state: State; suggestions: string[]; cost: number | null; seconds: number };
const unavailable: Answer = { state: "unavailable", suggestions: [], cost: null, seconds: 60 };
export function decodeAnswer(hint: Hint, input: unknown): Answer {
  const { state, indices, cost, seconds } = object(input);
  if (state === "limited") return { ...unavailable, state, cost: 0, seconds:
    typeof seconds === "number" && Number.isInteger(seconds) && seconds > 0 && seconds <= 86400 ? seconds : 300 };
  const used = typeof cost === "number" && Number.isFinite(cost) && cost > 0 ? cost : null;
  if (state === "invalid") return { ...unavailable, state, cost: used };
  const allowed = publicWords[hint.kind].labels;
  if (state !== "ok" || !Array.isArray(indices) || indices.length > 3 ||
      indices.some(i => !Number.isInteger(i) || i < 0 || i >= allowed.length)) return unavailable;
  return { state, suggestions: [...new Set(indices.map(i => allowed[i]!))], cost: used, seconds: 0 };
}

export async function rank(hint: Hint): Promise<Answer> {
  const body = JSON.stringify(hint);
  try {
    return await new Promise<Answer>((resolve, reject) => {
      const query = request({
        socketPath: SOCKET, path: "/rank", method: "POST", agent: false,
        signal: AbortSignal.timeout(4200),
        headers: { "content-length": Buffer.byteLength(body), "content-type": "application/json" },
      }, res => {
        let raw = "";
        res.on("error", reject);
        res.setEncoding("utf8");
        res.on("data", part => {
          raw += part;
          if (raw.length > 1024) query.destroy(new Error("SIZE"));
        });
        res.on("end", () => {
          try { resolve(res.statusCode === 200 ? decodeAnswer(hint, JSON.parse(raw)) : unavailable); }
          catch { resolve(unavailable); }
        });
      });
      query.on("error", reject);
      query.end(body);
    });
  } catch { return unavailable; }
}
