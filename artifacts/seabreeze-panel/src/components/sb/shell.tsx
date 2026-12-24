import { useDepartment } from "@/lib/department";
import logo from "@/assets/seabreeze-logo-alpha.png";
import { useBreakpoint } from "@/hooks/use-breakpoint";
import { liveInterval } from "@/lib/live-updates";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  Wallet, CalendarClock, Ban, Trash2, Laptop, Activity, Sparkles, LayoutGrid, Plus, List, Truck, CheckCheck, Users, BookOpen, ScrollText, FileUp, UserCog, Settings, Menu, X, Scale, Hourglass, BarChart3, CalendarDays,
  MonitorSmartphone, Megaphone, MessageSquareText, Phone, Receipt, PenLine,
} from "lucide-react";
import { customFetch, getListOnSiteVehiclesQueryKey, useListOnSiteVehicles } from "@workspace/api-client-react";
import { useQuery } from "@tanstack/react-query";
import { navigationKey, type ScaleNavigation } from "@/lib/scale-navigation";
import { useAuth } from "@/lib/auth";
import { useTripIndicators } from "@/lib/offline/hooks";
import { mergeOnSite, type LocalTrip } from "@/lib/offline/local-trip";
import { t, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { isLeadershipRole, isLeadershipHiddenSection } from "@/lib/leadership";
import { DepartmentsMenu } from "./department-cards";
import { MenuSearch } from "@/components/sb/menu-search";
import { NoticeStrip } from "./notice-strip";
import { OfflineStrip } from "./offline-strip";
import { OwnProfileBlock } from "./profile";

type BadgeName = "onSite" | "devices" | "corrections" | "requests";
const Counts = createContext<Partial<Record<BadgeName, number | null>>>({});

// Keep the on-site list available for offline entries and exits even with
// the drawer closed. Only badge readers subscribe to these data changes.
function SidebarCounts({ children, visible, home, trips, access }: {
  children: ReactNode; visible: boolean; home: boolean; trips: readonly LocalTrip[];
  access: { canCorr: boolean; canDevices: boolean; canBotReq: boolean; canCargo: boolean };
}) {
  const { can, tracksTrips, session } = useAuth();
  const { canCorr, canDevices, canBotReq, canCargo } = access;
  const onSite = useListOnSiteVehicles({
    query: {
      queryKey: getListOnSiteVehiclesQueryKey(), refetchInterval: liveInterval(30_000), retry: false, enabled: tracksTrips,
      meta: { departmentBadge: home },
    },
  });

  const counters = useQuery({
    queryKey: [...navigationKey, session.user.id, session.user.role],
    meta: { departmentBadge: true },
    queryFn: ({ signal }) => customFetch<ScaleNavigation>(navigationKey[0], { signal, responseType: "json" }),
    enabled: visible && can("records.view") && (canCorr || canDevices || canBotReq || canCargo),
    staleTime: 2_000,
    retry: false,
    // Devices have no live notification. Preserve their 30-second ceiling.
    refetchInterval: () => Math.min(canDevices ? 30_000 : 60_000, liveInterval(canBotReq ? 5_000 : 30_000)()),
  }).data;
  const onSiteCount = useMemo(() => trips.length
    ? mergeOnSite(onSite.data, onSite.dataUpdatedAt, trips).length
    : onSite.data?.length, [onSite.data, onSite.dataUpdatedAt, trips]);
  return (
    <Counts.Provider value={{
      onSite: onSiteCount,
      corrections: counters?.corrections,
      devices: counters?.devices,
      requests: (canBotReq ? counters?.requests ?? 0 : 0) + (canCargo ? counters?.cargo ?? 0 : 0),
    }}>
      {children}
    </Counts.Provider>
  );
}

function NavBadge({ badge, href }: { badge: BadgeName | number; href: string }) {
  const counts = useContext(Counts);
  const value = typeof badge === "number" ? badge : counts[badge];
  if (!value) return null;
  return (
    <span className={cn("ml-auto rounded px-1.5 py-0.5 text-[11.5px] font-semibold", badge === "onSite" ? "bg-[#d4e1ef] text-[#30465f]" : "bg-[#fff0cf] text-[#9b6b14]")} data-testid={`badge-nav-${href.replace(/\//g, "") || "home"}`}>
      {value}
    </span>
  );
}

type NavItem = { href: string; label: TKey; icon: typeof List; show: boolean; badge?: BadgeName | number };

export function Shell({ children }: { children: ReactNode }) {
  const { can, canAny, canOpenCorrections: canCorr, tracksTrips, session } = useAuth();
  const leadership = isLeadershipRole(session.user.role);
  const [location] = useLocation();
  const { destination } = useDepartment();
  const desktop = useBreakpoint("lg");
  const [drawer, setDrawer] = useState(false);

  useEffect(() => setDrawer(false), [location, desktop]);

  const canDevices = can("devices.review");
  const canBotReq = canAny("bot.requests.view", "bot.requests.decide");
  const canCargo = can("cargo.view");
  const trips = useTripIndicators();
  const waiting = trips.filter((x) => x.state !== "applied");

  const canCreate = canAny("records.create.scale", "records.create.other");
  const journalOk = can("journal.view");

  const main: NavItem[] = [
    { href: "/", label: "nav.home", icon: LayoutGrid, show: canAny("dashboard.full", "dashboard.shift") },
    { href: "/daily", label: "nav.daily", icon: CalendarDays, show: can("dashboard.full") },
    { href: "/reports", label: "nav.reports", icon: BarChart3, show: can("dashboard.full") },
    { href: "/records", label: "nav.records", icon: List, show: true },
    { href: "/reservations", label: "nav.reservations", icon: CalendarClock, show: ["admin","super_admin","op_1c","op_excel"].includes(session.user.role) },
    { href: "/on-site", label: "nav.onSite", icon: Truck, show: tracksTrips, badge: "onSite" },
    // Only there while this computer keeps something that is not simply saved.
    { href: "/waiting", label: "nav.waiting", icon: Hourglass, show: tracksTrips && waiting.length > 0, badge: waiting.filter((x) => x.state !== "closed").length || undefined },
    { href: "/corrections", label: "nav.corrections", icon: CheckCheck, show: canCorr, badge: "corrections" },
    { href: "/requests", label: "nav.botRequests", icon: MessageSquareText, show: canBotReq || canCargo, badge: "requests" },
    { href: "/archive-documents", label: "nav.botArchive", icon: Receipt, show: can("bot.archive.view") && !isLeadershipHiddenSection(session.user.role, "scale", "/archive-documents") },
    { href: "/vehicles", label: "nav.vehicles", icon: Users, show: can("vehicles.view") && !isLeadershipHiddenSection(session.user.role, "scale", "/vehicles") },
    { href: "/catalogs", label: "nav.catalogs", icon: BookOpen, show: can("catalogs.view") },
  ];
  const admin: NavItem[] = [
    { href: "/blacklist", label: "nav.blacklist", icon: Ban, show: session.user.role === "admin" || session.user.role === "super_admin" },
    { href: "/recycle", label: "nav.recycle", icon: Trash2, show: session.user.role === "super_admin" },
    { href: "/active-devices", label: "nav.active-devices", icon: Laptop, show: session.user.role === "admin" || session.user.role === "super_admin" },
    { href: "/monitor", label: "nav.monitor", icon: Activity, show: session.user.role === "admin" || session.user.role === "super_admin" },
    { href: "/scale-billing", label: "nav.billing", icon: Wallet, show: session.user.role === "admin" || session.user.role === "super_admin" },
    { href: "/writing-admin", label: "nav.writing", icon: Sparkles, show: session.user.role === "admin" || session.user.role === "super_admin" },
    { href: "/journal", label: "nav.journal", icon: ScrollText, show: journalOk },
    { href: "/imports", label: "nav.imports", icon: FileUp, show: can("imports.run") },
    { href: "/users", label: "nav.users", icon: UserCog, show: can("users.manage") },
    { href: "/device-requests", label: "nav.deviceRequests", icon: MonitorSmartphone, show: canDevices, badge: "devices" },
    { href: "/bot-numbers", label: "nav.botNumbers", icon: Phone, show: can("bot.manage") },
    { href: "/signatories", label: "nav.signatories", icon: PenLine, show: can("bot.manage") },
    { href: "/notices", label: "nav.notices", icon: Megaphone, show: can("notices.manage") },
    { href: "/scale-connection", label: "nav.scale", icon: Scale, show: can("scale.view") },
    { href: "/settings", label: "nav.settings", icon: Settings, show: can("settings.receipt") },
  ];

  const isActive = (href: string) => (href === "/" ? location === "/" : location === href || location.startsWith(href + "/"));
  const current = [...main, ...admin].find((n) => n.show && isActive(n.href));
  const crumb = location.startsWith("/records/new") ? t("nav.newRecord") : location.startsWith("/waiting") ? t("nav.waiting") : current ? t(current.label) : "";

  const navLink = (n: NavItem) =>
    n.show && (
      <Link
        key={n.href}
        href={location === n.href ? n.href : destination(n.href)}
        data-testid={`link-nav-${n.href.replace(/\//g, "") || "home"}`}
        className={cn(
          "relative -mx-1 flex h-9 items-center gap-2.5 rounded-md px-3 text-[13px] transition-colors",
          isActive(n.href) && !location.startsWith("/records/new") ? "bg-[#d8e8fc] font-bold text-[#1763c5]" : "font-semibold text-[#526982] hover:bg-[#dfe9f5]",
        )}
      >
        <n.icon size={16} strokeWidth={1.7} />
        <span className="truncate">{t(n.label)}</span>
        {n.badge !== undefined && <NavBadge badge={n.badge} href={n.href} />}
      </Link>
    );

  const sidebar = (desktop || drawer) && (
    <div className="flex h-full flex-col px-4 pt-5">
      <Link href="/" className="block px-1" data-testid="link-logo" aria-label={t("app.company")}>
        <img src={logo} alt={t("app.company")} width={720} height={226} className="w-full" />
      </Link>
      <OwnProfileBlock className="mt-4" />
      <div className="mt-4 border-t border-[#d5e0ed]" />
      {canCreate && (
        <Link
          href="/records/new"
          data-testid="link-new-record"
          className={cn(
            "my-3 flex h-10 items-center justify-center gap-2 rounded-md bg-[#1E6FD9] text-[13.5px] font-semibold text-[#f7fbff] shadow-sm transition-colors hover:bg-[#185fbd]",
            location.startsWith("/records/new") && "ring-2 ring-[#b4d2fa] ring-offset-2 ring-offset-[#eaf0f8]",
          )}
        >
          <Plus size={16} />
          {t("nav.newRecord")}
        </Link>
      )}
      {/* On a wide screen only the links scroll; the logo, the profile and «Şöbələr» stay in view. */}
      <div className="sb-nav-scroll">
        <nav className={cn("space-y-0.5", !canCreate && "mt-4")}>{main.map(navLink)}</nav>
        {admin.some((a) => a.show) && (
          <>
            <div className="mt-5 mb-2 text-[11.5px] font-bold uppercase tracking-[1.5px] text-[#687d97]">{t("nav.groupAdmin")}</div>
            <nav className="space-y-0.5">{admin.map(navLink)}</nav>
          </>
        )}
      </div>
      <DepartmentsMenu />
    </div>
  );

  return (
    <div className="min-h-[100dvh] bg-[#F3F7FC] text-[#0B1F3A]">
      <SidebarCounts visible={desktop || drawer} home={location === "/"} trips={trips}
        access={{ canCorr, canDevices, canBotReq, canCargo }}>
        {desktop && <aside className="no-print fixed bottom-0 left-0 top-0 z-30 hidden w-[272px] overflow-y-auto border-r border-[#dce5ef] bg-[#eaf0f8] lg:block">{sidebar}</aside>}
        {!desktop && drawer && (
          <div className="no-print fixed inset-0 z-50 lg:hidden">
            <div className="absolute inset-0 bg-[#0b1f3a]/30" onClick={() => setDrawer(false)} />
            <aside className="sb-enter absolute bottom-0 left-0 top-0 w-[250px] overflow-y-auto border-r border-[#dce5ef] bg-[#eaf0f8]">
              <button className="absolute right-3 top-3 rounded p-1 text-[#526982]" onClick={() => setDrawer(false)} data-testid="button-close-drawer" aria-label={t("common.close")}>
                <X size={16} />
              </button>
              {sidebar}
            </aside>
          </div>
        )}
      </SidebarCounts>
      <div className="sb-shell-content lg:ml-[272px]">
        {!(desktop && leadership && location === "/") && <header className="no-print sticky top-0 z-20 flex h-[54px] items-center justify-between border-b border-[#dde5ef] bg-[#fcfdff]/95 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-2 text-[12.5px]">
            <button className="-ml-1 mr-1 rounded p-1.5 text-[#30465f] hover:bg-[#eaf2fc] lg:hidden" onClick={() => setDrawer(true)} aria-label={t("nav.menu")} data-testid="button-open-drawer">
              <Menu size={18} />
            </button>
            <img src={logo} alt={t("app.company")} className="mr-1 h-6 w-auto lg:hidden" />
            {!leadership && <>
              <span className="hidden text-[#7a8b9e] lg:inline">{t("app.name")}</span>
              {crumb && <span className="hidden text-[#b1bfcd] lg:inline">/</span>}
              <b data-testid="text-breadcrumb">{crumb}</b>
            </>}
          </div>
          <MenuSearch items={[...main, ...admin].filter(n => n.show).map(n => ({ href: location === n.href ? n.href : destination(n.href), label: t(n.label) }))} />
        </header>}
        <OfflineStrip trips={trips} />
        <NoticeStrip />
        <main className="print-area px-4 py-5 sm:px-6">{children}</main>
      </div>
    </div>
  );
}
