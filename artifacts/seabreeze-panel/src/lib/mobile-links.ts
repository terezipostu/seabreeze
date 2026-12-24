import type { Department } from "./stored-department";

const paths: Record<Department, string[]> = {
  scale: ["/", "/records", "/reports", "/on-site"],
  hauling: ["/dasinma", "/dasinma/novbeler", "/dasinma/hesabatlar/detalli"],
  warehouse: ["/anbar", "/anbar/muracietler"],
  transport: ["/neqliyyat", "/neqliyyat/texnika", "/neqliyyat/hesabatlar"],
};

// Only promote links already present in the current profile's menu. Leave two
// places in the bar for the shared department and full-menu actions.
export function mobileLinks<T extends { href: string }>(department: Department | null, menu: readonly T[]): T[] {
  if (!department) return [];
  return paths[department].flatMap(path => {
    const match = menu.find(item => item.href === path);
    return match ? [match] : [];
  }).slice(0, 3);
}
