import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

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
  choose: (d: Department) => void;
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
  const choose = useCallback((d: Department) => {
    try {
      sessionStorage.setItem(KEY, d);
    } catch {
      /* ignore */
    }
    setDepartment(d);
  }, []);
  const reset = useCallback(() => {
    clearStoredDepartment();
    setDepartment(null);
  }, []);
  const value = useMemo(() => ({ department, choose, reset }), [department, choose, reset]);
  return <DepartmentCtx.Provider value={value}>{children}</DepartmentCtx.Provider>;
}
