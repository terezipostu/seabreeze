import { useBreakpoint } from "@/hooks/use-breakpoint";
import { useEffect, useId, useImperativeHandle, useRef, useState, type ComponentPropsWithRef } from "react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { t } from "@/i18n";
import { routeResource } from "@/lib/route-resource";

const picker = routeResource(() => import("./date-time-panel"));
const warm = () => { void picker.load().catch(() => undefined); };

type Props = ComponentPropsWithRef<"input"> & { clearable?: boolean; type: "date" | "time" | "datetime-local" };

/** Keep the real input, its form registration, native validation and keyboard editing.
 * Only a deliberate click (or the picker shortcut) opens the floating panel. */
export function DateTimeField({ ref, clearable = true, ...props }: Props) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current!, []);
  const id = useId();
  const [panel, setPanel] = useState(picker.current);
  const [initial, setInitial] = useState<string | null>(null);
  const [native, setNative] = useState(false);
  // Phone date controls invoke the OS calendar and clock on touch.
  const wide = useBreakpoint("md");
  const enabled = wide && !props.disabled && !props.readOnly && !native;
  const open = enabled && initial !== null;
  const keyboard = useRef(false);
  const close = () => setInitial(null);

  useEffect(() => {
    if (!open || panel) return;
    let live = true;
    picker.load().then(
      module => { if (live) setPanel(module); },
      () => { if (live) { close(); setNative(true); } },
    );
    return () => { live = false; };
  }, [open, panel]);

  function toggle(fromKeyboard: boolean) {
    if (!enabled || !input.current) return;
    keyboard.current = fromKeyboard;
    setPanel(picker.current());
    setInitial(open ? null : input.current.value);
  }

  function choose(value: string) {
    const el = input.current;
    if (!el || !enabled) return;
    if (value !== el.value) {
      // Use the native setter so React and react-hook-form receive one real
      // input event with the original target, name, value and validity.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    close();
    el.focus({ preventScroll: true });
  }

  const label = props["aria-label"] || props.title || t(props.type === "time" ? "picker.time" : "picker.calendar");
  return (
    <Popover open={open} onOpenChange={visible => { if (!visible) close(); }}>
      <PopoverAnchor asChild>
        <input {...props} ref={input} data-sb-picker={enabled ? props.type : undefined}
          aria-haspopup={enabled ? "dialog" : undefined} aria-expanded={enabled ? open : undefined}
          aria-controls={open ? id : undefined}
          onPointerEnter={e => { props.onPointerEnter?.(e); if (enabled) warm(); }}
          onFocus={e => { props.onFocus?.(e); if (enabled) warm(); }}
          onClick={e => {
            props.onClick?.(e);
            if (e.defaultPrevented || !enabled) return;
            e.preventDefault();
            toggle(false);
          }}
          onInput={e => { props.onInput?.(e); if (open) close(); }}
          onKeyDown={e => {
            props.onKeyDown?.(e);
            if (e.defaultPrevented || !enabled) return;
            if ((e.altKey && e.key === "ArrowDown") || e.key === " " || e.key === "F4") {
              e.preventDefault();
              toggle(true);
            }
          }}
        />
      </PopoverAnchor>
      <PopoverContent id={id} align="start" sideOffset={5} collisionPadding={8}
        aria-label={label} data-sb-kind={props.type} className="sb-choice-panel sb-date-panel"
        onOpenAutoFocus={e => e.preventDefault()}
        onCloseAutoFocus={e => e.preventDefault()}
        onInteractOutside={e => { if (e.target === input.current) e.preventDefault(); }}
        onEscapeKeyDown={() => input.current?.focus({ preventScroll: true })}
        onKeyDown={e => { if (e.key === "Enter") e.stopPropagation(); }}>
        {panel ? <panel.DateTimePanel type={props.type} initial={initial ?? ""}
          min={String(props.min ?? "")} max={String(props.max ?? "")} autoFocus={keyboard.current} clearable={clearable}
          onChoose={choose} /> : <div className="sb-picker-loading" role="status">{t("app.loading")}</div>}
      </PopoverContent>
    </Popover>
  );
}
