import { fixedProjectLabel, type WritingKind } from "../writing";
import { distance, fold } from "./features";
import { legalForm } from "./company";

export type WritingSource = "local" | "learned" | "external";
type Pair = { id?: number; kind: WritingKind; original: string; replacement: string };
type Decision = { entryId?: number; value: string; suggestions: string[] };
type Notice = { entryId?: number; original?: string; replacement?: string; kind: WritingKind; source: WritingSource; action: "apply" | "accept" | "undo" };
type Dictionary = { enabled: boolean; external: boolean; entries: Pair[] };
type Advice = { source: WritingSource; suggestions: string[] };
type Transport = <T>(path: string, signal: AbortSignal, data?: unknown) => Promise<T>;

const canSuggest = new Set<WritingKind>(["make", "material", "project"]);
const canLearn = new Set<WritingKind>([...canSuggest, "place", "company", "unit", "option"]);
const normalize = (word: string) => word.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("az");
const sensitive = /(?:^|[ -])(?:token|password|secret|şifrə|parol|пароль|bearer|api[ -]?key)(?:[ -]|$)/iu;
const label = (word: string) => typeof word === "string" && word.length <= 160 && !sensitive.test(word) && /^[\p{L}\p{M}\d .(),&’'–—‐-]+$/u.test(word) &&
  /\p{L}/u.test(word) && !/(?:\d{4}|\d.*\d.*\d|www\.|\p{L}\.\p{L})/iu.test(word);
const numbers = (word: string) => word.match(/\d+/gu)?.join("/") ?? "";

function compatible(kind: WritingKind, raw: string, next: string) {
  if (!label(next) || numbers(raw) !== numbers(next)) return false;
  const suffix = legalForm(fold(raw));
  return !suffix || (kind !== "company" && kind !== "option") || legalForm(fold(next)) === suffix;
}

// Names, notes, search terms, IDs and free-form data never leave the browser.
// New terms are sent to the panel's own server only for specific catalogue fields.
// The server has a separate, much narrower public vocabulary for the provider.
export function suggestionAllowed(kind: WritingKind, word: string) {
  return canSuggest.has(kind) && !sensitive.test(word) && word.length >= 4 && word.length <= 60 &&
    /^\p{L}+(?:[ -]\p{L}+){0,3}$/u.test(word.trim()) &&
    !/\p{Ll}\p{Lu}|\p{L}{21}/u.test(word);
}

export function correctionEvent(kind: WritingKind, original: string, replacement: string, source: WritingSource,
  action: Notice["action"], entryId?: number): Notice {
  const masked: Notice = { kind, source, action };
  if (source === "learned" && entryId) return { ...masked, entryId };
  if (!canLearn.has(kind) || kind === "option" || kind === "company" || !label(original) || !compatible(kind, original, replacement)) return masked;
  // Ordinary automatic edits need only counters. Preserve the pair for explicit
  // confirmation and usage/undo of an existing entry in our private dictionary.
  return source === "learned" || action === "accept"
    ? { ...masked, original: original.trim(), replacement: replacement.trim() } : masked;
}

class LearnedNames {
  // A fuzzy match is a suggestion, never authority to rewrite an operator's input.
  private exact = new Map<string, Map<string, number | undefined>>();
  private buckets = new Map<string, Pair[]>();
  private approved = new Map<string, Set<string>>();
  constructor(entries: Pair[]) {
    for (const row of entries) {
      if (!row || !canLearn.has(row.kind) || !label(row.original) || !compatible(row.kind, row.original, row.replacement)) continue;
      const target = row.kind + ":" + normalize(row.replacement);
      const labels = this.approved.get(target) ?? new Set<string>();
      labels.add(row.replacement);
      this.approved.set(target, labels);
      const name = normalize(row.original);
      const key = row.kind + ":" + name;
      const values = this.exact.get(key) ?? new Map<string, number | undefined>();
      values.set(row.replacement, row.id);
      this.exact.set(key, values);
      const bucket = row.kind + ":" + name[0];
      const candidates = this.buckets.get(bucket) ?? [];
      candidates.push({ ...row, original: name });
      this.buckets.set(bucket, candidates);
    }
  }

  find(kind: WritingKind, raw: string, near: boolean): Decision | undefined {
    if (!canLearn.has(kind) || !label(raw)) return;
    const name = normalize(raw);
    const key = kind + ":" + name;
    const names = this.exact.get(key);
    const approved = this.approved.get(key);
    if (approved?.has(raw)) return { value: raw, suggestions: [] };
    if (names?.size === 1) {
      const [value, entryId] = [...names][0]!;
      return { value, entryId, suggestions: [] };
    }
    if (names) return { value: raw, suggestions: [...names.keys()].slice(0, 3) };
    if (approved?.size === 1) return { value: [...approved][0]!, suggestions: [] };
    if (approved) return { value: raw, suggestions: [...approved].slice(0, 3) };
    if (!near || name.length < 6) return;
    const candidates = new Set<string>();
    for (const pair of this.buckets.get(kind + ":" + name[0]) ?? []) {
      if (Math.abs(pair.original.length - name.length) <= 1 && distance(pair.original, name, 1) === 1 &&
          normalize(pair.replacement) !== name && compatible(kind, raw, pair.replacement)) candidates.add(pair.replacement);
      if (candidates.size === 3) break;
    }
    return candidates.size ? { value: raw, suggestions: [...candidates] } : undefined;
  }
}

/** One in-memory cache per signed-in operator. Nothing is persisted in browser
 * storage or transferred when a second person starts using the terminal. */
export class WritingSession {
  private dictionary = new LearnedNames([]);
  private enabled = false;
  private external = false;
  private revision = 0;
  private closed = false;
  private queued: Notice[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private requests = new Map<string, { until: number; result: Promise<Advice | undefined> }>();
  private active = new Set<AbortController>();
  private loading = 0;
  private snapshot = "";
  constructor(private transport: Transport, private online: () => boolean) {}

  private async request<T>(path: string, data?: unknown) {
    if (this.closed || !this.online()) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    this.active.add(controller);
    try {
      const response = await this.transport<T>("/api/writing/" + path, controller.signal, data);
      if (!this.closed && !controller.signal.aborted) return response;
    } catch {
      // Connectivity and quota errors have no effect on typing, saving or the
      // last authorized local dictionary. The next refresh will try again.
    } finally {
      clearTimeout(timeout);
      this.active.delete(controller);
    }
    return undefined;
  }

  async refresh() {
    const call = ++this.loading;
    const dictionary = await this.request<Dictionary>("dictionary");
    if (!dictionary || call !== this.loading || !Array.isArray(dictionary.entries)) return;
    const snapshot = JSON.stringify(dictionary);
    if (snapshot === this.snapshot) return;
    this.snapshot = snapshot;
    this.enabled = dictionary.enabled === true;
    this.external = this.enabled && dictionary.external === true;
    this.dictionary = new LearnedNames(this.enabled ? dictionary.entries : []);
    this.revision++;
    this.requests.clear();
    if (!this.enabled) this.queued = [];
  }

  get version() { return this.revision; }

  lookup(kind: WritingKind, raw: string, near = false) {
    if (!this.enabled || this.closed || (kind === "project" && fixedProjectLabel(raw))) return;
    return this.dictionary.find(kind, raw, near);
  }

  suggest(kind: WritingKind, original: string) {
    if (!this.external || this.closed || !this.online() || !suggestionAllowed(kind, original)) return;
    const revision = this.revision;
    const key = kind + ":" + normalize(original);
    const cached = this.requests.get(key);
    if (cached && cached.until > Date.now()) return cached.result;
    if (this.requests.size >= 128) this.requests.delete(this.requests.keys().next().value!);
    const result = this.request<Advice>("suggest", { kind, original }).then(response => {
      if (this.closed || this.revision !== revision || !response || !Array.isArray(response.suggestions)) return;
      const choices = response.suggestions.filter(s => typeof s === "string" && s !== original && compatible(kind, original, s));
      // A temporary pause is returned as an empty local response. Only a
      // completed ranking (including no match) or a useful suggestion earns
      // the longer cache interval. Never extend a newer request's deadline.
      const active = this.requests.get(key);
      if (active?.result === result && (response.source === "external" || choices.length)) {
        active.until = Date.now() + 300_000;
      }
      if (!choices.length) return;
      return { source: response.source, suggestions: [...new Set(choices)].slice(0, 3) };
    });
    this.requests.set(key, { until: Date.now() + 60_000, result });
    return result;
  }

  track(notice: Notice) {
    if (!this.enabled || this.closed || !this.online()) return;
    this.queued.push(notice);
    if (this.queued.length >= 20) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), 1200);
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.queued.length) void this.request("events", { events: this.queued.splice(0, 20) });
  }
  close() {
    this.closed = true;
    this.snapshot = "";
    clearTimeout(this.timer);
    for (const request of this.active) request.abort();
    this.requests.clear();
    this.queued = [];
    this.dictionary = new LearnedNames([]);
  }
}
