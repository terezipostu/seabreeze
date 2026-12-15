import { writing } from "@/components/sb/writing-assist";
import { templateIndex } from "@/lib/registration-template-search";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";
import { ChevronDown } from "lucide-react";
import { getListVehicleMakesQueryKey, useListVehicleMakes } from "@workspace/api-client-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

type Props = {
  /** `form.register("vehicleMake")` — the field stays free text. */
  inputProps: UseFormRegisterReturn;
  /** Writes the chosen make into the field. */
  onPick: (make: string) => void;
  invalid?: boolean;
  testId: string;
};

/**
 * «NV markası»: free text with a short pick list. The arrow at the right edge
 * (or the ↓ key) opens the list under the field; a chosen make is written into
 * the field, where it can still be changed. The list comes from the fleet's
 * own cards — nothing in it is corrected or merged.
 */
export function MakeField({ inputProps, onPick, invalid, testId }: Props) {
  const [open, setOpen] = useState(false);
  const [focusList, setFocusList] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const makes = useListVehicleMakes({ query: { queryKey: getListVehicleMakesQueryKey(), staleTime: 60_000 } });

  const names = useMemo(() => templateIndex(makes.data ?? [], [], "makes"), [makes.data]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);

  useEffect(() => {
    if (open && focusList && makes.data?.length) {
      list.current?.querySelector("button")?.focus();
      setFocusList(false);
    }
  }, [open, focusList, makes.data]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) input.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && open) {
      // The form clears itself on Esc; here Esc only closes the list.
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = Array.from(list.current?.querySelectorAll("button") ?? []);
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.target === input.current) {
      if (e.key !== "ArrowDown") return;
      e.preventDefault();
      if (open) items[0]?.focus();
      else {
        setOpen(true);
        setFocusList(true);
      }
    } else if (at >= 0) {
      e.preventDefault();
      if (e.key === "ArrowUp" && at === 0) input.current?.focus();
      else items[e.key === "ArrowDown" ? Math.min(at + 1, items.length - 1) : at - 1]?.focus();
    }
  };

  return (
    <div
      ref={wrap}
      className="relative"
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        if (!wrap.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <input
        {...inputProps}
        {...writing("make", names)}
        ref={(el) => {
          inputProps.ref(el);
          input.current = el;
        }}
        className={cn("sb-input !pr-8", invalid && "sb-err")}
        placeholder={t("new.makePh")}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="none"
        data-testid={testId}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={t("new.makeList")}
        title={t("new.makeList")}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
        className="absolute bottom-0 right-0 top-0 flex w-8 items-center justify-center rounded-r-[5px] text-[#5a6d83] hover:bg-[#eaf2fc] hover:text-[#1e6fd9]"
        data-testid={`${testId}-toggle`}
      >
        <ChevronDown size={14} className={cn("transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label={t("new.makeList")}
          className="sb-choice-inline absolute left-0 right-0 top-full z-30 mt-1 max-h-[188px] min-w-[150px] overflow-y-auto rounded-md border border-[#cedae7] bg-white py-1 shadow-[0_10px_24px_-12px_rgba(11,31,58,.35)]"
          data-testid={`${testId}-list`}
        >
          {/* A list received earlier is offered even when asking for it again got no answer. */}
          {makes.isLoading ? (
            <p className="px-3 py-1.5 text-[12.5px] text-[#7a8da4]">{t("app.loading")}</p>
          ) : !makes.data ? (
            <p className="px-3 py-1.5 text-[12.5px] text-[#b6463f]">{t("common.errorText")}</p>
          ) : (
            makes.data.map((make) => (
              <button
                key={make}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => {
                  onPick(make);
                  close(true);
                }}
                className="block w-full truncate px-3 py-1.5 text-left text-[13.5px] text-[#0b1f3a] hover:bg-[#eaf2fc] focus:bg-[#eaf2fc] focus:outline-none"
                data-testid={`${testId}-option`}
              >
                {make}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
