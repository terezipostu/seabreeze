import { useBreakpoint } from "@/hooks/use-breakpoint";
import { isLive } from "@/lib/live-updates";
import { MenuSearch } from "@/components/sb/menu-search";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  BarChart3, BookOpen, CalendarDays, Clock3, FileClock, FileUp, GitCompareArrows, LayoutGrid, ListOrdered, Menu, PieChart, Receipt, X,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch, getRequestHaulingRefreshMutationOptions } from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { DepartmentsMenu } from "@/components/sb/department-cards";
import { NoticeStrip } from "@/components/sb/notice-strip";
import { OwnProfileBlock } from "@/components/sb/profile";
import { t, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { refreshOnOpen, remainingChecks } from "./open-refresh";
import { BASE, isHaulingLeadership } from "./shared";
import { isLeadershipHiddenSection } from "@/lib/leadership";

const logo = `${import.meta.env.BASE_URL}images/seabreeze-logo-alpha.png`;

type NavItem = { href: string; label: TKey; icon: typeof LayoutGrid; manage?: boolean };
type NavGroup = { title: TKey; items: NavItem[] };
const REVIEWS = `${BASE}/yoxlama`;

export const NAV: NavGroup[] = [
  {
    title: "hl.group.ops",
    items: [
      { href: BASE, label: "hl.nav.home", icon: LayoutGrid },
      { href: `${BASE}/cekler`, label: "hl.nav.receipts", icon: Receipt },
      { href: `${BASE}/novbeler`, label: "hl.nav.shifts", icon: Clock3 },
    ],
  },
  {
    title: "hl.group.reports",
    items: [
      { href: `${BASE}/hesabatlar`, label: "hl.nav.overview", icon: BarChart3 },
      { href: `${BASE}/hesabatlar/detalli`, label: "hl.nav.detail", icon: BookOpen },
      // One day of both departments on one screen — the same screen Tərəzi opens from its own menu.
      { href: `${BASE}/gundelik-icmal`, label: "hl.nav.daily", icon: CalendarDays },
    ],
  },
  {
    // Contractor «Daşıntı» Excel reports — uploaded files, independent of the unloading data above.
    title: "hl.group.contractors",
    items: [
      { href: `${BASE}/podratci`, label: "hl.nav.crSummary", icon: PieChart },
      { href: `${BASE}/podratci/setirler`, label: "hl.nav.crRows", icon: ListOrdered },
      { href: `${BASE}/podratci/idxal`, label: "hl.nav.crImport", icon: FileUp, manage: true },
    ],
  },
  {
    // Bringing the three sources of one haul together: historical workbooks and the rows that wait for a decision.
    title: "hl.group.sources",
    items: [
      { href: `${BASE}/tarixi-idxal`, label: "hl.nav.history", icon: FileClock, manage: true },
      { href: REVIEWS, label: "hl.nav.reviews", icon: GitCompareArrows, manage: true },
    ],
  },
];

// Only mounted inside a visible, permitted menu item.
function ReviewBadge() {
  // How many rows wait on «Yoxlama» — asked only by those who can decide.
  const waiting = useQuery({
    queryKey: ["/api/hauling/match-reviews/count"] as const,
    meta: { departmentBadge: true },
    queryFn: ({ queryKey, signal }) => customFetch<{ total: number }>(queryKey[0], { signal, responseType: "json" }),
    staleTime: 30_000,
  }).data?.total ?? 0;
  return waiting > 0 ? <span className="ml-auto rounded bg-[#fff3db] px-1.5 py-0.5 text-[10.5px] font-bold text-[#8a5f12]" data-testid="badge-reviews">{waiting}</span> : null;
}

/**
 * Shell of the Daşınma section: same layout language as the weighbridge
 * panel — plain logo with the signed-in user's profile under it, grouped left
 * nav, the «Şöbələr» entry at the bottom. The header carries no clock and no
 * sign of when the data was read.
 *
 * Opening the department asks the server once to read the unloading data in
 * the background (the server decides whether it is time); the lists are asked
 * again a little later so that what arrived shows without a reload.
 */
export function HaulingShell({ children }: { children: ReactNode }) {
  const { can, session } = useAuth();
  const leadership = isHaulingLeadership(session.user.role);
  const [location] = useLocation();
  const compactShifts = leadership && (location === `${BASE}/novbeler` || location === `${BASE}/novbeler/`);
  const desktop = useBreakpoint("lg");
  const [drawer, setDrawer] = useState(false);

  useEffect(() => setDrawer(false), [location, desktop]);

  const qc = useQueryClient();
  // The auth provider remounts this tree on account changes. Rechecking
  // the same account while this screen is open is not a new opening.
  const opening = useRef(session);
  useEffect(() => {
    let active = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const reload = () =>
      !isLive() && !document.hidden && void qc.invalidateQueries({
        predicate: (q) => typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith("/api/hauling/") && !q.queryKey[0].startsWith("/api/hauling/contractor-reports"),
      });
    // No UI observes the result of this background request. Keep mutation
    // error reporting without rerendering the shell on pending/success.
    void refreshOnOpen(opening.current, () => {
      const options = getRequestHaulingRefreshMutationOptions({ mutation: { meta: { backgroundRefresh: true } } });
      return qc.getMutationCache().build(qc, options).execute(undefined);
    }).then(confirmed => {
      if (!active || confirmed === null) return;
      for (const delay of remainingChecks(confirmed)) timers.push(setTimeout(reload, delay));
    });
    return () => {
      active = false;
      timers.forEach(clearTimeout);
    };
  }, [qc]);

  const manage = can("hauling.manage");
  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((i) => (!i.manage || manage) && (!leadership || (i.href !== `${BASE}/cekler` && i.href !== `${BASE}/hesabatlar`)) && !isLeadershipHiddenSection(session.user.role, "hauling", i.href)) })).filter((g) => g.items.length);
  const all = groups.flatMap((g) => g.items);
  const isActive = (href: string) => (href === BASE ? location === BASE || location === `${BASE}/` : location === href || location.startsWith(href + "/"));
  // Longest matching prefix wins (hesabatlar vs hesabatlar/detalli).
  const current = all.filter((n) => isActive(n.href)).sort((a, b) => b.href.length - a.href.length)[0];
  const currentGroup = groups.find((g) => g.items.includes(current!));
  const navLabel = (item: NavItem) => t(leadership && item.href === `${BASE}/novbeler` ? "hl.nav.pointShifts" : item.label);

  const sidebar = (desktop || drawer) && (
    <div className="flex h-full flex-col px-4 pt-5">
      <Link href={BASE} className="block px-1" data-testid="link-logo" aria-label={t("app.company")}>
        <img src={logo} alt={t("app.company")} width={720} height={226} className="w-full" />
      </Link>
      <OwnProfileBlock className="mt-4" />
      <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#d5e0ed] pt-4">
        <span className="text-[11.5px] font-bold uppercase tracking-[1.2px] text-[#4a607a]">{t(leadership ? "hl.leaderName" : "hl.name")}</span>
      </div>
      {leadership && <div className="hidden lg:flex justify-end mt-2"><MenuSearch compact items={all.map(n => ({ href: n.href, label: navLabel(n) }))} /></div>}
      {/* On a wide screen only the links scroll; the logo, the profile and «Şöbələr» stay in view. */}
      <div className="sb-nav-scroll">
        {groups.map((g) => (
          <div key={g.title} className="mt-4">
            <div className="sb-label mb-1 px-2 text-[10px] font-bold uppercase tracking-[1.1px] text-[#7a8da4]">{t(g.title)}</div>
            <nav className="space-y-0.5">
              {g.items.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  data-testid={`link-nav-${n.href.replace(BASE, "").replace(/^\//, "").replace(/\//g, "-") || "home"}`}
                  className={cn(
                    "relative -mx-1 flex h-9 items-center gap-2.5 rounded-md px-3 text-[13px] transition-colors",
                    current?.href === n.href ? "bg-[#d8e8fc] font-bold text-[#1763c5]" : "font-semibold text-[#526982] hover:bg-[#dfe9f5]",
                  )}
                >
                  <n.icon size={16} strokeWidth={1.7} />
                  <span className="truncate">{navLabel(n)}</span>
                  {n.href === REVIEWS && <ReviewBadge />}
                </Link>
              ))}
            </nav>
          </div>
        ))}
      </div>
      <DepartmentsMenu />
    </div>
  );

  return (
    <div className="min-h-[100dvh] bg-[#F3F7FC] text-[#0B1F3A]">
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
      <div className={cn("sb-shell-content lg:ml-[272px]", compactShifts && "sb-point-shifts-shell")}>
        <header className={cn("no-print sticky top-0 z-20 flex h-[54px] items-center justify-between border-b border-[#dde5ef] bg-[#fcfdff]/95 px-4 backdrop-blur sm:px-6", leadership && "lg:hidden")}>
          <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
            <button className="-ml-1 mr-1 rounded p-1.5 text-[#30465f] hover:bg-[#eaf2fc] lg:hidden" onClick={() => setDrawer(true)} aria-label={t("nav.menu")} data-testid="button-open-drawer">
              <Menu size={18} />
            </button>
            <img src={logo} alt={t("app.company")} className="mr-1 h-6 w-auto lg:hidden" />
            {!leadership && <>
              <span className="hidden text-[#7a8b9e] lg:inline">{t("hl.name")}</span>
              {currentGroup && <span className="hidden text-[#b1bfcd] lg:inline">/</span>}
              {currentGroup && <span className="hidden text-[#7a8b9e] lg:inline">{t(currentGroup.title)}</span>}
              {current && <span className="hidden text-[#b1bfcd] lg:inline">/</span>}
              <b className="truncate" data-testid="text-breadcrumb">{current ? navLabel(current) : ""}</b>
            </>}
          </div>
          <MenuSearch items={all.map(n => ({ href: n.href, label: navLabel(n) }))} />
        </header>
        <NoticeStrip />
        <main className={cn("print-area px-4 py-5 sm:px-6", compactShifts && "sb-point-shifts-main")}>{children}</main>
      </div>
    </div>
  );
}
