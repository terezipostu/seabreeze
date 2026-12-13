import { ViewMemory, listAddress, restorePosition } from "./view-memory";
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { t } from "@/i18n";

/**
 * Which department's system the signed-in user is working in. The choice is
 * made in the «Şöbəni seçin» window right after login (feedback 02.11.2026)
 * and remembered for the browser session only, so every new login — and every
 * new tab — asks again. Logout and a fresh login clear it explicitly.
 *
 * "hauling" (Daşınma) opens the section under /dasinma, "transport"
 * (Nəqliyyat) the one under /neqliyyat, "warehouse" (Mərkəzi Anbar) the one
 * under /anbar; "scale" (Tərəzi) is everything else.
 */
export type Department = "scale" | "transport" | "hauling" | "warehouse";

const DEPARTMENTS: readonly Department[] = ["scale", "transport", "hauling", "warehouse"];

const KEY = "sb.department";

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

export function readStoredDepartment(): Department | null {
  try {
    const v = sessionStorage.getItem(KEY);
    return DEPARTMENTS.find((d) => d === v) ?? null;
  } catch {
    return null;
  }
}

export function clearStoredDepartment() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* storage unavailable — the picker simply shows again */
  }
}

type Ctx = {
  department: Department | null;
  resume: (d: Department) => string | undefined;
  choose: (d: Department, ready: Promise<unknown> | undefined, navigate: () => void, dashboard: boolean) => void;
  /** Back to the department window (the «Şöbələr» menu entry). */
  reset: () => void;
};

const DepartmentCtx = createContext<Ctx | null>(null);

export function useDepartment(): Ctx {
  const c = useContext(DepartmentCtx);
  if (!c) throw new Error("useDepartment outside DepartmentProvider");
  return c;
}

export function DepartmentProvider({ children }: { children: ReactNode }) {
  const [department, setDepartment] = useState<Department | null>(readStoredDepartment);
  // The picker popover closes on click. Keep the in-flight choice here so
  // another click, a reset, or a sign-out can supersede it while code loads.
  const pending = useRef(0);
  const [filters] = useState(() => new Map<string, unknown>());
  const views = useRef(new Map<Department, { url: string; top: number }>());
  const resume = useCallback((d: Department) => views.current.get(d)?.url, []);
  const remember = useCallback(() => {
    if (!department) return;
    const path = location.pathname.slice(import.meta.env.BASE_URL.replace(/\/$/, "").length) || "/";
    const url = listAddress(department, path, location.search);
    if (url) views.current.set(department, { url, top: window.scrollY });
    else views.current.delete(department);
  }, [department]);
  const switching = useRef(false);
  const started = useRef<{ at: number; dashboard: boolean } | undefined>(undefined);
  useLayoutEffect(() => {
    const timing = started.current;
    started.current = undefined;
    if (department && timing) {
      window.dispatchEvent(new CustomEvent("sb:department-commit", {
        detail: { ...timing, department, duration: performance.now() - timing.at },
      }));
    }
  }, [department]);
  useLayoutEffect(() => {
    if (!department || !switching.current) return;
    switching.current = false;
    return restorePosition(views.current.get(department)?.top ?? 0);
  }, [department]);
  const [waiting, setWaiting] = useState(false);
  useLayoutEffect(() => () => { pending.current++; }, []);
  const choose = useCallback<Ctx["choose"]>((d, ready, navigate, dashboard) => {
    const request = ++pending.current;
    const at = performance.now();
    const from = window.location.href;
    const commit = () => {
      if (request !== pending.current) return;
      setWaiting(false);
      if (from !== window.location.href) return;
      try {
        sessionStorage.setItem(KEY, d);
      } catch {
        /* storage disabled */
      }
      if (department !== d) {
        started.current = { at, dashboard };
        remember();
        // Avoid forcing a layout of the new screen just to scroll from 0 to 0.
        switching.current = !!(views.current.get(d)?.top || window.scrollY);
      }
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
  const value = useMemo(() => ({ department, choose, resume, reset }), [department, choose, resume, reset]);
  return (
    <DepartmentCtx.Provider value={value}>
      <ViewMemory.Provider value={filters}>{children}</ViewMemory.Provider>
      {waiting && <div className="sb-dept-progress" role="status" aria-label={t("app.loading")} />}
    </DepartmentCtx.Provider>
  );
}
