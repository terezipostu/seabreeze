import { templateIndex } from "@/lib/registration-template-search";
import { searchWriting } from "@/components/sb/writing-assist";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { SearchField } from "@/components/sb/search-field";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import {
  getListCompaniesQueryKey, getListProductsQueryKey, getListProjectsQueryKey, listCompanies, listProducts, listProjects,
} from "@workspace/api-client-react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

export type CatalogKind = "company" | "project" | "product";
/** A chosen catalog row: the id goes to the server, the name is only what the screen shows. */
export type Picked = { id: number; label: string };

type Source = {
  key: (params: { q: string }) => readonly unknown[];
  load: (params: { q: string }, options?: { signal?: AbortSignal }) => Promise<{ id: number; name: string }[]>;
};

const SOURCES: Record<CatalogKind, Source> = {
  company: { key: getListCompaniesQueryKey, load: listCompanies },
  project: { key: getListProjectsQueryKey, load: listProjects },
  product: { key: getListProductsQueryKey, load: listProducts },
};

/** Shorter than this a search would match half of a catalog. */
const MIN_CHARS = 2;
/** Names offered at once; the rest is reached by typing more. */
const SHOWN = 30;

function useSettled(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}

/**
 * Choosing one company, project or material out of a catalog of thousands of
 * names: nothing is loaded up front, the names that contain the typed letters
 * are asked from the server.
 *
 * The catalogs are far larger than a pick-list can carry (a plain list shows
 * the first thousand names and silently misses the rest), so a filter by a
 * catalog row is always chosen by search.
 */
export function CatalogPicker({
  kind, value, onChange, placeholder, testId, className,
}: {
  kind: CatalogKind;
  value: Picked | null;
  onChange: (value: Picked | null) => void;
  placeholder: string;
  testId: string;
  className?: string;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const anchor = useRef<HTMLDivElement>(null);
  const listId = useId();

  const typed = text.trim();
  const term = useSettled(typed, 250);
  const ready = term.length >= MIN_CHARS && term === typed;
  const source = SOURCES[kind];
  const found = useQuery({
    queryKey: source.key({ q: term }),
    queryFn: ({ signal }) => source.load({ q: term }, { signal }),
    enabled: ready && !value,
    staleTime: 60_000,
  });
  const choices = useMemo(() => templateIndex((found.data ?? []).map(row => row.name), [], "senders"), [found.data]);
  const all = ready ? found.data ?? [] : [];
  const items = all.slice(0, SHOWN);

  useEffect(() => setActive(0), [term]);

  const choose = (item: { id: number; name: string }) => {
    onChange({ id: item.id, label: item.name });
    setText("");
    setOpen(false);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      if (open) { e.preventDefault(); e.stopPropagation(); }
      setOpen(false);
      return;
    }
    if (!open || !items.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => (i + 1) % items.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => (i - 1 + items.length) % items.length); }
    else if (e.key === "Enter") { e.preventDefault(); const item = items[active]; if (item && e.currentTarget.value === text) choose(item); }
  };

  if (value) {
    return (
      <div className={cn("sb-input flex !h-8 items-center gap-1 !pr-1", className)} data-testid={testId}>
        <span className="min-w-0 flex-1 truncate" title={value.label}>{value.label}</span>
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label={t("pick.clear", { name: value.label })}
          title={t("common.clear")}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#6f8298] hover:bg-[#eaf2fc] hover:text-[#1e6fd9]"
          data-testid={`${testId}-clear`}
        >
          <X size={12} />
        </button>
      </div>
    );
  }

  const state: string | null =
    typed.length < MIN_CHARS ? t("pick.hint", { n: MIN_CHARS })
    : !ready || found.isLoading ? t("pick.searching")
    : found.isError ? t("common.errorText")
    : !items.length ? t("pick.none")
    : null;

  return (
    <Popover open={open && typed.length > 0} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div ref={anchor} className={cn("relative", className)}>
          <SearchField
            {...searchWriting(kind === "product" ? "material" : kind, choices)}
            value={text}
            onChange={query => { setText(query); setOpen(!!query); }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKey}
            placeholder={placeholder}
            role="combobox"
            aria-expanded={open && typed.length > 0}
            aria-controls={open && items.length ? listId : undefined}
            aria-autocomplete="list"
            testId={`${testId}-input`}
          />
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => { if (anchor.current?.contains(e.target as Node)) e.preventDefault(); }}
        style={{ width: "max(var(--radix-popover-trigger-width), 260px)" }}
        className="sb-choice-panel max-w-[calc(100vw-24px)] rounded-md border-[#d7e1ed] bg-[#fcfdff] p-1 text-[#0b1f3a] shadow-[0_8px_24px_rgba(11,31,58,.12)]"
      >
        {state ? (
          <p className="px-2.5 py-2 text-[12.5px] text-[#73849a]" data-testid={`${testId}-state`}>{state}</p>
        ) : (
          <ul id={listId} role="listbox" className="max-h-[280px] overflow-y-auto">
            {items.map((item, i) => (
              <li key={item.id} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  // The field keeps the focus, so the keyboard goes on working after a look at the list.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(item)}
                  className={cn("block w-full truncate rounded px-2.5 py-1.5 text-left text-[13px]", i === active ? "bg-[#e8f1fd] text-[#1763c5]" : "hover:bg-[#f0f5fb]")}
                  data-testid={`${testId}-option-${item.id}`}
                >
                  {item.name}
                </button>
              </li>
            ))}
            {all.length > SHOWN && <li className="px-2.5 py-1.5 text-[11.5px] text-[#8392a6]" data-testid={`${testId}-more`}>{t("pick.more")}</li>}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
