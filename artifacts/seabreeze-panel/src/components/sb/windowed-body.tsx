import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

const GROUP = 32;

function Block({ rows, columns, first, all }: {
  rows: ReactNode[]; columns: number; first: boolean; all: boolean;
}) {
  const ref = useRef<HTMLTableSectionElement>(null);
  const [visible, setVisible] = useState(first);
  const height = useRef(0);
  const show = visible || all;
  useLayoutEffect(() => {
    const target = ref.current!;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry) return;
      if (entry.isIntersecting) setVisible(true);
      else if (!target.contains(document.activeElement)) {
        const measured = target.getBoundingClientRect().height;
        if (measured) height.current = measured;
        setVisible(false);
      }
    }, { rootMargin: "800px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  return <tbody ref={ref}>{show ? rows :
    <tr aria-hidden="true"><td colSpan={columns} style={{ height: height.current || rows.length * 43, padding: 0, border: 0 }} /></tr>}
  </tbody>;
}

function Groups({ rows, columns }: { rows: ReactNode[]; columns: number }) {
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
  return <>{Array.from({ length: Math.ceil(rows.length / GROUP) }, (_, i) =>
    <Block key={i} rows={rows.slice(i * GROUP, (i + 1) * GROUP)} columns={columns} first={i === 0} all={all} />
  )}</>;
}

// Leave ordinary paginated results as a single native tbody. Long read-only
// lists keep measured spaces offscreen, and all rows are mounted for printing.
export function WindowedBody({ children, columns }: { children: ReactNode; columns: number }) {
  return Array.isArray(children) && children.length > 128 && typeof IntersectionObserver !== "undefined"
    ? <Groups rows={children} columns={columns} />
    : <tbody>{children}</tbody>;
}
