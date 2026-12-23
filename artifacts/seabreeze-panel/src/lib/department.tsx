import { clearStoredDepartment, readStoredDepartment, DEPARTMENT_KEY, type Department } from "./stored-department";
export { clearStoredDepartment, readStoredDepartment, type Department } from "./stored-department";
import { ViewMemory, restorePosition } from "./view-memory";
import { ListHistory, listAddress } from "./list-history";
import { useLocation, useSearch } from "wouter";
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { t } from "@/i18n";

/**
 * Until v2.6 the Nəqliyyat demo kept its sample records in the browser session
 * under this key. Nothing reads it any more; a tab that still carries it loses
 * it the moment the app opens.
 */
const LEGACY_TRANSPORT_DEMO_KEY = "sb.neqliyyat.demo.v1";
try {
  sessionStorage.removeItem(LEGACY_TRANSPORT_DEMO_KEY);
} catch {
  /* storage unavailable — there is nothing to remove */
}

type Ctx = {
  department: Department | null;
  destination: (href: string) => string;
  resume: (d: Department) => string | undefined;
  choose: (d: Department, ready: Promise<unknown> | undefined, navigate: () => void) => void;
  /** Back to the department window (the «Şöbələr» menu entry). */
  reset: () => void;
};

const DepartmentCtx = createContext<Ctx | null>(null);

export function useDepartment(): Ctx {
  const c = useContext(DepartmentCtx);
  if (!c) throw new Error("useDepartment outside DepartmentProvider");
  return c;
}

// Keep location updates local to this observer. Scrolling writes a number
// to the current entry without re-rendering the provider or its children.
function ListPosition({ history, department }: { history: ListHistory; department: Department | null }) {
  const [path] = useLocation();
  const search = useSearch();
  const previous = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const url = department && listAddress(department, path, location.search);
    const entering = previous.current !== undefined && previous.current !== path;
    previous.current = url ? path : "";
    if (!url) return;

    const view = history.visit(path, url);
    const href = location.href;
    const scroll = () => {
      if (location.href === href) view.top = window.scrollY;
    };
    // Keep browser reloads and in-place filter / page changes intact.
    // An explicit link with different filters starts at its own position.
    const stop = entering && !location.hash && (view.top || window.scrollY)
      ? restorePosition(view.top) : undefined;
    if (!entering || location.hash) scroll();
    window.addEventListener("scroll", scroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", scroll);
      stop?.();
    };
  }, [history, department, path, search]);
  return null;
}

export function DepartmentProvider({ children }: { children: ReactNode }) {
  const [department, setDepartment] = useState<Department | null>(readStoredDepartment);
  // The picker popover closes on click. Keep the in-flight choice here so
  // another click, a reset, or a sign-out can supersede it while code loads.
  const pending = useRef(0);
  const [filters] = useState(() => new Map<string, unknown>());
  const [history] = useState(() => new ListHistory());
  const views = useRef(new Map<Department, string>());
  const resume = useCallback((d: Department) => views.current.get(d), []);
  const remember = useCallback(() => {
    if (!department) return;
    const path = location.pathname.slice(import.meta.env.BASE_URL.replace(/\/$/, "").length) || "/";
    const url = listAddress(department, path, location.search);
    if (url) {
      history.visit(path, url).top = window.scrollY;
      views.current.set(department, url);
    } else views.current.delete(department);
  }, [department, history]);
  const [waiting, setWaiting] = useState(false);
  useLayoutEffect(() => () => { pending.current++; }, []);
  const choose = useCallback<Ctx["choose"]>((d, ready, navigate) => {
    const request = ++pending.current;
    const from = window.location.href;
    const commit = () => {
      if (request !== pending.current) return;
      setWaiting(false);
      if (from !== window.location.href) return;
      try {
        sessionStorage.setItem(DEPARTMENT_KEY, d);
      } catch {
        /* storage disabled */
      }
      if (department !== d) remember();
      setDepartment(d);
      navigate();
    };
    if (!ready) return commit();
    setWaiting(true);
    // On a failed preload, let the destination retry and show its error boundary.
    void ready.then(commit, commit);
  }, [remember, department]);
  const reset = useCallback(() => {
    remember();
    pending.current++;
    setWaiting(false);
    clearStoredDepartment();
    setDepartment(null);
  }, [remember]);
  const value = useMemo(() => ({ department, choose, resume, reset, destination: history.destination }), [department, choose, resume, reset, history]);
  return (
    <DepartmentCtx.Provider value={value}>
      <ListPosition history={history} department={department} />
      <ViewMemory.Provider value={filters}>{children}</ViewMemory.Provider>
      {waiting && <div className="sb-dept-progress" role="status" aria-label={t("app.loading")} />}
    </DepartmentCtx.Provider>
  );
}
