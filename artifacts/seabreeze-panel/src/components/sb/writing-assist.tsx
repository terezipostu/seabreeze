import type { FormEvent, FocusEvent, KeyboardEvent } from "react";
import { ToastAction } from "@/components/ui/toast";
import { toast } from "@/hooks/use-toast";
import { t } from "@/i18n";
import type { SearchEntry } from "@/lib/registration-template-search";
import { advise, type WritingKind } from "@/lib/writing";

type Field = HTMLInputElement | HTMLTextAreaElement;
type Correction = { original: string; replacement: string };
const dirty = new WeakSet<Field>();
const composing = new WeakSet<Field>();
const last = new WeakMap<Field, Correction>();
const replacing = new WeakSet<Field>();
export const isWritingChange = (node: Field) => replacing.has(node);

function editable(node: Field) {
  return !node.disabled && !node.readOnly && !composing.has(node) &&
    (node.type === "text" || node.type === "textarea") && !["decimal", "numeric", "tel"].includes(node.inputMode);
}

// setRangeText and a normal input event keep native forms, controlled React
// fields and react-hook-form in sync, including when Enter moves focus.
function replace(node: Field, value: string) {
  if (!node.isConnected || !editable(node) || (node.maxLength >= 0 && value.length > node.maxLength)) return false;
  replacing.add(node);
  try {
    node.setRangeText(value, 0, node.value.length, "end");
    node.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText" }));
  } finally {
    replacing.delete(node);
  }
  return true;
}

function undo(node: Field, change: Correction) {
  if (last.get(node) !== change || node.value !== change.replacement || !replace(node, change.original)) return false;
  last.delete(node);
  dirty.delete(node);
  return true;
}

/** Opt-in on human writing fields only. No document-wide listener, storage
 * or network call. Merely visiting a prefilled field never changes it. */
export function writing(kind?: WritingKind, catalog?: readonly SearchEntry[], enterOnly = false) {
  if (!kind) return {};
  function finish(node: Field) {
    if (!kind || !editable(node) || !dirty.delete(node)) return;
    const original = node.value;
    const { value, suggestions } = advise(kind, original, catalog);
    if (suggestions.length) {
      const message = toast({
        placement: "top-start",
        className: "py-2 pl-3 pr-7 shadow-md border-[#cbdced] bg-white text-[#173552]",
        title: t("writing.choose"),
        description: <div className="mt-1 flex flex-wrap gap-2">
          {suggestions.map(s => <button key={s} type="button" className="rounded bg-[#edf4ff] px-2 py-1 text-left text-[#1456ac]"
            onMouseDown={e => e.preventDefault()} onClick={() => {
              if (node.value === original && !dirty.has(node)) replace(node, s);
              message.dismiss();
            }}>{s}</button>)}
        </div>,
      });
    } else if (original !== value && replace(node, value)) {
      const change = { original, replacement: value };
      last.set(node, change);
      toast({
        placement: "top-start",
        className: "py-2 pl-3 pr-7 shadow-md border-[#cbdced] bg-white text-[#173552]",
        title: t("writing.fixed"),
        description: kind !== "person" && kind !== "text" ? <span className="break-words">{value}</span> : undefined,
        duration: 5000,
        action: <ToastAction altText={t("writing.undo")} data-testid="writing-undo"
          onMouseDown={e => e.preventDefault()} onClick={() => undo(node, change)}>{t("writing.undo")}</ToastAction>,
      });
    }
  }
  return {
    "data-writing": kind,
    autoCorrect: "off",
    spellCheck: kind === "text",
    onInput: (e: FormEvent<Field>) => {
      const node = e.currentTarget;
      if (replacing.has(node)) return;
      // A textarea adds the newline after keydown. Undo the corrected
      // wording while preserving the line break the operator requested.
      const change = last.get(node);
      if (change && (e.nativeEvent as InputEvent).inputType === "insertLineBreak"
          && node.value === change.replacement + "\n") {
        change.replacement = node.value;
        change.original += "\n";
        return;
      }
      last.delete(node);
      dirty.add(node);
    },
    onCompositionStart: (e: FormEvent<Field>) => { composing.add(e.currentTarget); },
    onCompositionEnd: (e: FormEvent<Field>) => { composing.delete(e.currentTarget); },
    onBlurCapture: (e: FocusEvent<Field>) => {
      // Partial filter text is intentional until Enter.
      if (enterOnly) return;
      finish(e.currentTarget);
    },
    onKeyDownCapture: (e: KeyboardEvent<Field>) => {
      const node = e.currentTarget;
      if (e.nativeEvent.isComposing || e.keyCode === 229 || composing.has(node)) {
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

// Leave partial queries untouched when the user clicks a result.
export function searchWriting(kind?: WritingKind) {
  return writing(kind, undefined, true);
}
