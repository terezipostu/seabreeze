import { useEffect, type FormEvent, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { defaultWritingKind } from "@/lib/writing/fields";
import { ToastAction } from "@/components/ui/toast";
import { toast } from "@/hooks/use-toast";
import { t } from "@/i18n";
import type { SearchEntry } from "@/lib/registration-template-search";
import { advise, liveCorrection, type WritingKind } from "@/lib/writing";

type Field = HTMLInputElement | HTMLTextAreaElement;
type Correction = { kind: WritingKind; original: string; replacement: string; caret: number; dismiss?: () => void };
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
  return node.isConnected && !node.disabled && !node.readOnly && !composing.has(node) &&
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
function controller(kind: WritingKind, catalog: readonly SearchEntry[] | undefined, search: boolean, automatic = false) {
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
  const apply = (node: Field, value: string, caret: number, live: boolean) => {
    const change: Correction = { kind, original: node.value, replacement: value, caret: node.selectionStart ?? node.value.length };
    if (!replace(node, value, caret)) return;
    last.set(node, change);
    // Avoid a toast for every word or search query. Ctrl+Z works immediately.
    if (search) return;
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
      const edit = liveCorrection(kind, raw, caret, catalog, keep(node));
      if (edit) apply(node, edit.value, edit.caret, true);
    }, search ? 140 : boundary ? 35 : 280));
  };

  const finish = (node: Field) => {
    cancel(node);
    if (!editable(node) || !matches(node) || !dirty.delete(node)) return;
    const original = node.value;
    const { value, suggestions } = advise(kind, original, catalog, keep(node));
    if (suggestions.length && !search) {
      const message = toast({
        ...notice,
        title: t("writing.choose"),
        description: <div className="mt-1 flex flex-wrap gap-2">
          {suggestions.map(s => <button key={s} type="button" className="rounded bg-[#edf4ff] px-2 py-1 text-left text-[#1456ac]"
            onMouseDown={e => e.preventDefault()} onClick={() => {
              if (node.value === original && !dirty.has(node) && matches(node)) replace(node, s);
              message.dismiss();
            }}>{s}</button>)}
        </div>,
      });
    } else if (original !== value) {
      apply(node, value, value.length, false);
    } else {
      const change = last.get(node);
      if (!search && change) notify(node, kind, change);
    }
  };
  return {
    input(node: Field, input: InputEvent) {
      if (replacing.has(node)) return;
      cancel(node);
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

export function writing(kind?: WritingKind, catalog?: readonly SearchEntry[], search = false) {
  // An explicitly unclassified import column, ID or number must not be
  // interpreted by the fallback as an unmarked text input.
  if (!kind) return { "data-writing-off": "" };
  const actions = controller(kind, catalog, search);
  return {
    "data-writing": kind,
    autoCorrect: "off",
    spellCheck: kind === "text",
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
export function usePanelWriting() {
  useEffect(() => {
    const handlers = {
      query: controller("query", undefined, true, true),
      text: controller("text", undefined, false, true),
    };
    const handle = (event: Event) => {
      const node = event.target;
      if (!(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)) return;
      const kind = defaultWritingKind(node);
      if (!kind || node.disabled || node.readOnly) return;
      const actions = handlers[kind];
      switch (event.type) {
        case "input": actions.input(node, event as InputEvent); break;
        case "compositionstart": actions.compositionStart(node); break;
        case "compositionend": actions.compositionEnd(node); break;
        case "keydown": actions.keydown(node, event as KeyboardEvent); break;
        case "focusout": actions.blur(node); break;
      }
    };
    const events = ["input", "compositionstart", "compositionend", "keydown", "focusout"];
    for (const name of events) document.addEventListener(name, handle, true);
    return () => { for (const name of events) document.removeEventListener(name, handle, true); };
  }, []);
}

export function searchWriting(kind?: WritingKind, catalog?: readonly SearchEntry[]) {
  return writing(kind, catalog, true);
}
