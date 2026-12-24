import * as Dialog from "@radix-ui/react-dialog";
import { Grid2x2, Menu, X, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { mobileLinks } from "@/lib/mobile-links";
import { t, type TKey } from "@/i18n";
import { useDepartment } from "@/lib/department";
import { DepartmentCards } from "./department-cards";

type Shortcut = { href: string; icon: LucideIcon; label: string };

const compactLabels: Record<string, TKey> = {
  "/on-site": "mobile.onSite",
  "/dasinma/hesabatlar/detalli": "nav.reports",
  "/dasinma/novbeler": "hl.nav.shifts",
  "/neqliyyat/texnika": "mobile.machines",
};

/** Use the current shell's permitted links, including its remembered filters.
 * Keep the department picker separate so switching doesn't need two menus. */
export function MobileNavigation({ items, current, drawer, setDrawer, children }: {
  items: Shortcut[];
  current?: string;
  drawer: boolean;
  setDrawer: (value: boolean) => void;
  children: ReactNode;
}) {
  const [location] = useLocation();
  const { destination, department } = useDepartment();
  const [picker, setPicker] = useState(false);
  useEffect(() => { setPicker(false); setDrawer(false); }, [location, setDrawer]);

  return (
    <nav className="sb-dock no-print" aria-label={t("nav.menu")} data-testid="mobile-navigation">
      {mobileLinks(department, items).map(({ href, label, icon: Icon }) => (
        <Link key={href} href={location === href ? location : destination(href)}
          aria-current={current === href ? "page" : undefined} aria-label={label}
          data-testid={"mobile-link-" + (href.slice(1).replaceAll("/", "-") || "home")}
          onClick={e => {
            if (location === href && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
              e.preventDefault();
              window.scrollTo(0, 0);
            }
          }}>
          <Icon aria-hidden size={21} /><span>{compactLabels[href] ? t(compactLabels[href]) : label}</span>
        </Link>
      ))}
      <Dialog.Root open={picker} onOpenChange={setPicker}>
        <Dialog.Trigger type="button" data-testid="mobile-departments">
          <Grid2x2 aria-hidden size={21} /><span>{t("nav.departments")}</span>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="sb-phone-dim no-print" />
          <Dialog.Content className="sb-phone-picker no-print" aria-describedby={undefined}>
            <Dialog.Title>{t("dept.title")}</Dialog.Title>
            <Dialog.Close className="sb-phone-close" aria-label={t("common.close")}><X size={20}/></Dialog.Close>
            <DepartmentCards variant="inline" onPicked={() => setPicker(false)} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <Dialog.Root open={drawer} onOpenChange={setDrawer}>
        <Dialog.Trigger type="button" data-testid="mobile-menu">
          <Menu aria-hidden size={21} /><span>{t("nav.menu")}</span>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="sb-phone-dim no-print" />
          <Dialog.Content className="sb-phone-drawer no-print" aria-describedby={undefined}
            onClick={e => {
              if (e.target instanceof Element && e.target.closest("a[href]")) setDrawer(false);
            }}>
            <Dialog.Title className="sr-only">{t("nav.menu")}</Dialog.Title>
            <Dialog.Close className="sb-phone-close" data-testid="button-close-drawer" aria-label={t("common.close")}>
              <X size={20} />
            </Dialog.Close>
            {children}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </nav>
  );
}
