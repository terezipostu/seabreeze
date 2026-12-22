import { writing, isWritingChange, projectWritingOffer } from "@/components/sb/writing-assist";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import type { UseFormRegisterReturn } from "react-hook-form";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { matchTemplates, scaleProjectMatches, type SearchEntry, type TemplateKind } from "@/lib/registration-template-search";

type Props = Omit<ComponentProps<"input">, "value" | "onChange" | "onBlur" | "name" | "ref"> & {
  inputProps: UseFormRegisterReturn;
  value: string;
  index: readonly SearchEntry[];
  kind: TemplateKind;
  templatesOnly?: boolean;
  onPick: (value: string) => void;
};

/** Free text is always permitted; the suggestion list never writes anything
 * until the operator selects it. Mouse, keyboard and touch all work. */
export function RegistrationTemplateField({ inputProps, value, index, kind, templatesOnly = false, onPick, className, ...props }: Props) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const listId = useId();
  // A delayed dictionary/AI reply must still belong to this field's current
  // list. Never rewrite an exact imported label to a reporting alias.
  const labels = useMemo(() => templatesOnly ? new Set(index.map(row => row.value)) : undefined, [templatesOnly, index]);
  const currentLabels = useRef(labels);
  useLayoutEffect(() => { currentLabels.current = labels; }, [labels]);
  const allowCorrection = labels ? (raw: string, target: string) =>
    !!currentLabels.current?.has(target) && !currentLabels.current.has(raw.trim()) : undefined;
  const templates = useMemo(() => {
    if (!open) return [];
    return !templatesOnly && kind === "projects" ? scaleProjectMatches(index, value) : matchTemplates(index, value, kind);
  }, [open, index, value, kind, templatesOnly]);
  const offer = useMemo(() => !templatesOnly && open && kind === "projects" && !templates.length
    ? projectWritingOffer(value, index) : undefined, [open, kind, templates, value, index, templatesOnly]);
  const items = offer?.items ?? templates;
  useEffect(() => { setActive(-1); }, [value, open, labels]);
  useEffect(() => {
    if (open && active >= 0) document.getElementById(listId + "-" + active)?.scrollIntoView({ block: "nearest" });
  }, [active, open, listId]);
  const pick = (name: string) => {
    if (offer && input.current) offer.pick(input.current, name);
    else onPick(name);
    setOpen(false);
    setActive(-1);
    input.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); return; }
    if (e.key === "Tab") { setOpen(false); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault(); e.stopPropagation();
      if (!open) { setOpen(true); return; }
      if (items.length) setActive(i => i < 0 ? (e.key === "ArrowDown" ? 0 : items.length - 1) : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
      return;
    }
    // Only arrow keys select a project for Enter. A list opening under a
    // stationary mouse must not silently change the project being typed.
    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && open && active >= 0 && items[active]) {
      e.preventDefault(); e.stopPropagation(); pick(items[active]!);
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div ref={anchor} className="relative min-w-0">
          <input {...props} {...inputProps}
            {...writing(kind === "plates" ? undefined : kind === "projects" ? "project" :
              kind === "products" ? "material" : kind === "makes" ? "make" : "company", index, false, allowCorrection)}
            autoCapitalize={templatesOnly ? "off" : undefined}
            ref={el => { inputProps.ref(el); input.current = el; }}
            value={value}
            className={cn(className, "!pr-8")}
            autoComplete="off" role="combobox" aria-autocomplete="list" aria-haspopup="listbox"
            aria-expanded={open} aria-controls={open ? listId : undefined}
            aria-activedescendant={open && active >= 0 ? listId + "-" + active : undefined}
            onChange={e => { void inputProps.onChange(e); setOpen(!isWritingChange(e.currentTarget)); }}
            onBlur={e => { void inputProps.onBlur(e); setOpen(false); }}
            onKeyDown={onKeyDown}
          />
          <button type="button" tabIndex={-1} aria-label={t("regTemplates.choose")} title={t("regTemplates.choose")}
            className="absolute inset-y-0 right-0 flex w-8 items-center justify-center rounded-r text-[#526982] hover:bg-[#eaf2fc]"
            onMouseDown={e => e.preventDefault()} onClick={() => { input.current?.focus(); setOpen(o => !o); }}>
            <ChevronDown size={14} />
          </button>
        </div>
      </PopoverAnchor>
      <PopoverContent align="start" sideOffset={3} collisionPadding={8}
        onOpenAutoFocus={e => e.preventDefault()} onCloseAutoFocus={e => e.preventDefault()}
        onInteractOutside={e => { if (anchor.current?.contains(e.target as Node)) e.preventDefault(); }}
        className="sb-choice-panel max-w-[calc(100vw-24px)] rounded-md border-[#d7e1ed] bg-[#fcfdff] p-1 text-[#0b1f3a] shadow-md"
        style={{ width: "max(var(--radix-popover-trigger-width), 220px)", maxHeight: "min(300px, var(--radix-popover-content-available-height))", overflowY: "auto" }}>
        {offer && <p className="px-2 py-1 text-xs font-medium text-[#1456ac]">{t("writing.choose")}</p>}
        <div id={listId} role="listbox" aria-label={offer ? t("writing.choose") : undefined}>
          {items.length ? items.map((item, i) => (
            <div key={item} id={listId + "-" + i} role="option" aria-selected={i === active}
              className={cn("cursor-pointer rounded px-2 py-1.5 text-[13px] break-words", i === active ? "bg-[#eaf2fc] text-[#1763c5]" : "hover:bg-[#f0f5fb]")}
              onMouseDown={e => e.preventDefault()} onMouseEnter={kind === "projects" ? undefined : () => setActive(i)} onClick={() => pick(item)}>
              {item}
            </div>
          )) : <p className="px-2 py-1.5 text-[12px] text-[#73849a]">{t("regTemplates.none")}</p>}
        </div>
        {items.length === 30 && <p className="px-2 py-1 text-[11px] text-[#73849a]">{t("pick.more")}</p>}
      </PopoverContent>
    </Popover>
  );
}
