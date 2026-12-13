import { useBreakpoint } from "@/hooks/use-breakpoint";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useLocation } from "wouter";
import { ChevronDown, ChevronRight, Container, Grid2x2, Lock, Scale, Tractor, Warehouse } from "lucide-react";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useQueryClient } from "@tanstack/react-query";
import { prepareChoices, prepareFirstVisits, startDashboardRead } from "@/lib/department-queries";
import { isLive } from "@/lib/live-updates";
import { canPrepareRead, DEPARTMENT_PREFIX, limitedNetwork } from "@/lib/entry-hint";
import { preloadRoute } from "@/lib/route-page";
import { useAuth } from "@/lib/auth";
import { useDepartment, type Department } from "@/lib/department";
import { t, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { isLeadershipRole } from "@/lib/leadership";
import { SandTruckIcon } from "./sand-truck-icon";

type Card = {
  department: Department;
  label: TKey;
  icon: typeof Scale;
  /** The permission that opens the card; without it the card stays in its place, locked. */
  perm: string;
};

/**
 * The fixed order of the department cards (v2.6 §3): Daşınma → Tərəzi →
 * Mərkəzi Anbar → Nəqliyyat, then the four reserve cells of the eight-cell
 * layout. Mərkəzi Anbar opens for «Anbar müdiri», Admin and Super Admin and is
 * locked for every other role; Tərəzi opens for every role except «Anbar müdiri».
 */
const CARDS: Card[] = [
  { department: "hauling", label: "dept.hauling", icon: Container, perm: "hauling.view" },
  { department: "scale", label: "dept.scale", icon: Scale, perm: "records.view" },
  { department: "warehouse", label: "dept.warehouse", icon: Warehouse, perm: "warehouse.view" },
  { department: "transport", label: "dept.transport", icon: Tractor, perm: "transport.view" },
];

const RESERVE_CELLS = 4;

const departmentPath = (d: Department) => d === "scale" ? "/" : DEPARTMENT_PREFIX[d];

/** Let the current screen finish first. Only an active live connection can
 * keep a prepared first visit current while the user is in another department. */
export function useWarmDepartments(online: boolean) {
  const { session } = useAuth();
  const client = useQueryClient();
  const { department, resume } = useDepartment();
  const permissions = session.permissions;
  useEffect(() => {
    if (!online || !canPrepareRead()) return;
    if (!department && !client.getQueryCache().getAll().find(q => q.meta?.landingChoice)) return;
    if (permissions.includes("myrequests.view") && !permissions.includes("records.view")) return;
    const candidates = CARDS.filter(c => c.department !== department && c.department !== "transport"
      && permissions.includes(c.perm) && !resume(c.department)).map(c => c.department);
    return prepareFirstVisits(client, session, candidates, canPrepareRead, isLive);
  }, [client, department, online, permissions, resume, session]);
  useEffect(() => {
    if (!online || limitedNetwork()) return;
    if (permissions.includes("myrequests.view") && !permissions.includes("records.view")) return;
    const choices = CARDS.filter(c => c.department !== department && permissions.includes(c.perm));
    // Let the browser fetch permitted home code at low priority. Keep module
    // execution staggered below, and leave the data queue independent.
    // The login chooser already prepares dashboard data. Don't compete
    // with that first frame by starting every home download on sign-in.
    if (department && canPrepareRead()) {
      for (const choice of choices) {
        document.dispatchEvent(new CustomEvent("sb:prepare-home", { detail: choice.department }));
      }
    }
    const paths = choices.map(c => departmentPath(c.department));
    let stopped = false;
    let loading = false;
    let timer: number | undefined;
    let idle: number | undefined;
    const run = async () => {
      idle = undefined;
      if (stopped || document.hidden) return;
      loading = true;
      const path = paths.shift();
      if (path) await preloadRoute(path);
      loading = false;
      schedule();
    };
    function schedule() {
      window.clearTimeout(timer);
      if (stopped || !paths.length || loading || idle !== undefined || document.hidden) return;
      timer = window.setTimeout(() => {
        if (window.requestIdleCallback) idle = window.requestIdleCallback(run, { timeout: 1200 });
        else void run();
      }, 100);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [online, department, permissions]);
}

/** Chooses a department and moves to its first page when the current address belongs to another one. */
export function useDepartmentPick() {
  const client = useQueryClient();
  const { can, session } = useAuth();
  const role = session.user.role;
  const { choose, resume, department } = useDepartment();
  const [location, go] = useLocation();
  return useCallback(
    (d: Department) => {
      const outsideScale = Object.values(DEPARTMENT_PREFIX).some(p => location.startsWith(p));
      const saved = d !== department ? resume(d) : undefined;
      const target = saved ?? (d === "scale" && !outsideScale ? location : departmentPath(d));
      const ready = preloadRoute(target.split("?")[0]!);
      if (!saved && d !== department && target === departmentPath(d)) {
        void startDashboardRead(client, d, role, can);
      }
      choose(d, ready, () => {
        if (saved || (d === "scale" ? outsideScale : !location.startsWith(target))) go(target);
      }, target.split("?")[0] === departmentPath(d));
    },
    [choose, location, go, department, resume, client, role, can],
  );
}

type Variant = "window" | "panel" | "inline";
type OpenReason = "hover" | "click";

/**
 * The department cards, shared by the window shown after login and by the
 * «Şöbələr» menu of every sidebar. The only text on a card is the department's
 * name; a card the user may not open keeps its place and is marked by the lock
 * sign alone.
 */
export function DepartmentCards({ variant, onPicked, openedBy = "click" }: {
  variant: Variant; onPicked?: () => void; openedBy?: OpenReason | null;
}) {
  const { can, session } = useAuth();
  const leadership = isLeadershipRole(session.user.role);
  const { department: current, resume } = useDepartment();
  const client = useQueryClient();
  useEffect(() => {
    // The popover stays mounted during its closing animation.
    if (!openedBy || !canPrepareRead()) return;
    const choices = CARDS.filter(c => c.department !== current && !resume(c.department)
      && session.permissions.includes(c.perm)).map(c => c.department);
    const prepare = () => {
      if (!canPrepareRead()) return;
      if (variant !== "window") {
        // A burst of switches can fill all HTTP/1.1 slots with API reads.
        // Start the small permitted home modules while the menu is open,
        // before any new speculative reads. Cached imports do no work.
        for (const choice of choices) void preloadRoute(departmentPath(choice));
        if (client.isFetching() + client.isMutating() > 2) return;
      }
      return prepareChoices(client, session, choices, canPrepareRead);
    };
    // A click, tap or keyboard action is deliberate. A pointer merely crossing
    // the sidebar should not start two database reads.
    if (openedBy === "click") return prepare();
    let stop: (() => void) | undefined;
    const timer = window.setTimeout(() => { stop = prepare(); }, 120);
    return () => { window.clearTimeout(timer); stop?.(); };
  }, [client, current, resume, session, openedBy, variant]);
  const pick = useDepartmentPick();
  /** The window shows square cards in a row; the sidebar menu is a vertical list, one department per line. */
  const list = variant !== "window";
  const leaderList = list && leadership;
  const cell = list ? "min-h-[44px]" : "min-h-[112px]";
  const iconBox = list ? "h-8 w-8" : "h-11 w-11";
  const iconSize = list ? 16 : 22;
  const name = list ? cn("text-[13.5px] font-semibold leading-4", leaderList && "order-first min-w-0 flex-1") : "mt-2.5 text-[13.5px] font-bold leading-4";
  const layout = list ? cn("flex-row gap-3 px-3 text-left", leaderList ? "justify-between" : "justify-start") : "flex-col justify-center px-2 text-center";

  return (
    <ul className={cn("m-0 grid list-none p-0", list ? "grid-cols-1 gap-1.5" : "grid-cols-2 gap-3 sm:grid-cols-4")} data-testid="grid-departments">
      {CARDS.map((c) => {
        const testId = `tile-dept-${c.department}`;
        const Icon = leadership && c.department === "hauling" ? SandTruckIcon : c.icon;
        const label = leaderList ? t("dept.menuLabel", { name: t(c.label) }) : t(c.label);
        if (!can(c.perm)) {
          return (
            <li key={c.department}>
              <div aria-disabled="true" data-locked="true" data-testid={testId} className={cn("relative flex h-full cursor-not-allowed items-center rounded-lg border border-[#dbe4ef] bg-[#f3f6fa] text-[#7d8fa5]", layout, cell)}>
                <Lock size={list ? 12 : 13} role="img" aria-label={t("dept.lockedSign")} className={cn("text-[#6f8298]", leaderList ? "order-1 shrink-0" : list ? "absolute right-3 top-1/2 -translate-y-1/2" : "absolute right-2 top-2")} data-testid={`${testId}-lock`} />
                <span className={cn("flex shrink-0 items-center justify-center rounded-full bg-[#e6ecf4]", iconBox, leaderList && "order-last")}><Icon size={iconSize} strokeWidth={1.6} /></span>
                <span className={name}>{label}</span>
              </div>
            </li>
          );
        }
        const department = c.department;
        const isCurrent = department === current;
        return (
          <li key={department}>
            <button
              type="button"
              onClick={() => { pick(department); onPicked?.(); }}
              data-panel-route={departmentPath(department)}
              aria-current={isCurrent ? "true" : undefined}
              data-testid={testId}
              className={cn(
                "group flex h-full w-full items-center rounded-lg border bg-white transition-[translate,border-color] duration-150",
                "hover:border-[#1e6fd9] hover:shadow-[0_12px_28px_-16px_rgba(30,111,217,.55)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b4d2fa]",
                list ? "" : "hover:-translate-y-0.5",
                isCurrent ? "border-[#1e6fd9] bg-[#f2f7fe]" : "border-[#c6daf3]",
                layout,
                cell,
              )}
            >
              <span className={cn("flex shrink-0 items-center justify-center rounded-full transition-colors group-hover:bg-[#1e6fd9] group-hover:text-white", isCurrent ? "bg-[#1e6fd9] text-white" : "bg-[#e4effe] text-[#1763c5]", iconBox, leaderList && "order-last")}>
                <Icon size={iconSize} strokeWidth={1.7} />
              </span>
              <span className={name}>{label}</span>
            </button>
          </li>
        );
      })}
      {variant === "window" &&
        Array.from({ length: RESERVE_CELLS }, (_, i) => (
          <li key={`reserve-${i}`} data-testid={`tile-dept-empty-${i + 1}`} className={cn("flex items-center justify-center rounded-lg border border-dashed border-[#c9d6e6] bg-[#f7fafd] px-2 text-center", cell)}>
            <span className="text-[13.5px] font-semibold text-[#8a9bb0]" data-testid={`text-dept-soon-${i + 1}`}>{t("dept.soon")}</span>
          </li>
        ))}
    </ul>
  );
}

const itemClass = "relative -mx-1 flex h-9 w-[calc(100%+0.5rem)] items-center gap-2.5 rounded-md px-3 text-left text-[13px] font-semibold text-[#526982] transition-colors hover:bg-[#dfe9f5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b4d2fa]";

/**
 * The «Şöbələr» entry of a sidebar. On a wide screen the cards open in a panel
 * to its right when the pointer comes over it and stay while the pointer
 * travels to them, also diagonally across the menu: the gap between the two
 * belongs to the panel, leaving either only closes it after a short delay, and
 * that delay starts again for as long as the pointer keeps moving from the one
 * towards the other. Enter, Space or a tap open the same panel, Esc or a click
 * elsewhere close it. In the narrow drawer a tap unfolds the cards in place.
 */
export function DepartmentsMenu() {
  const desktop = useBreakpoint("lg");
  const leaderFlyout = useContext(LeadershipFlyoutContext);
  return (
    <div className="mt-auto pb-4 pt-4">
      <div className="border-t border-[#d5e0ed] pt-3">
        {desktop ? (leaderFlyout ? <LeadershipFlyoutTrigger menu={leaderFlyout} /> : <Flyout />) : <Inline />}
      </div>
    </div>
  );
}

const flyoutPanelClass = "relative w-[240px] rounded-xl border-[#d3dfee] bg-[#fcfdff] p-3 text-[#0b1f3a] shadow-[0_24px_60px_-30px_rgba(11,31,58,.45)] before:absolute before:inset-y-0 before:-left-[14px] before:w-[14px] before:content-['']";
const CLOSE_DELAY_MS = 280;
/** Slack around the straight way between the entry and the panel, in px. */
const WAY_SLACK = 6;

type Point = { x: number; y: number };

function inTriangle(p: Point, a: Point, b: Point, c: Point) {
  const side = (u: Point, v: Point) => (p.x - v.x) * (u.y - v.y) - (u.x - v.x) * (p.y - v.y);
  const d = [side(a, b), side(b, c), side(c, a)];
  return !(d.some((x) => x < 0) && d.some((x) => x > 0));
}

/** Is `p` inside the box or anywhere between the box and the point the pointer set off from? */
function onTheWay(p: Point, from: Point, box: DOMRect) {
  const l = box.left - WAY_SLACK;
  const r = box.right + WAY_SLACK;
  const t = box.top - WAY_SLACK;
  const b = box.bottom + WAY_SLACK;
  if (p.x >= l && p.x <= r && p.y >= t && p.y <= b) return true;
  const corners: Point[] = [{ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b }];
  return corners.some((c, i) => inTriangle(p, from, c, corners[(i + 1) % 4]));
}

type AnchorRect = { left: number; top: number; width: number; height: number };
type LeadershipFlyoutControl = {
  open: boolean;
  contentId: string;
  enter: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  leave: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  click: (e: ReactMouseEvent<HTMLButtonElement>) => void;
};

const LeadershipFlyoutContext = createContext<LeadershipFlyoutControl | null>(null);
const LEADER_TRIGGER = "[data-leadership-departments-trigger]";

function visibleLeaderTrigger(): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll<HTMLButtonElement>(LEADER_TRIGGER)).find((el) => el.getClientRects().length > 0);
}

function anchorRect(el: HTMLElement): AnchorRect {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { left, top, width, height };
}

/**
 * The leader's desktop flyout belongs to the department gate, not to a
 * department's replaceable shell. Its portal and anchor survive a department
 * switch (including a lazy page load), so hovering over the open cards never
 * causes a close/reopen animation. Other roles and mobile drawers keep their
 * existing menu behavior.
 */
export function LeadershipDepartmentsFlyoutProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const desktop = useBreakpoint("lg");
  const enabled = desktop && isLeadershipRole(session.user.role);
  const [openedBy, setOpenedBy] = useState<OpenReason | null>(null);
  const open = openedBy !== null;
  const [anchor, setAnchor] = useState<AnchorRect | null>(null);
  const contentId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const pinned = useRef(false);
  const openedByMouse = useRef(false);
  const restoreFocus = useRef(false);
  const timer = useRef<number | null>(null);
  const leftAt = useRef<(Point & { towards: "panel" | "entry" }) | null>(null);

  const cancelClose = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);
  useEffect(() => cancelClose, [cancelClose]);

  const close = useCallback(() => {
    cancelClose();
    pinned.current = false;
    leftAt.current = null;
    setOpenedBy(null);
  }, [cancelClose]);

  const closeSoon = useCallback(() => {
    cancelClose();
    timer.current = window.setTimeout(close, CLOSE_DELAY_MS);
  }, [cancelClose, close]);

  useEffect(() => {
    if (!enabled) close();
  }, [enabled, close]);

  const openAt = (el: HTMLButtonElement, byMouse: boolean, reason: OpenReason) => {
    cancelClose();
    leftAt.current = null;
    restoreFocus.current = false;
    openedByMouse.current = byMouse;
    pinned.current = !byMouse;
    // Do not replace this anchor on a department change. The old shell's
    // button may be absent until the new shell is ready.
    setAnchor(anchorRect(el));
    setOpenedBy(reason);
  };

  const pointerIn = () => {
    cancelClose();
    leftAt.current = null;
    pinned.current = false;
  };

  const pointerOut = (towards: "panel" | "entry") => (e: ReactPointerEvent) => {
    if (e.pointerType !== "mouse" || pinned.current) return;
    leftAt.current = { x: e.clientX, y: e.clientY, towards };
    closeSoon();
  };

  const control: LeadershipFlyoutControl = {
    open,
    contentId,
    enter: (e) => {
      if (e.pointerType !== "mouse") return;
      if (!open) openAt(e.currentTarget, true, "hover");
      else pointerIn();
    },
    leave: pointerOut("panel"),
    click: (e) => {
      if (open) close();
      else {
        const pointerType = (e.nativeEvent as MouseEvent & { pointerType?: string }).pointerType;
        openAt(e.currentTarget, e.detail !== 0 && (!pointerType || pointerType === "mouse"), "click");
      }
    },
  };

  useEffect(() => {
    if (!enabled || !open) return;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || pinned.current) return;
      const target = e.target;
      const entry = visibleLeaderTrigger();
      if (target instanceof Node && (panel.current?.contains(target) || entry?.contains(target))) {
        cancelClose();
        leftAt.current = null;
        return;
      }
      const from = leftAt.current;
      const box = from && (from.towards === "panel" ? panel.current : entry)?.getBoundingClientRect();
      if (from && box && onTheWay({ x: e.clientX, y: e.clientY }, from, box)) {
        closeSoon();
      } else if (timer.current === null) {
        closeSoon();
      }
    };
    const onResize = () => {
      const entry = visibleLeaderTrigger();
      if (entry) setAnchor(anchorRect(entry));
    };
    // The portal is stable even when the old trigger is detached. Tracking
    // document movement also covers leaving during a department's loading screen.
    document.addEventListener("pointermove", onMove);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointermove", onMove);
      window.removeEventListener("resize", onResize);
    };
  }, [enabled, open, cancelClose, closeSoon]);

  const picked = () => {
    // The new department updates the active card through context. Never call
    // close() here: the pointer is still inside this very same portal.
    cancelClose();
    leftAt.current = null;
  };

  return (
    <LeadershipFlyoutContext.Provider value={enabled ? control : null}>
      {children}
      {enabled && anchor && (
        <Popover open={open} onOpenChange={(next) => { if (!next) close(); }}>
          <PopoverAnchor asChild>
            <span aria-hidden="true" style={{ position: "fixed", ...anchor, pointerEvents: "none", visibility: "hidden" }} />
          </PopoverAnchor>
          <PopoverContent
            ref={panel}
            id={contentId}
            side="right"
            align="end"
            sideOffset={14}
            collisionPadding={12}
            aria-label={t("nav.departments")}
            onPointerEnter={(e) => { if (e.pointerType === "mouse") pointerIn(); }}
            onPointerDown={(e) => { if (e.pointerType === "mouse") pointerIn(); }}
            onPointerLeave={pointerOut("entry")}
            onInteractOutside={(e) => {
              if (e.target instanceof Element && e.target.closest(LEADER_TRIGGER)) e.preventDefault();
            }}
            onFocusOutside={(e) => { if (!pinned.current) e.preventDefault(); }}
            onEscapeKeyDown={() => { restoreFocus.current = true; }}
            onOpenAutoFocus={(e) => { if (openedByMouse.current) e.preventDefault(); }}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              if (restoreFocus.current) visibleLeaderTrigger()?.focus();
              restoreFocus.current = false;
            }}
            className={flyoutPanelClass}
            data-testid="panel-departments"
          >
            <DepartmentCards variant="panel" openedBy={openedBy} onPicked={picked} />
          </PopoverContent>
        </Popover>
      )}
    </LeadershipFlyoutContext.Provider>
  );
}

function LeadershipFlyoutTrigger({ menu }: { menu: LeadershipFlyoutControl }) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={menu.open}
      aria-controls={menu.open ? menu.contentId : undefined}
      onPointerEnter={menu.enter}
      onPointerLeave={menu.leave}
      onClick={menu.click}
      className={cn(itemClass, menu.open && "bg-[#dfe9f5] text-[#30465f]")}
      data-testid="button-departments"
      data-leadership-departments-trigger=""
    >
      <Grid2x2 size={16} strokeWidth={1.7} />
      <span className="truncate">{t("nav.departments")}</span>
      <ChevronRight size={14} className="ml-auto text-[#8396ac]" />
    </button>
  );
}

function Flyout() {
  const [openedBy, setOpenedBy] = useState<OpenReason | null>(null);
  const open = openedBy !== null;
  /** Opened by a click or the keyboard: the pointer leaving does not close it. */
  const pinned = useRef(false);
  /** Opened by hovering: focus must stay where the user left it. */
  const hovered = useRef(false);
  const timer = useRef<number | null>(null);
  const entry = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  /** Where the pointer left the entry or the panel, and which of the two it may be heading for. */
  const leftAt = useRef<(Point & { towards: "panel" | "entry" }) | null>(null);

  const cancelClose = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);
  useEffect(() => cancelClose, [cancelClose]);

  const close = useCallback(() => {
    cancelClose();
    pinned.current = false;
    leftAt.current = null;
    setOpenedBy(null);
  }, [cancelClose]);

  const closeSoon = useCallback(() => {
    cancelClose();
    timer.current = window.setTimeout(close, CLOSE_DELAY_MS);
  }, [cancelClose, close]);

  const pointerIn = (e: ReactPointerEvent) => {
    if (e.pointerType !== "mouse") return;
    cancelClose();
    leftAt.current = null;
    if (!open) {
      hovered.current = true;
      setOpenedBy("hover");
    }
  };
  const pointerOut = (towards: "panel" | "entry") => (e: ReactPointerEvent) => {
    if (e.pointerType !== "mouse" || pinned.current) return;
    leftAt.current = { x: e.clientX, y: e.clientY, towards };
    closeSoon();
  };

  // The cards sit higher than the entry, so the natural way to them runs diagonally over the menu, outside both.
  useEffect(() => {
    if (!open) return;
    const onMove = (e: PointerEvent) => {
      const from = leftAt.current;
      if (!from || pinned.current || e.pointerType !== "mouse") return;
      const box = (from.towards === "panel" ? panel.current : entry.current)?.getBoundingClientRect();
      if (box && onTheWay({ x: e.clientX, y: e.clientY }, from, box)) closeSoon();
    };
    document.addEventListener("pointermove", onMove);
    return () => document.removeEventListener("pointermove", onMove);
  }, [open, closeSoon]);

  return (
    <Popover open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <PopoverTrigger asChild>
        <button
          ref={entry}
          type="button"
          onPointerEnter={pointerIn}
          onPointerLeave={pointerOut("panel")}
          onClick={(e) => {
            // The open state is ours: Radix would toggle a panel that hovering has just opened.
            e.preventDefault();
            cancelClose();
            if (open && pinned.current) return close();
            pinned.current = true;
            hovered.current = e.detail !== 0 && open;
            setOpenedBy("click");
          }}
          className={cn(itemClass, open && "bg-[#dfe9f5] text-[#30465f]")}
          data-testid="button-departments"
        >
          <Grid2x2 size={16} strokeWidth={1.7} />
          <span className="truncate">{t("nav.departments")}</span>
          <ChevronRight size={14} className="ml-auto text-[#8396ac]" />
        </button>
      </PopoverTrigger>
      {/* The `before:` strip is exactly as wide as `sideOffset`: it fills the gap between the entry and the panel. */}
      <PopoverContent
        ref={panel}
        side="right"
        align="end"
        sideOffset={14}
        collisionPadding={12}
        aria-label={t("nav.departments")}
        onPointerEnter={pointerIn}
        onPointerLeave={pointerOut("entry")}
        onOpenAutoFocus={(e) => { if (hovered.current) e.preventDefault(); }}
        onCloseAutoFocus={(e) => { if (hovered.current) e.preventDefault(); hovered.current = false; }}
        className={flyoutPanelClass}
        data-testid="panel-departments"
      >
        <DepartmentCards variant="panel" openedBy={openedBy} onPicked={close} />
      </PopoverContent>
    </Popover>
  );
}

function Inline() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) box.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  return (
    <>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} className={cn(itemClass, open && "bg-[#dfe9f5] text-[#30465f]")} data-testid="button-departments">
        <Grid2x2 size={16} strokeWidth={1.7} />
        <span className="truncate">{t("nav.departments")}</span>
        <ChevronDown size={14} className={cn("ml-auto text-[#8396ac] transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div id={id} ref={box} className="pt-2" data-testid="panel-departments">
          <DepartmentCards variant="inline" onPicked={() => setOpen(false)} />
        </div>
      )}
    </>
  );
}
