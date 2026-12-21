import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, Check } from "lucide-react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { filterOptions, type FilterOption } from "@/lib/filter-options";
import { cn } from "@/lib/utils";

type Props<T extends string> = {
  value: T[];
  multiple?: boolean;
  onChange: (value: T[]) => void;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  testId?: string;
  ariaLabel?: string;
};

/** Empty selection means all. Keep the list open when toggling a row,
 * and retain selections while the server refreshes the available names. */
export function FilterSelect<T extends string>({ value, onChange, children, className, style, testId, ariaLabel, multiple = true }: Props<T>) {
  const { options, checked, selected, current, summary, longest } =
    useMemo(() => filterOptions(children, value), [children, value]);
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const close = useCallback(() => { setOpen(false); setActive(-1); }, []);
  const show = () => {
    if (options.length === 0) return;
    setActive(selected >= 0 && !options[selected]?.disabled ? selected : options.findIndex(o => !o.disabled));
    setOpen(true);
  };
  const pick = useCallback((index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    setActive(index);
    trigger.current?.focus({ preventScroll: true });
    const next = option.value as T;
    if (!multiple) {
      close();
      onChange(next ? [next] : []);
      return;
    }
    // Canonical order lets different click sequences reuse the same query.
    if (!next) onChange([]);
    else if (checked.has(next)) onChange(value.filter(v => v !== next));
    else onChange([...value, next].sort());
  }, [options, checked, multiple, value, onChange, close]);
  const move = (step: number, index: number) => {
    for (let n = 0; n < options.length; n++) {
      index = (index + step + options.length) % options.length;
      if (!options[index]?.disabled) { setActive(index); return; }
    }
  };
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Escape") { if (open) { event.preventDefault(); close(); } return; }
    if (event.key === "Tab") { if (open) close(); return; }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) pick(active);
      else show();
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (!open) { show(); return; }
      if (event.key === "Home") move(1, -1);
      else if (event.key === "End") move(-1, 0);
      else move(event.key === "ArrowDown" ? 1 : -1, active);
      return;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const prefix = event.key.toLocaleLowerCase("az-AZ");
      const found = options.findIndex(o => !o.disabled && o.text.toLocaleLowerCase("az-AZ").startsWith(prefix));
      if (found >= 0) {
        event.preventDefault();
        if (!open) show();
        setActive(found);
      }
    }
  };
  useEffect(() => {
    if (open && active >= 0) {
      document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
    }
  }, [open, active, listId]);

  return (
    <Popover open={open} onOpenChange={next => { if (!next) close(); }}>
      <PopoverAnchor asChild>
        <button ref={trigger} type="button" role="combobox" aria-label={ariaLabel ?? options[0]?.text} aria-description={summary} title={summary}
          aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          className={cn("sb-input sb-choice-trigger inline-flex min-w-0 max-w-full items-center gap-1 text-left", className)}
          style={style} data-testid={testId}
          onClick={open ? close : show}
          onKeyDown={keyDown}>
          <span className="grid min-w-0 flex-1 items-center">
            <span className="invisible col-start-1 row-start-1 truncate" aria-hidden="true">{longest}</span>
            <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-1">
              <span className="flex-1 truncate">{current?.label}</span>
              {value.length > 1 && <span className="shrink-0 rounded bg-[#eaf2fc] px-1 text-[12px] font-semibold text-[#1763c5]">+{value.length - 1}</span>}
            </span>
          </span>
          <ChevronDown size={13} className="shrink-0 text-[#526982]" aria-hidden="true" />
        </button>
      </PopoverAnchor>
      <PopoverContent id={listId} role="listbox" aria-multiselectable={multiple || undefined} aria-label={ariaLabel ?? options[0]?.text} align="start" side="bottom" sideOffset={4} collisionPadding={8}
        className="sb-choice-panel z-50 w-auto overflow-y-auto rounded-md border-[#cedae7] bg-[#fcfdff] p-1 text-[#0b1f3a] shadow-md"
        style={{ minWidth: "var(--radix-popover-trigger-width)", maxWidth: "min(420px, calc(100vw - 16px))", maxHeight: "min(320px, var(--radix-popover-content-available-height))" }}
        data-testid={testId ? `${testId}-options` : undefined}
        onOpenAutoFocus={event => event.preventDefault()}
        onCloseAutoFocus={event => event.preventDefault()}
        onInteractOutside={event => { if (trigger.current?.contains(event.target as Node)) event.preventDefault(); }}
        onEscapeKeyDown={close}>
        <OptionList multiple={multiple} options={options} listId={listId} checked={checked} pick={pick}
          active={active} />
      </PopoverContent>
    </Popover>
  );
}

// PopoverContent mounts this subtree only while the list is visible, including its exit animation.
function OptionList({ multiple, options, listId, checked, active, pick }: {
  multiple: boolean;
  options: FilterOption[];
  listId: string;
  checked: ReadonlySet<string>;
  active: number;
  pick: (index: number) => void;
}) {
  return options.map((option, index) => (
    <OptionRow key={`${option.value}-${index}`} option={option} index={index} listId={listId}
      checked={checked.has(option.value)} active={index === active} multiple={multiple} pick={pick} />
  ));
}

// Arrow navigation changes just the previous and next highlights.
const OptionRow = memo(function OptionRow({ option, index, listId, checked, active, multiple, pick }: {
  option: FilterOption; index: number; listId: string; checked: boolean;
  active: boolean; multiple: boolean; pick: (index: number) => void;
}) {
  return (
    <div id={`${listId}-${index}`} role="option" aria-selected={checked} aria-disabled={option.disabled || undefined}
      className={cn(multiple ? "min-h-8" : "min-h-7", "flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[13px] leading-4 hover:bg-[#eaf2fc]", checked && "font-semibold text-[#1763c5]", active && "bg-[#eaf2fc]", option.disabled && "pointer-events-none opacity-50")}
      onPointerDown={event => { if (event.pointerType === "mouse") event.preventDefault(); }}
      onClick={() => pick(index)}>
      {multiple && <span aria-hidden="true" className={cn("grid size-4 shrink-0 place-items-center rounded border", checked ? "border-[#1763c5] bg-[#1763c5] text-white" : "border-[#9eb2c9] bg-white")}>
        {checked && <Check size={12} strokeWidth={3} />}
      </span>}
      <span className="min-w-0 flex-1 break-words">{option.label}</span>
      {!multiple && checked && <Check size={13} className="shrink-0" aria-hidden="true" />}
    </div>
  );
});
