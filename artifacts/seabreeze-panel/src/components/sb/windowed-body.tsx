import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

const GROUP = 24;
type Range = { size: number; columns: number; render: (index: number) => ReactNode };

function Block({ size, columns, start, render, all }: Range & { start: number; all: boolean }) {
  const ref = useRef<HTMLTableSectionElement>(null);
  const [visible, setVisible] = useState(start === 0);
  const height = useRef(0);
  const count = Math.min(GROUP, size - start);
  useLayoutEffect(() => {
    const target = ref.current!;
    let nearby = true;
    const hide = () => {
      if (nearby || target.contains(document.activeElement)) return;
      const measured = target.getBoundingClientRect().height;
      if (measured) height.current = measured;
      setVisible(false);
    };
    const observer = new IntersectionObserver(entries => {
      const entry = entries.at(-1);
      if (!entry) return;
      nearby = entry.isIntersecting;
      if (nearby) setVisible(true);
      else hide();
    }, { rootMargin: "480px 0px" });
    // A keyboard user can leave a previously focused group off screen.
    const release = () => { if (!nearby) queueMicrotask(hide); };
    target.addEventListener("focusout", release);
    observer.observe(target);
    return () => {
      nearby = true;
      observer.disconnect();
      target.removeEventListener("focusout", release);
    };
  }, []);
  return <tbody ref={ref}>{visible || all ? Array.from({ length: count }, (_, i) => render(start + i)) :
    <tr aria-hidden="true"><td colSpan={columns} style={{ height: height.current || count * 43, padding: 0, border: 0 }} /></tr>}
  </tbody>;
}

function Groups(props: Range) {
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
    <Block key={i} {...props} start={i * GROUP} all={all} />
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
