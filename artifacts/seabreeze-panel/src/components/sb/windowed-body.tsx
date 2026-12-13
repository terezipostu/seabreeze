import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

// A small batch keeps the work of mounting buttons and formatting dates
// under a frame budget. Start with two batches to cover the first screen.
const GROUP = 12;
type Range = { size: number; columns: number; render: (index: number) => ReactNode };

function tableObserver() {
  const listeners = new Map<Element, (entry: IntersectionObserverEntry) => void>();
  let observer: IntersectionObserver | undefined;
  let measured = false;
  return (target: HTMLTableSectionElement, listener: (entry: IntersectionObserverEntry) => void) => {
    observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) {
        const body = entry.target as HTMLTableSectionElement;
        const update = listeners.get(body);
        if (!update) continue;
        // Use the first real group to estimate untouched spacers. Each group
        // retains its own height once visited, including multiline rows.
        if (!measured && entry.boundingClientRect.height && body.rows.length === GROUP) {
          body.parentElement?.style.setProperty("--sb-row-height", `${entry.boundingClientRect.height / GROUP}px`);
          measured = true;
        }
        update(entry);
      }
    }, { rootMargin: "480px 0px" });
    listeners.set(target, listener);
    observer.observe(target);
    return () => {
      listeners.delete(target);
      observer?.unobserve(target);
      if (!listeners.size) {
        observer?.disconnect();
        observer = undefined;
        measured = false;
        target.parentElement?.style.removeProperty("--sb-row-height");
      }
    };
  };
}

function Block({ size, columns, start, render, all, observe }: Range & {
  start: number; all: boolean; observe: ReturnType<typeof tableObserver>;
}) {
  const ref = useRef<HTMLTableSectionElement>(null);
  const [visible, setVisible] = useState(start < 2 * GROUP);
  const rowHeight = useRef(0);
  const count = Math.min(GROUP, size - start);
  useLayoutEffect(() => {
    const target = ref.current!;
    let nearby = true;
    const hide = () => {
      if (!nearby && !target.contains(document.activeElement)) setVisible(false);
    };
    const release = () => { if (!nearby) queueMicrotask(hide); };
    target.addEventListener("focusout", release);
    const stop = observe(target, entry => {
      nearby = entry.isIntersecting;
      if (nearby) setVisible(true);
      else {
        // The observer already measured the group, so scrolling needs no
        // extra synchronous layout read. Never measure an empty placeholder.
        if (entry.boundingClientRect.height && target.rows.length && !target.rows[0]!.hasAttribute("aria-hidden")) {
          rowHeight.current = entry.boundingClientRect.height / target.rows.length;
        }
        hide();
      }
    });
    return () => {
      nearby = true;
      stop();
      target.removeEventListener("focusout", release);
    };
  }, [observe]);
  return <tbody ref={ref}>{visible || all ? Array.from({ length: count }, (_, i) => render(start + i)) :
    <tr aria-hidden="true" style={{ border: 0 }}><td colSpan={columns} style={{
      height: count * rowHeight.current || `calc(${count} * var(--sb-row-height, 43px))`, padding: 0, border: 0,
    }} /></tr>}
  </tbody>;
}

function Groups(props: Range) {
  const [observe] = useState(tableObserver);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const before = () => flushSync(() => setAll(true));
    const after = () => setAll(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  return <>{Array.from({ length: Math.ceil(props.size / GROUP) }, (_, i) =>
    <Block key={i} {...props} observe={observe} start={i * GROUP} all={all} />
  )}</>;
}

// The row callback defers formatting, lookups and JSX construction as well
// as DOM work. Ordinary 50-row pages retain the native table structure.
export function WindowedRows<T>({ items, columns, children }: {
  items: readonly T[]; columns: number; children: (row: T, index: number) => ReactNode;
}) {
  return items.length > 72 && typeof IntersectionObserver !== "undefined"
    ? <Groups size={items.length} columns={columns} render={i => children(items[i]!, i)} />
    : <tbody>{items.map(children)}</tbody>;
}

export function WindowedBody({ children, columns }: { children: ReactNode; columns: number }) {
  return Array.isArray(children)
    ? <WindowedRows columns={columns} items={children}>{row => row}</WindowedRows>
    : <tbody>{children}</tbody>;
}
