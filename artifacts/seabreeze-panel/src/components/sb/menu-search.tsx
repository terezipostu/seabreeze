import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Search, X, ArrowUpRight } from "lucide-react";
import { Link, useLocation } from "wouter";
import { getLang, t } from "@/i18n";
import { menuMatches, type SearchItem } from "@/lib/menu-search";

export function MenuSearch({ items, compact = false }: { items: SearchItem[]; compact?: boolean }) {
  const locale = getLang();
  const label = locale === "ru" ? "Поиск по разделам" : "Bölmələr üzrə axtarış";
  const empty = locale === "ru" ? "Ничего не найдено" : "Nəticə tapılmadı";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [location, navigate] = useLocation();
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const previous = useRef(location);
  const listId = useId();
  const matches = menuMatches(items, query, locale);
  const close = (restoreFocus = false) => {
    setOpen(false);
    setQuery("");
    if (restoreFocus) toggle.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    input.current?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !wrap.current?.contains(e.target)) {
        setOpen(false); setQuery("");
      }
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  useEffect(() => {
    if (previous.current !== location) { setOpen(false); setQuery(""); previous.current = location; }
  }, [location]);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!open || e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (!matches.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const links = Array.from(e.currentTarget.querySelectorAll<HTMLAnchorElement>("a"));
      const current = links.findIndex(link => link === e.target);
      if (current < 0 && e.target !== input.current) return;
      e.preventDefault();
      const next = e.key === "ArrowDown" ? current + 1 : current < 0 ? links.length - 1 : current - 1;
      (links[next] ?? input.current)?.focus();
    }
    if (e.target === input.current && e.key === "Enter") {
      e.preventDefault();
      close();
      navigate(matches[0]!.href);
    }
  };
  return (
    <div
      ref={wrap}
      role="search"
      aria-label={label}
      className={"sb-menu-search no-print" + (compact ? " sb-menu-search-compact" : "")}
      onKeyDown={keys}
      onBlur={e => {
        if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) close();
      }}
    >
      <div className="sb-menu-search-flyout" data-open={open}>
        <div className="sb-menu-search-pill">
          {open && <input ref={input} value={query} onChange={e => setQuery(e.target.value)} aria-label={label}
            placeholder={label} autoComplete="off" enterKeyHint="search" aria-controls={query.trim() ? listId : undefined} data-testid="input-menu-search" />}
          <button ref={toggle} type="button" className="sb-search-circle" aria-label={open ? t("common.close") : label}
            aria-expanded={open} onClick={() => open ? close(true) : setOpen(true)} data-testid="button-menu-search">
            {open ? <X size={17} /> : <Search size={17} />}
          </button>
        </div>
        {open && query.trim() && (
          <div id={listId} className="sb-menu-results">
            {matches.length ? <ul aria-label={label}>{matches.map(({ href, parts }) => <li key={href}>
              <Link href={href} onClick={() => close()} className="sb-menu-result">
                <span>{parts[0]}<mark>{parts[1]}</mark>{parts[2]}</span><ArrowUpRight size={14} aria-hidden />
              </Link>
            </li>)}</ul> : <p role="status">{empty}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

/** The existing list filters own their debounce, URL state and API calls. */
export function ExpandingFilter({ value, onChange, placeholder, testId }: {
  value: string; onChange: (value: string) => void; placeholder: string; testId: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const open = expanded || value.length > 0;
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (expanded) input.current?.focus({ preventScroll: true }); }, [expanded]);
  function close() {
    if (value) onChange("");
    setExpanded(false);
    button.current?.focus();
  }
  return (
    <div className="sb-expanding-filter" data-open={open} onBlur={e => {
      if (!value && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setExpanded(false);
    }} onKeyDown={e => {
      if (e.key === "Escape" && open && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); close(); }
    }}>
      {open && <input ref={input} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        aria-label={placeholder} autoComplete="off" data-testid={testId} />}
      <button ref={button} type="button" className="sb-search-circle" aria-label={open ? t("common.clear") : placeholder}
        aria-expanded={open} onClick={() => open ? close() : setExpanded(true)} data-testid={testId + "-toggle"}>
        {open ? <X size={15} /> : <Search size={15} />}
      </button>
    </div>
  );
}
