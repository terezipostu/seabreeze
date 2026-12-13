import { useBreakpoint } from "@/hooks/use-breakpoint";
import { MenuSearch } from "@/components/sb/menu-search";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { FileUp, Inbox, Menu, Package, X } from "lucide-react";
import { DepartmentsMenu } from "@/components/sb/department-cards";
import { NoticeStrip } from "@/components/sb/notice-strip";
import { OwnProfileBlock } from "@/components/sb/profile";
import { t, type TKey } from "@/i18n";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { isLeadershipRole } from "@/lib/leadership";

const logo = `${import.meta.env.BASE_URL}images/seabreeze-logo-alpha.png`;
export const BASE = "/anbar";

type NavItem = { href: string; label: TKey; icon: typeof Package; needs?: "warehouse.import" };

export const NAV: NavItem[] = [
  { href: BASE, label: "wh.nav.cargo", icon: Package },
  { href: `${BASE}/muracietler`, label: "wh.nav.requests", icon: Inbox },
  { href: `${BASE}/idxal`, label: "wh.nav.import", icon: FileUp, needs: "warehouse.import" },
];

/**
 * Shell of the Mərkəzi Anbar department: the same layout language as the
 * other departments — plain logo with the signed-in user's profile under it,
 * the left menu, the «Şöbələr» entry at the bottom, a header with the
 * breadcrumb only. No clock and no sign of when the data was read.
 */
export function WarehouseShell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const { can, session } = useAuth();
  const leadership = isLeadershipRole(session.user.role);
  const desktop = useBreakpoint("lg");
  const [drawer, setDrawer] = useState(false);
  // The department's viewing staff see «Yüklər» and «Müraciətlər» only: «İdxal» is shown to whoever may import.
  const nav = NAV.filter((n) => !n.needs || can(n.needs));

  useEffect(() => setDrawer(false), [location, desktop]);

  const isActive = (href: string) => (href === BASE ? location === BASE || location === `${BASE}/` : location === href || location.startsWith(href + "/"));
  const current = nav.find((n) => isActive(n.href));

  const sidebar = (desktop || drawer) && (
    <div className="flex h-full flex-col px-4 pt-5">
      <Link href={BASE} className="block px-1" data-testid="link-logo" aria-label={t("app.company")}>
        <img src={logo} alt={t("app.company")} width={720} height={226} className="w-full" />
      </Link>
      <OwnProfileBlock className="mt-4" />
      <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#d5e0ed] pt-4">
        <span className="text-[11.5px] font-bold uppercase tracking-[1.2px] text-[#4a607a]">{t("wh.name")}</span>
      </div>
      {/* On a wide screen only the links scroll; the logo, the profile and «Şöbələr» stay in view. */}
      <nav className="mt-4 space-y-0.5 sb-nav-scroll">
        {nav.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            data-testid={`link-nav-${n.href.replace(BASE, "").replace(/\//g, "") || "cargo"}`}
            className={cn(
              "relative -mx-1 flex h-9 items-center gap-2.5 rounded-md px-3 text-[13px] transition-colors",
              isActive(n.href) ? "bg-[#d8e8fc] font-bold text-[#1763c5]" : "font-semibold text-[#526982] hover:bg-[#dfe9f5]",
            )}
          >
            <n.icon size={16} strokeWidth={1.7} />
            <span className="truncate">{t(n.label)}</span>
          </Link>
        ))}
      </nav>
      <DepartmentsMenu />
    </div>
  );

  return (
    <div className="min-h-[100dvh] bg-[#F3F7FC] text-[#0B1F3A]">
      {desktop && <aside className="fixed bottom-0 left-0 top-0 z-30 hidden w-[272px] overflow-y-auto border-r border-[#dce5ef] bg-[#eaf0f8] lg:block">{sidebar}</aside>}
      {!desktop && drawer && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-[#0b1f3a]/30" onClick={() => setDrawer(false)} />
          <aside className="sb-enter absolute bottom-0 left-0 top-0 w-[250px] overflow-y-auto border-r border-[#dce5ef] bg-[#eaf0f8]">
            <button className="absolute right-3 top-3 rounded p-1 text-[#526982]" onClick={() => setDrawer(false)} data-testid="button-close-drawer" aria-label={t("common.close")}>
              <X size={16} />
            </button>
            {sidebar}
          </aside>
        </div>
      )}
      <div className="lg:ml-[272px]">
        <header className="sticky top-0 z-20 flex h-[54px] items-center justify-between border-b border-[#dde5ef] bg-[#fcfdff]/95 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-2 text-[12.5px]">
            <button className="-ml-1 mr-1 rounded p-1.5 text-[#30465f] hover:bg-[#eaf2fc] lg:hidden" onClick={() => setDrawer(true)} aria-label={t("nav.menu")} data-testid="button-open-drawer">
              <Menu size={18} />
            </button>
            <img src={logo} alt={t("app.company")} className="mr-1 h-6 w-auto lg:hidden" />
            {!leadership && <>
              <span className="hidden text-[#7a8b9e] lg:inline">{t("wh.name")}</span>
              {current && <span className="hidden text-[#b1bfcd] lg:inline">/</span>}
              <b data-testid="text-breadcrumb">{current ? t(current.label) : ""}</b>
            </>}
          </div>
          <MenuSearch items={nav.map(n => ({ href: n.href, label: t(n.label) }))} />
        </header>
        <NoticeStrip />
        <main className="px-4 py-5 sm:px-6">{children}</main>
      </div>
    </div>
  );
}
