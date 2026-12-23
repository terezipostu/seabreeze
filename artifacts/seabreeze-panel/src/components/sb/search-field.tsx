import { useRef, type ComponentPropsWithoutRef, type RefObject } from "react";
import { Search, X } from "lucide-react";
import { t } from "@/i18n";
import { useFilterDraft } from "@/lib/debounced-filter";
import { cn } from "@/lib/utils";

type Props = Omit<ComponentPropsWithoutRef<"input">, "value" | "onChange" | "size" | "type"> & {
  value: string;
  onChange: (text: string) => void;
  /** A paste or Enter finishes the current draft without waiting for typing to stop. */
  onCommit?: (text: string) => void;
  placeholder: string;
  testId: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  compact?: boolean;
};

/** A persistent input. The owner keeps all filtering, validation and debounce logic. */
export function SearchField({
  value, onChange, onCommit, placeholder, testId, inputRef, compact, className, onKeyDown, ...props
}: Props) {
  const local = useRef<HTMLInputElement>(null);
  const input = inputRef ?? local;
  const label = props["aria-label"] ?? placeholder;
  const clear = () => {
    onChange("");
    input.current?.focus({ preventScroll: true });
  };
  return (
    <div className={cn("sb-search-field", compact && "sb-search-compact", className)} data-filled={!!value}>
      <input
        ref={input}
        type="text"
        role="searchbox"
        autoComplete="off"
        enterKeyHint="search"
        aria-label={label}
        {...props}
        className="sb-input sb-search-input"
        placeholder={placeholder}
        data-testid={testId}
        value={value}
        onChange={e => {
          const next = e.target.value;
          onChange(next);
          const event = e.nativeEvent as InputEvent;
          if (!event.isComposing && (event.inputType === "insertFromPaste" ||
            (event.inputType === "insertReplacementText" && e.currentTarget.dataset.writing))) onCommit?.(next);
        }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          onKeyDown?.(e);
          if (e.key === "Enter" && onCommit && !e.defaultPrevented && !e.isPropagationStopped()) {
            e.preventDefault();
            onCommit(e.currentTarget.value);
          }
          if (e.key === "Escape" && value && !e.defaultPrevented && !e.isPropagationStopped()) {
            e.preventDefault();
            e.stopPropagation();
            clear();
          }
        }}
      />
      <Search size={15} className="sb-search-lens" aria-hidden="true" />
      {value && !props.disabled && !props.readOnly && (
        <button
          type="button"
          aria-label={t("common.clear") + " · " + label}
          className="sb-search-clear"
          data-testid={testId + "-clear"}
          onMouseDown={e => e.preventDefault()}
          onClick={clear}
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

// Keep keystrokes inside the field, away from large directory tables. The
// owner only receives an applied value and can remount the field to reset it.
export function DirectorySearch({ onApply, initialSearch = "", ...props }: Omit<Props, "value" | "onChange" | "onCommit"> & {
  onApply: (text: string) => void;
  initialSearch?: string;
}) {
  const { draft, change, flush } = useFilterDraft({ search: initialSearch }, next => onApply(next.search));
  return <SearchField {...props} value={draft.search} onChange={search => change({ search })} onCommit={flush} />;
}
