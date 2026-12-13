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

export const DEPARTMENT_KEY = "sb.department";

export function readStoredDepartment(): Department | null {
  try {
    const v = sessionStorage.getItem(DEPARTMENT_KEY);
    return DEPARTMENTS.find((d) => d === v) ?? null;
  } catch {
    return null;
  }
}

export function clearStoredDepartment() {
  try {
    sessionStorage.removeItem(DEPARTMENT_KEY);
  } catch {
    /* storage unavailable — the picker simply shows again */
  }
}
