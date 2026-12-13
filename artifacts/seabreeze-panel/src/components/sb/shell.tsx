import { liveInterval } from "@/lib/live-updates";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  LayoutGrid, Plus, List, Truck, CheckCheck, Users, BookOpen, ScrollText, FileUp, UserCog, Settings, Menu, X, Scale, Hourglass, BarChart3, CalendarDays,
  MonitorSmartphone, Megaphone, MessageSquareText, Phone, Receipt, PenLine,
} from "lucide-react";
import {
  getCountBotRequestsQueryKey, getCountCargoQueryKey, getCountDeviceRequestsQueryKey, getListCorrectionRequestsQueryKey, getListOnSiteVehiclesQueryKey,
  useCountBotRequests, useCountCargo, useCountDeviceRequests, useListCorrectionRequests, useListOnSiteVehicles,
} from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { useLocalTrips } from "@/lib/offline/hooks";
import { mergeOnSite } from "@/lib/offline/local-trip";
import { t, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { isLeadershipRole, isLeadershipHiddenSection } from "@/lib/leadership";
import { DepartmentsMenu } from "./department-cards";
import { MenuSearch } from "@/components/sb/menu-search";
import { NoticeStrip } from "./notice-strip";
import { OfflineStrip } from "./offline-strip";
import { OwnProfileBlock } from "./profile";

const logo = `${import.meta.env.BASE_URL}images/seabreeze-logo-alpha.png`;

type NavItem = { href: string; label: TKey; icon: typeof List; show: boolean; badge?: number; warn?: boolean };

export function Shell({ children }: { children: ReactNode }) {
  const { can, canAny, tracksTrips, session } = useAuth();
  const leadership = isLeadershipRole(session.user.role);
  const [location] = useLocation();
  const [drawer, setDrawer] = useState(false);

  useEffect(() => setDrawer(false), [location]);

  const canCorr = canAny("corrections.create", "corrections.review");
  const corrParams = { status: "pending" as const, pageSize: 1 };
  const corr = useListCorrectionRequests(corrParams, {
    query: { enabled: canCorr, queryKey: getListCorrectionRequestsQueryKey(corrParams), refetchInterval: liveInterval(30_000) },
  });
  const onSite = useListOnSiteVehicles({
    query: { queryKey: getListOnSiteVehiclesQueryKey(), refetchInterval: liveInterval(30_000), retry: false, enabled: tracksTrips },
  });

  const canDevices = can("devices.review");
  const deviceRequests = useCountDeviceRequests({
    query: { enabled: canDevices, queryKey: getCountDeviceRequestsQueryKey(), refetchInterval: 30_000, retry: false },
  });
  const canBotReq = canAny("bot.requests.view", "bot.requests.decide");
  const botRequests = useCountBotRequests({
    query: { enabled: canBotReq, queryKey: getCountBotRequestsQueryKey(), refetchInterval: liveInterval(5_000), retry: false },
  });
  // Mərkəzi Anbar: the requests that wait for Tərəzi's decision.
  const canCargo = can("cargo.view");
  const cargo = useCountCargo({
    query: { enabled: canCargo, queryKey: getCountCargoQueryKey(), refetchInterval: liveInterval(30_000), retry: false },
  });
  // What was done on this computer and has not reached the server counts at once: a record written here, an exit kept here.
  const trips = useLocalTrips();
  const onSiteCount = useMemo(() =>
    onSite.data || trips.length ? mergeOnSite(onSite.data, onSite.dataUpdatedAt, trips).length : undefined,
  [onSite.data, onSite.dataUpdatedAt, trips]);
  const waiting = trips.filter((x) => x.state !== "applied");

  const canCreate = canAny("records.create.scale", "records.create.other");
  const journalOk = can("journal.view");

  const main: NavItem[] = [
    { href: "/", label: "nav.home", icon: LayoutGrid, show: canAny("dashboard.full", "dashboard.shift") },
    { href: "/daily", label: "nav.daily", icon: CalendarDays, show: canAny("dashboard.full", "hauling.view") },
    { href: "/reports", label: "nav.reports", icon: BarChart3, show: can("dashboard.full") },
    { href: "/records", label: "nav.records", icon: List, show: true },
    { href: "/on-site", label: "nav.onSite", icon: Truck, show: tracksTrips, badge: onSiteCount },
    // Only there while this computer keeps something that is not simply saved.
    { href: "/waiting", label: "nav.waiting", icon: Hourglass, show: tracksTrips && waiting.length > 0, badge: waiting.filter((x) => x.state !== "closed").length || undefined, warn: true },
    { href: "/corrections", label: "nav.corrections", icon: CheckCheck, show: canCorr, badge: corr.data?.pendingCount || undefined, warn: true },
    { href: "/requests", label: "nav.botRequests", icon: MessageSquareText, show: canBotReq || canCargo, badge: ((canBotReq ? botRequests.data?.pending : 0) ?? 0) + ((canCargo ? cargo.data?.pending : 0) ?? 0) || undefined, warn: true },
    { href: "/archive-documents", label: "nav.botArchive", icon: Receipt, show: can("bot.archive.view") && !isLeadershipHiddenSection(session.user.role, "scale", "/archive-documents") },
    { href: "/vehicles", label: "nav.vehicles", icon: Users, show: can("vehicles.view") && !isLeadershipHiddenSection(session.user.role, "scale", "/vehicles") },
    { href: "/catalogs", label: "nav.catalogs", icon: BookOpen, show: can("catalogs.view") },
  ];
  const admin: NavItem[] = [
    { href: "/journal", label: "nav.journal", icon: ScrollText, show: journalOk },
    { href: "/imports", label: "nav.imports", icon: FileUp, show: can("imports.run") },
    { href: "/users", label: "nav.users", icon: UserCog, show: can("users.manage") },
    { href: "/device-requests", label: "nav.deviceRequests", icon: MonitorSmartphone, show: canDevices, badge: deviceRequests.data?.pending || undefined, warn: true },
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
        href={n.href}
        data-testid={`link-nav-${n.href.replace(/\//g, "") || "home"}`}
        className={cn(
          "relative -mx-1 flex h-9 items-center gap-2.5 rounded-md px-3 text-[13px] transition-colors",
          isActive(n.href) && !location.startsWith("/records/new") ? "bg-[#d8e8fc] font-bold text-[#1763c5]" : "font-semibold text-[#526982] hover:bg-[#dfe9f5]",
        )}
      >
        <n.icon size={16} strokeWidth={1.7} />
        <span className="truncate">{t(n.label)}</span>
        {!!n.badge && (
          <span className={cn("ml-auto rounded px-1.5 py-0.5 text-[11.5px] font-semibold", n.warn ? "bg-[#fff0cf] text-[#9b6b14]" : "bg-[#d4e1ef] text-[#30465f]")} data-testid={`badge-nav-${n.href.replace(/\//g, "") || "home"}`}>
            {n.badge}
          </span>
        )}
      </Link>
    );

  const sidebar = (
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
      <aside className="no-print fixed bottom-0 left-0 top-0 z-30 hidden w-[272px] overflow-y-auto border-r border-[#dce5ef] bg-[#eaf0f8] lg:block">{sidebar}</aside>
      {drawer && (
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
      <div className="sb-shell-content lg:ml-[272px]">
        <header className="no-print sticky top-0 z-20 flex h-[54px] items-center justify-between border-b border-[#dde5ef] bg-[#fcfdff]/95 px-4 backdrop-blur sm:px-6">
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
          <MenuSearch items={[...main, ...admin].filter(n => n.show).map(n => ({ href: n.href, label: t(n.label) }))} />
        </header>
        <OfflineStrip />
        <NoticeStrip />
        <main className="print-area px-4 py-5 sm:px-6">{children}</main>
      </div>
    </div>
  );
}
