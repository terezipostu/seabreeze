import { Children, isValidElement, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { ChevronDown, Check } from "lucide-react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

type Props = {
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  testId?: string;
  ariaLabel?: string;
};
type Option = { value: string; label: ReactNode; text: string; disabled: boolean };
type OptionProps = { value?: string | number; children?: ReactNode; disabled?: boolean };

function readOptions(children: ReactNode): Option[] {
  return Children.toArray(children).flatMap(child => {
    if (!isValidElement<OptionProps>(child) || child.type !== "option") return [];
    const text = Children.toArray(child.props.children).map(String).join("");
    return [{ value: String(child.props.value ?? text), label: child.props.children, text, disabled: !!child.props.disabled }];
  });
}

/** Non-modal, portal-based select for the designated leadership filters.
 * Native select.showPicker requires user activation, so a real hover list
 * is used instead. Mouse hover does not steal focus; the short close delay
 * bridges the gap between the trigger and the portaled list. Keyboard and
 * touch keep their normal click-to-open interaction. */
export function HoverFilterSelect({ value, onChange, children, className, style, testId, ariaLabel }: Props) {
  const options = useMemo(() => readOptions(children), [children]);
  const selected = options.findIndex(option => option.value === value);
  const current = options[selected];
  const longest = options.reduce((best, option) => option.text.length > best.length ? option.text : best, current?.text ?? "");
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mode = useRef<"hover" | "manual">("hover");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const cancelClose = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); }, []);
  const close = () => { cancelClose(); setOpen(false); setActive(-1); };
  const show = (nextMode: "hover" | "manual") => {
    cancelClose();
    if (options.length === 0) return;
    mode.current = nextMode;
    setActive(selected >= 0 && !options[selected]?.disabled ? selected : options.findIndex(o => !o.disabled));
    setOpen(true);
  };
  const enter = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== "mouse") return;
    cancelClose();
    if (!open) show("hover");
  };
  const leave = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== "mouse" || mode.current !== "hover") return;
    cancelClose();
    timer.current = setTimeout(close, 280);
  };
  const pick = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    close();
    onChange(option.value);
  };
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
      else show("manual");
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (!open) { show("manual"); return; }
      mode.current = "manual";
      cancelClose();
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
        if (!open) show("manual");
        mode.current = "manual";
        cancelClose();
        setActive(found);
      }
    }
  };
  useEffect(() => {
    if (open && active >= 0 && mode.current === "manual") {
      document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
    }
  }, [open, active, listId]);

  return (
    <Popover open={open} onOpenChange={next => { if (!next) close(); }}>
      <PopoverAnchor asChild>
        <button ref={trigger} type="button" role="combobox" aria-label={ariaLabel ?? current?.text}
          aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          className={cn("sb-input sb-choice-trigger inline-flex min-w-0 max-w-full items-center gap-1 text-left", className)}
          style={style} data-testid={testId}
          onPointerEnter={enter} onPointerLeave={leave}
          onClick={() => { if (!open) show("manual"); else if (mode.current === "manual") close(); }}
          onKeyDown={keyDown}>
          <span className="grid min-w-0 flex-1 items-center">
            <span className="invisible col-start-1 row-start-1 truncate" aria-hidden="true">{longest}</span>
            <span className="col-start-1 row-start-1 truncate">{current?.label ?? value}</span>
          </span>
          <ChevronDown size={13} className="shrink-0 text-[#526982]" aria-hidden="true" />
        </button>
      </PopoverAnchor>
      <PopoverContent id={listId} role="listbox" aria-label={ariaLabel} align="start" side="bottom" sideOffset={4} collisionPadding={8}
        className="sb-choice-panel sb-hover-filter-list z-50 w-auto overflow-y-auto rounded-md border-[#cedae7] bg-[#fcfdff] p-1 text-[#0b1f3a] shadow-md"
        style={{ minWidth: "var(--radix-popover-trigger-width)", maxWidth: "min(420px, calc(100vw - 16px))", maxHeight: "min(320px, var(--radix-popover-content-available-height))" }}
        data-testid={testId ? `${testId}-options` : undefined}
        onPointerEnter={enter} onPointerLeave={leave}
        onOpenAutoFocus={event => event.preventDefault()}
        onCloseAutoFocus={event => event.preventDefault()}
        onInteractOutside={event => { if (trigger.current?.contains(event.target as Node)) event.preventDefault(); }}
        onEscapeKeyDown={close}>
        <OptionList options={options} listId={listId} value={value} pick={pick}
          active={mode.current === "manual" ? active : -1} />
      </PopoverContent>
    </Popover>
  );
}

// PopoverContent mounts this subtree only while the list is visible, including its exit animation.
function OptionList({ options, listId, value, active, pick }: {
  options: Option[];
  listId: string;
  value: string;
  active: number;
  pick: (index: number) => void;
}) {
  return options.map((option, index) => (
    <div key={`${option.value}-${index}`} id={`${listId}-${index}`} role="option" aria-selected={option.value === value} aria-disabled={option.disabled || undefined}
      className={cn("flex min-h-7 cursor-pointer items-center gap-2 rounded px-2 py-1 text-[13px] leading-4 hover:bg-[#eaf2fc]", option.value === value && "font-semibold text-[#1763c5]", index === active && "bg-[#eaf2fc]", option.disabled && "pointer-events-none opacity-50")}
      onPointerDown={event => { if (event.pointerType === "mouse") event.preventDefault(); }}
      onClick={() => pick(index)}>
      <span className="min-w-0 flex-1 break-words">{option.label}</span>
      {option.value === value && <Check size={13} className="shrink-0 text-[#1763c5]" aria-hidden="true" />}
    </div>
  ));
}
