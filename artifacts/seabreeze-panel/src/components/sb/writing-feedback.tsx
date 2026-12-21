import { useEffect, useRef, useState, type ReactNode } from "react";
import { getLang, t } from "@/i18n";
import type { WritingSource } from "@/lib/writing/hybrid";

type Offer = {
  original: string;
  source: WritingSource;
  choices: string[];
  fresh: () => boolean;
  choose: (label: string) => void;
};

// Keep each set of choices with its own field. The next correction or an
// unrelated page notification cannot displace an operator's pending choice.
const fields = new WeakMap<Element, (offer: Offer | null) => void>();

// A mouse-down on Save blurs the field before the browser delivers the
// click. Expanding the form in between can move the button out from under
// the pointer. Defer only the hint, never the correction or the save.
let pending: Set<() => void> | undefined;
export function useWritingPointerGuard() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const down = () => {
      clearTimeout(timer);
      pending ??= new Set();
    };
    const flush = () => {
      const work = pending;
      pending = undefined;
      work?.forEach(show => show());
    };
    const up = (e: PointerEvent) => {
      clearTimeout(timer);
      timer = setTimeout(flush, e.pointerType === "touch" ? 350 : 0);
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", flush, true);
    window.addEventListener("blur", flush);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", flush, true);
      window.removeEventListener("blur", flush);
      clearTimeout(timer);
      pending = undefined;
    };
  }, []);
}

export function fieldOffer(node: Element, offer: Offer | null) {
  const wrapper = node.closest("[data-writing-field]");
  const update = wrapper && fields.get(wrapper);
  if (!update) return false;
  if (pending && offer) {
    pending.add(() => {
      if (node.isConnected && fields.get(wrapper) === update && offer.fresh()) update(offer);
    });
  } else update(offer);
  return true;
}

export function WritingField({ value, children }: { value: string; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  useEffect(() => {
    const el = root.current!;
    fields.set(el, setOffer);
    return () => { fields.delete(el); };
  }, []);
  // Includes a template pick, opening a new record, and programmatic reset.
  useEffect(() => {
    if (offer && offer.original !== value) setOffer(null);
  }, [value, offer]);
  const ru = getLang() === "ru";
  return (
    <div ref={root} data-writing-field="" className="min-w-0">
      {children}
      {offer && offer.original === value && (
        <div role="group" aria-label={t("writing.choose")} data-writing-skip=""
          className="mt-1.5 rounded-md border border-[#cbdff7] bg-[#f2f7ff] px-2.5 py-2 text-xs text-[#234567]"
          onKeyDown={e => {
            if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); setOffer(null); }
          }}>
          <div role="status" className="mb-1.5 flex flex-wrap items-center gap-1.5 font-medium">
            {t("writing.choose")}
            {offer.source === "external" && <span className="text-[#1456ac]">· Gemma</span>}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {offer.choices.map(label => (
              <button type="button" key={label} data-testid="writing-choice" data-source={offer.source}
                className="max-w-full break-words rounded border border-[#b5cff1] bg-white px-2 py-1 text-left font-medium text-[#1256aa] hover:border-[#2070d7] hover:bg-[#e4effe] focus-visible:outline-blue-600"
                onMouseDown={e => e.preventDefault()}
                onClick={() => { offer.choose(label); setOffer(null); }}>
                {label}
              </button>
            ))}
            <button type="button" className="px-1.5 py-1 text-[#435d75] hover:underline"
              onMouseDown={e => e.preventDefault()} onClick={() => setOffer(null)}>
              {ru ? "Оставить как есть" : "Dəyişmə"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
