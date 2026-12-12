import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUpRight } from "lucide-react";
import { Link, useLocation } from "wouter";
import { getLang } from "@/i18n";
import { menuMatches, type SearchItem } from "@/lib/menu-search";
import { SearchField } from "./search-field";

export function MenuSearch({ items, compact = false }: { items: SearchItem[]; compact?: boolean }) {
  const locale = getLang();
  const label = locale === "ru" ? "Поиск по разделам" : "Bölmələr üzrə axtarış";
  const empty = locale === "ru" ? "Ничего не найдено" : "Nəticə tapılmadı";
  const [query, setQuery] = useState("");
  const [location, navigate] = useLocation();
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const matches = menuMatches(items, query, locale);
  const hasQuery = !!query.trim();

  useEffect(() => { setQuery(""); }, [location]);
  useEffect(() => {
    if (!hasQuery) return;
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !wrap.current?.contains(e.target)) setQuery("");
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [hasQuery]);

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!query || e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setQuery("");
      input.current?.focus();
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
      setQuery("");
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
        if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) setQuery("");
      }}
    >
      <SearchField
        inputRef={input}
        value={query}
        onChange={setQuery}
        placeholder={label}
        testId="input-menu-search"
        aria-controls={hasQuery ? listId : undefined}
      />
      {hasQuery && (
        <div id={listId} className="sb-menu-results">
          {matches.length ? <ul aria-label={label}>{matches.map(({ href, parts }) => (
            <li key={href}>
              <Link href={href} onClick={() => setQuery("")} className="sb-menu-result">
                <span>{parts[0]}<mark>{parts[1]}</mark>{parts[2]}</span><ArrowUpRight size={14} aria-hidden />
              </Link>
            </li>
          ))}</ul> : <p role="status">{empty}</p>}
        </div>
      )}
    </div>
  );
}
