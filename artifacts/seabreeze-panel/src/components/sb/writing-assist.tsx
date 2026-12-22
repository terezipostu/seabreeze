import { useEffect, type FormEvent, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { defaultWritingKind } from "@/lib/writing/fields";
import { ToastAction } from "@/components/ui/toast";
import { toast } from "@/hooks/use-toast";
import { t } from "@/i18n";
import type { SearchEntry } from "@/lib/registration-template-search";
import { advise, checkedSuggestion, liveCorrection, settledLabel, type WritingKind } from "@/lib/writing";
import { correctionEvent, WritingSession, type WritingSource } from "@/lib/writing/hybrid";
import { fieldOffer, useWritingPointerGuard } from "./writing-feedback";
import { customFetch } from "@workspace/api-client-react";

type Field = HTMLInputElement | HTMLTextAreaElement;
type AllowCorrection = (raw: string, target: string) => boolean;
let session: WritingSession | undefined;
type Correction = { kind: WritingKind; source: WritingSource; entryId?: number; original: string; replacement: string; caret: number; dismiss?: () => void };
// Each real edit invalidates asynchronous replies, even if the new value
// happens to be the same string as a previous edit.
const edits = new WeakMap<Field, number>();
const correcting = new WeakSet<Field>();
const wholeReplacement = new WeakSet<Field>();
const dirty = new WeakSet<Field>();
const composing = new WeakSet<Field>();
const last = new WeakMap<Field, Correction>();
const undone = new WeakMap<Field, { kind: WritingKind; prefix: string }>();
const timers = new WeakMap<Field, ReturnType<typeof setTimeout>>();
const replacing = new WeakSet<Field>();
export const isWritingChange = (node: Field) => replacing.has(node);

function cancel(node: Field) {
  clearTimeout(timers.get(node));
  timers.delete(node);
}

function editable(node: Field) {
  return node.isConnected && !node.closest("[data-writing-skip]") && !node.disabled && !node.readOnly && !composing.has(node) &&
    (node.type === "text" || node.type === "search" || node.type === "textarea") && !["decimal", "numeric", "tel"].includes(node.inputMode);
}

// A real input event keeps native forms, controlled React fields and
// react-hook-form in sync. Keep the visible line and insertion point.
function replace(node: Field, value: string, caret = value.length) {
  if (!editable(node) || (node.maxLength >= 0 && value.length > node.maxLength)) return false;
  const scroll = node.scrollTop;
  replacing.add(node);
  try {
    node.setRangeText(value, 0, node.value.length, "end");
    node.setSelectionRange(caret, caret);
    node.scrollTop = scroll;
    node.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText" }));
  } finally {
    replacing.delete(node);
  }
  return node.value === value;
}

function undo(node: Field, change: Correction) {
  if (last.get(node) !== change || node.value !== change.replacement || !replace(node, change.original, change.caret)) return false;
  cancel(node);
  last.delete(node);
  undone.set(node, { kind: change.kind, prefix: change.original.trimEnd() });
  dirty.delete(node);
  change.dismiss?.();
  session?.track(correctionEvent(change.kind, change.original, change.replacement, change.source, "undo", change.entryId));
  return true;
}

const notice = {
  placement: "top-start",
  className: "py-2 pl-3 pr-7 shadow-md border-[#cbdced] bg-white text-[#173552]",
} as const;

function notify(node: Field, kind: WritingKind, change: Correction) {
  if (change.dismiss || last.get(node) !== change || !node.isConnected || node.value !== change.replacement) return;
  change.dismiss = toast({
    ...notice,
    title: t("writing.fixed"),
    description: kind !== "person" && kind !== "text" ? <span className="break-words">{change.replacement}</span> : undefined,
    duration: 5000,
    action: <ToastAction altText={t("writing.undo")} data-testid="writing-undo"
      onMouseDown={e => e.preventDefault()} onClick={() => undo(node, change)}>{t("writing.undo")}</ToastAction>,
  }).dismiss;
}

/** Attach only to human writing fields. A passive visit to prefilled data
 * never changes it. Each field has at most one pending check or notice. */
function controller(kind: WritingKind, catalog: readonly SearchEntry[] | undefined, search: boolean, automatic = false, allow?: AllowCorrection) {
  const matches = (node: Field) => (automatic ? defaultWritingKind(node) : node.dataset.writing) === kind;
  const keep = (node: Field) => {
    const previous = undone.get(node);
    if (!previous) return;
    const { prefix } = previous;
    if (previous.kind === kind && node.value.startsWith(prefix) &&
        /^[\s.,;:!?]?$/.test(node.value[prefix.length] ?? "")) return prefix;
    undone.delete(node);
    return;
  };
  const apply = (node: Field, value: string, caret: number, live: boolean, source: WritingSource = "local", confirmed = false, entryId?: number) => {
    if (allow && !allow(node.value, value)) return;
    const change: Correction = { kind, source, entryId, original: node.value, replacement: value, caret: node.selectionStart ?? node.value.length };
    if (!replace(node, value, caret)) return;
    last.get(node)?.dismiss?.();
    last.set(node, change);
    // Avoid a toast for every word or search query. Ctrl+Z works immediately.
    if (search) return;
    session?.track(correctionEvent(kind, change.original, change.replacement, source, confirmed ? "accept" : "apply", entryId));
    if (live) timers.set(node, setTimeout(() => notify(node, kind, change), 400));
    else notify(node, kind, change);
  };

  const schedule = (node: Field) => {
    cancel(node);
    const raw = node.value;
    const caret = node.selectionStart;
    if (!raw || !editable(node) || caret === null || caret !== node.selectionEnd) return;
    // Settle a search before the existing 200 ms request debounce. In notes,
    // check completed words quickly and let unfinished typing settle first.
    const boundary = kind === "text" && /[\s.,!?]/u.test(raw[caret - 1] ?? "");
    timers.set(node, setTimeout(() => {
      timers.delete(node);
      if (!editable(node) || !dirty.has(node) || node.ownerDocument.activeElement !== node ||
          !matches(node) || node.value !== raw || node.selectionStart !== caret ||
          node.selectionEnd !== caret || node.getAttribute("aria-activedescendant")) return;
      if (correcting.has(node)) return;
      const kept = keep(node);
      const rule = !search && !kept ? session?.lookup(kind, raw) : undefined;
      if (rule) {
        // Do not consume a space while the operator continues a longer name.
        if (caret === raw.length && raw === raw.trimEnd() && !rule.suggestions.length && rule.value !== raw) {
          apply(node, rule.value, rule.value.length, true, "learned", false, rule.entryId);
        }
        return;
      }
      const edit = liveCorrection(kind, raw, caret, catalog, kept);
      if (edit) apply(node, edit.value, edit.caret, true);
    }, search ? 140 : boundary ? 35 : 280));
  };

  const finish = (node: Field) => {
    cancel(node);
    if (!editable(node) || !matches(node) || !dirty.delete(node)) return;
    // An operator manually editing a proposed replacement takes precedence.
    if (correcting.delete(node)) return;
    const original = node.value;
    const kept = keep(node);
    const change = last.get(node);
    const exact = search || kept || change ? undefined : session?.lookup(kind, original);
    const { value, suggestions } = exact ?? advise(kind, original, catalog, kept);
    if (value !== original && !suggestions.length) {
      apply(node, value, value.length, false, exact ? "learned" : "local", false, exact?.entryId);
      return;
    }
    if (search || kept || !original.trim()) return;
    if (change && change.replacement === original) {
      notify(node, kind, change);
      return;
    }

    const stamp = edits.get(node);
    const owner = session;
    const revision = owner?.version;
    const fresh = (source?: WritingSource) => edits.get(node) === stamp && node.value === original && !dirty.has(node) && !node.closest("[data-writing-busy]") &&
      editable(node) && matches(node) && session === owner &&
      (owner?.version === revision || (source === "local" && !owner?.lookup(kind, original)));
    const offer = (choices: string[], source: WritingSource) => {
      if (allow) choices = choices.filter(label => allow(original, label));
      if (!choices.length || !fresh(source)) return;
      const choose = (label: string) => {
        if (fresh(source)) apply(node, label, label.length, false, source, true);
      };
      if (fieldOffer(node, { original, source, choices: choices.slice(0, 3), fresh: () => fresh(source), choose })) return;
      const message = toast({
        ...notice,
        title: t("writing.choose"),
        duration: 8000,
        description: <div className="mt-1 flex flex-wrap gap-2">
          {choices.slice(0, 3).map(s => <button key={s} type="button" className="rounded bg-[#edf4ff] px-2 py-1 text-left text-[#1456ac]"
            data-testid="writing-choice" data-source={source}
            onMouseDown={e => e.preventDefault()} onClick={() => {
              choose(s);
              message.dismiss();
            }}>{s}</button>)}
        </div>,
      });
    };
    if (exact) return offer(exact.suggestions, "learned");
    if (suggestions.length) return offer(suggestions, "local");
    if (!owner || settledLabel(kind, original, catalog)) return;
    const learned = owner.lookup(kind, original, true);
    if (learned) return offer(learned.suggestions, "learned");
    // Deferring this work until blur/Enter keeps keystrokes, save, and offline
    // operations independent from the network. External advice is opt-in only.
    void owner.suggest(kind, original)?.then(reply => {
      if (!reply || !fresh()) return;
      // The server can match an exact approved alias added since the last
      // dictionary refresh. An AI ranking alone never approves a new alias.
      const label = reply.source === "learned" && reply.suggestions.length === 1
        ? reply.suggestions[0] : checkedSuggestion(kind, original, reply.suggestions, catalog);
      if (label && node.ownerDocument.activeElement !== node) apply(node, label, label.length, false, reply.source);
      else offer(reply.suggestions, reply.source);
    });
  };
  return {
    acceptLocal(node: Field, original: string, label: string) {
      if (!matches(node) || !editable(node) || node.value !== original || node.closest("[data-writing-busy]") ||
          session?.lookup(kind, original)) return;
      cancel(node);
      dirty.delete(node);
      correcting.delete(node);
      undone.delete(node);
      apply(node, label, label.length, false, "local", true);
    },
    focus(node: Field) {
      // React can reuse a field for the next registration after resetting the
      // form without an input event. A manual override belongs to one edit.
      const change = last.get(node);
      if (change && node.value !== change.replacement) {
        change.dismiss?.();
        last.delete(node);
        correcting.delete(node);
      }
      if (undone.has(node)) keep(node);
    },
    input(node: Field, input: InputEvent) {
      if (replacing.has(node)) return;
      cancel(node);
      if (!automatic && !search) fieldOffer(node, null);
      edits.set(node, (edits.get(node) ?? 0) + 1);
      // Clear an opt-out as soon as the user changes the restored text,
      // even when the next edit arrives before the debounce timer.
      if (undone.has(node)) keep(node);
      const change = last.get(node);
      // Keep the native textarea line break if the preceding correction is undone.
      if (change && input.inputType === "insertLineBreak" && node.value === change.replacement + "\n") {
        change.replacement = node.value;
        change.original += "\n";
        change.caret++;
        return;
      }
      // Select-all and type/paste starts another name. A partial manual
      // adjustment of a correction still belongs to the operator.
      if (wholeReplacement.delete(node) || !node.value) correcting.delete(node);
      else if (change && !search && kind !== "text" && !node.value.startsWith(change.replacement + " ")) {
        correcting.add(node);
      }
      change?.dismiss?.();
      last.delete(node);
      dirty.add(node);
      // A controlled field may capitalize the value in its own onChange.
      // Snapshot the settled value and caret after that handler has run.
      if (!input.isComposing && !/^(delete|history)/.test(input.inputType)) {
        queueMicrotask(() => {
          if (dirty.has(node) && node.ownerDocument.activeElement === node) schedule(node);
        });
      }
    },
    compositionStart(node: Field) { cancel(node); composing.add(node); },
    compositionEnd(node: Field) {
      composing.delete(node);
      if (dirty.has(node)) schedule(node);
    },
    blur(node: Field) {
      if (search && node.getAttribute("aria-activedescendant")) cancel(node);
      else finish(node);
    },
    keydown(node: Field, e: ReactKeyboardEvent<Field> | KeyboardEvent) {
      if (("nativeEvent" in e ? e.nativeEvent : e).isComposing || e.keyCode === 229 || composing.has(node)) {
        if (e.key === "Enter") e.stopPropagation();
        return;
      }
      const change = last.get(node);
      if (change && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && undo(node, change)) {
        e.preventDefault();
        return;
      }
      if (e.key !== "Enter" || e.defaultPrevented) return;
      if (!e.ctrlKey && !e.metaKey && (node.getAttribute("aria-activedescendant") ||
        (node.type === "textarea" && node.selectionStart !== node.value.length))) return;
      finish(node);
    },
  };
}

// Reuse the same local candidates and explicit acceptance path in the open
// combobox. Reading these suggestions never contacts the provider.
export function projectWritingOffer(value: string, catalog: readonly SearchEntry[]) {
  if (value.trim().length < 4 || session?.lookup("project", value)) return;
  const { suggestions } = advise("project", value, catalog);
  if (!suggestions.length) return;
  return {
    items: suggestions,
    pick(node: HTMLInputElement, name: string) {
      if (suggestions.includes(name)) controller("project", catalog, false).acceptLocal(node, value, name);
    },
  };
}

export function writing(kind?: WritingKind, catalog?: readonly SearchEntry[], search = false, allow?: AllowCorrection) {
  // An explicitly unclassified import column, ID or number must not be
  // interpreted by the fallback as an unmarked text input.
  if (!kind) return { "data-writing-off": "" };
  const actions = controller(kind, catalog, search, false, allow);
  return {
    "data-writing": kind,
    autoCorrect: "off",
    spellCheck: kind === "text",
    onFocusCapture: (e: FocusEvent<Field>) => actions.focus(e.currentTarget),
    onInput: (e: FormEvent<Field>) => actions.input(e.currentTarget, e.nativeEvent as InputEvent),
    onCompositionStart: (e: FormEvent<Field>) => actions.compositionStart(e.currentTarget),
    onCompositionEnd: (e: FormEvent<Field>) => actions.compositionEnd(e.currentTarget),
    onBlurCapture: (e: FocusEvent<Field>) => actions.blur(e.currentTarget),
    onKeyDownCapture: (e: ReactKeyboardEvent<Field>) => actions.keydown(e.currentTarget, e),
  };
}

/** Cover unmarked fields, including lazy routes, portal dialogs and new
 * controls. No field scanning, no listeners on login, no text collection.
 * Explicit fields keep their current catalogue and run exactly once. */
export function usePanelWriting(user?: { id: number; role: string }) {
  useWritingPointerGuard();
  useEffect(() => {
    // Public bot links and users outside the pilot retain the local editor.
    if (!user || !["op_excel", "op_1c", "admin", "super_admin"].includes(user.role)) return;
    const current = new WritingSession((path, signal, data) =>
      customFetch(path, { signal, responseType: "json", cache: "no-store", ...(data === undefined ? {} : {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
      }) }), () => navigator.onLine);
    session = current;
    const refresh = () => { if (!document.hidden) void current.refresh(); };
    const visible = () => { if (document.hidden) current.flush(); else refresh(); };
    const initial = window.setTimeout(refresh, 250);
    const interval = window.setInterval(refresh, 120_000);
    window.addEventListener("online", refresh);
    window.addEventListener("sb-writing-refresh", refresh);
    document.addEventListener("visibilitychange", visible);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
      window.removeEventListener("online", refresh);
      window.removeEventListener("sb-writing-refresh", refresh);
      document.removeEventListener("visibilitychange", visible);
      if (session === current) session = undefined;
      current.close();
    };
  }, [user?.id, user?.role]);
  useEffect(() => {
    const handlers = {
      query: controller("query", undefined, true, true),
      text: controller("text", undefined, false, true),
    };
    const handle = (event: Event) => {
      const node = event.target;
      if (!(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)) return;
      if (event.type === "beforeinput") {
        wholeReplacement.delete(node);
        if ((last.has(node) || correcting.has(node)) && (event as InputEvent).inputType.startsWith("insert") &&
            node.selectionStart === 0 && node.selectionEnd === node.value.length) wholeReplacement.add(node);
        return;
      }
      const kind = defaultWritingKind(node);
      if (!kind || node.disabled || node.readOnly) return;
      const actions = handlers[kind];
      switch (event.type) {
        case "focusin": actions.focus(node); break;
        case "input": actions.input(node, event as InputEvent); break;
        case "compositionstart": actions.compositionStart(node); break;
        case "compositionend": actions.compositionEnd(node); break;
        case "keydown": actions.keydown(node, event as KeyboardEvent); break;
        case "focusout": actions.blur(node); break;
      }
    };
    const events = ["focusin", "beforeinput", "input", "compositionstart", "compositionend", "keydown", "focusout"];
    for (const name of events) document.addEventListener(name, handle, true);
    return () => { for (const name of events) document.removeEventListener(name, handle, true); };
  }, []);
}

export function searchWriting(kind?: WritingKind, catalog?: readonly SearchEntry[]) {
  return writing(kind, catalog, true);
}
