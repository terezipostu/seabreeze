import logo from "@/assets/seabreeze-logo-alpha.png";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Maximize2, WifiOff } from "lucide-react";
import {
  getGetMeQueryKey, getGetTvBoardQueryKey, useGetTvBoard,
  type TvBoard, type TvHauling, type TvScale, type ReportScopeParameter,
} from "@workspace/api-client-react";
import { useOffline } from "@/lib/offline/hooks";
import { apiStatus, fmtNum, fmtTon } from "@/lib/format";
import type { TvOrigin } from "@/lib/tv";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { fmtD, qty, totalsText, unitName } from "@/dasinma/shared";

/** How long one page stays before the next one takes its place. */
const PAGE_MS = 12_000;
/** How often the figures are asked for again, also while the window is not in front. */
const REFRESH_MS = 60_000;
/** The pointer and the controls go out of sight once the mouse has been still for this long. */
const IDLE_MS = 4_000;

/** dd.mm of a day — the year stands in the title of the «today» page. */
const shortDay = (ymd: string): string => `${ymd.slice(8, 10)}.${ymd.slice(5, 7)}`;

function Tile({ label, value, unit, size = "l", accent, testId }: { label: string; value: string; unit?: string; size?: "l" | "m" | "s"; accent?: boolean; testId: string }) {
  return (
    <div className="sb-tv-tile" data-testid={testId}>
      <div className="sb-tv-label">{label}</div>
      <div className="sb-tv-value" data-size={size}>
        <span className={cn(accent && "text-[#8cc0ff]")}>{value}</span>
        {unit && <span className="sb-tv-unit">{unit}</span>}
      </div>
    </div>
  );
}

/** Today at the weighbridge: three counts, and the three kinds of weight — each in a tile of its own, never one sum. */
function ScaleToday({ scale }: { scale: TvScale }) {
  const ton = t("common.ton");
  return (
    <div className="flex h-full flex-col gap-[2vmin]">
      <div className="grid min-h-0 flex-1 grid-cols-3 gap-[2vmin]">
        <Tile label={t("tv.entries")} value={fmtNum(scale.entries)} accent testId="tv-entries" />
        <Tile label={t("tv.exits")} value={fmtNum(scale.exits)} testId="tv-exits" />
        <Tile label={t("tv.onSite")} value={fmtNum(scale.vehiclesOnSite)} testId="tv-onsite" />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-3 gap-[2vmin] portrait:flex-[3] portrait:grid-cols-1">
        <Tile label={t("tv.scaleWeight")} value={fmtTon(scale.scaleKg)} unit={ton} size="m" testId="tv-scale-weight" />
        <Tile label={t("tv.documentWeight")} value={fmtTon(scale.documentKg)} unit={ton} size="m" testId="tv-document-weight" />
        <Tile label={t("tv.historicalWeight")} value={fmtTon(scale.historicalKg)} unit={ton} size="m" testId="tv-historical-weight" />
      </div>
    </div>
  );
}

function ScaleWeek({ scale, today }: { scale: TvScale; today: string }) {
  const ton = t("common.ton");
  const weight = (label: string) => <>{label}<span className="block opacity-75">{ton}</span></>;
  return (
    <table className="sb-tv-table" data-testid="tv-scale-week">
      <thead>
        <tr>
          <th>{t("tv.day")}</th>
          <th>{t("tv.entries")}</th>
          <th>{t("tv.exits")}</th>
          <th>{weight(t("tv.scaleWeight"))}</th>
          <th>{weight(t("tv.documentWeight"))}</th>
          <th>{weight(t("tv.historicalWeight"))}</th>
        </tr>
      </thead>
      <tbody>
        {scale.last7Days.map((day) => (
          <tr key={day.date} data-today={day.date === today}>
            <td>{shortDay(day.date)}</td>
            <td>{fmtNum(day.entries)}</td>
            <td>{fmtNum(day.exits)}</td>
            <td>{fmtTon(day.scaleKg)}</td>
            <td>{fmtTon(day.documentKg)}</td>
            <td>{fmtTon(day.historicalKg)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Today in Daşınma: trips, vehicles, and the quantity of every unit in a tile of its own. */
function HaulingToday({ hauling }: { hauling: TvHauling }) {
  const totals = hauling.totals;
  const many = totals.length > 3;
  return (
    <div className="flex h-full flex-col gap-[2vmin]">
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-[2vmin]">
        <Tile label={t("tv.trips")} value={fmtNum(hauling.trips)} accent testId="tv-trips" />
        <Tile label={t("tv.vehicles")} value={fmtNum(hauling.vehicles)} testId="tv-vehicles" />
      </div>
      <div className={cn("grid min-h-0 flex-1 gap-[2vmin] portrait:grid-cols-1", totals.length === 2 && "grid-cols-2", totals.length > 2 && "grid-cols-3")}>
        {/* A day without a trip still shows its quantity — as 0. */}
        {!totals.length && <Tile label={t("tv.quantity")} value="0" size="m" testId="tv-quantity-0" />}
        {totals.map((x, i) => (
          <Tile key={x.unit ?? ""} label={t("tv.quantity")} value={qty(x.quantity)} unit={unitName(x.unit)} size={many ? "s" : "m"} testId={`tv-quantity-${i}`} />
        ))}
      </div>
    </div>
  );
}

function HaulingWeek({ hauling, today }: { hauling: TvHauling; today: string }) {
  return (
    <table className="sb-tv-table" data-testid="tv-hauling-week">
      <thead>
        <tr>
          <th>{t("tv.day")}</th>
          <th>{t("tv.trips")}</th>
          <th>{t("tv.quantity")}</th>
        </tr>
      </thead>
      <tbody>
        {hauling.last7Days.map((day) => (
          <tr key={day.date} data-today={day.date === today}>
            <td>{shortDay(day.date)}</td>
            <td>{fmtNum(day.trips)}</td>
            <td data-wrap="true">{day.totals.length ? totalsText(day.totals) : "0"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type TvPage = { id: string; title: string; body: ReactNode };

/** Rotate today and the week for the active department, even on a legacy response. */
function pagesOf(board: TvBoard, scope: ReportScopeParameter): TvPage[] {
  const today = t("tv.today", { date: fmtD(board.date) });
  const week = t("tv.week");
  const pages: TvPage[] = [];
  if (scope === "scale" && board.scale) {
    pages.push({ id: "scale-today", title: `${t("dept.scale")} · ${today}`, body: <ScaleToday scale={board.scale} /> });
    pages.push({ id: "scale-week", title: `${t("dept.scale")} · ${week}`, body: <ScaleWeek scale={board.scale} today={board.date} /> });
  }
  if (scope === "hauling" && board.hauling) {
    pages.push({ id: "hauling-today", title: `${t("dept.hauling")} · ${today}`, body: <HaulingToday hauling={board.hauling} /> });
    pages.push({ id: "hauling-week", title: `${t("dept.hauling")} · ${week}`, body: <HaulingWeek hauling={board.hauling} today={board.date} /> });
  }
  return pages;
}

/** Keeps the display awake while the screen is shown; a browser that cannot do it is left alone. */
function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const acquire = async () => {
      if (document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (gone) void next.release().catch(() => undefined);
        else lock = next;
      } catch {
        /* refused (battery saver, no permission) — the screen works without it */
      }
    };
    void acquire();
    // The browser drops the lock whenever the page is hidden; it is taken again when the page is back.
    const onVisible = () => void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, []);
}

/** True once the mouse has not moved for `ms`. */
function useStillPointer(ms: number): boolean {
  const [still, setStill] = useState(false);
  useEffect(() => {
    let last: string | null = null;
    let id = window.setTimeout(() => setStill(true), ms);
    const onMove = (e: MouseEvent) => {
      // A browser also reports a «move» when the page changes under a pointer that stands still.
      const at = `${e.screenX}:${e.screenY}`;
      if (at === last) return;
      last = at;
      setStill(false);
      window.clearTimeout(id);
      id = window.setTimeout(() => setStill(true), ms);
    };
    window.addEventListener("mousemove", onMove);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("mousemove", onMove);
    };
  }, [ms]);
  return still;
}

/**
 * «TV ekranı» — the main figures of the day for a screen on the wall: no menu,
 * type that scales with the screen, a few pages that take turns.
 *
 * The figures are asked for again in the background and the last ones stay on
 * the screen while the server cannot be reached. Nothing here tells the time:
 * no clock, no «yeniləndi», no «canlı» — only the day the figures are of.
 *
 * Esc, a click or a touch leads back to the panel; so does leaving full screen.
 */
export default function Tv({ scope }: { scope: ReportScopeParameter }) {
  const [, go] = useLocation();
  const qc = useQueryClient();
  const { online } = useOffline();
  const q = useGetTvBoard({ scope }, {
    query: { queryKey: getGetTvBoardQueryKey({ scope }), refetchInterval: REFRESH_MS, refetchIntervalInBackground: false, refetchOnWindowFocus: true, retry: false },
  });

  // A session that ended, or a right that was taken away: the account is asked about again, and the sign-in or the panel takes over.
  const status = q.isError ? apiStatus(q.error) : undefined;
  const refused = status === 401 || status === 403;
  useEffect(() => {
    if (refused) void qc.invalidateQueries({ queryKey: getGetMeQueryKey() });
  }, [refused, qc]);

  useWakeLock();
  const still = useStillPointer(IDLE_MS);

  const leaving = useRef(false);
  const exit = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    const origin = window.history.state as Partial<TvOrigin> | null;
    // Opened from a screen of the panel — back to that screen; opened by its own address — to the panel.
    if (typeof origin?.from === "string") window.history.back();
    else go(scope === "hauling" ? "/dasinma" : "/", { replace: true });
  }, [go, scope]);

  const [full, setFull] = useState(() => !!document.fullscreenElement);
  useEffect(() => {
    let was = !!document.fullscreenElement;
    const onChange = () => {
      const now = !!document.fullscreenElement;
      setFull(now);
      // Esc in full screen never reaches the page — the browser only leaves full screen.
      if (was && !now) exit();
      was = now;
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [exit]);

  const board = q.data;
  const pages = board ? pagesOf(board, scope) : [];
  const count = pages.length;
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (count < 2) return;
    let timer: number | undefined;
    const visibility = () => {
      window.clearInterval(timer);
      if (!document.hidden) timer = window.setInterval(() => setTurn(n => n + 1), PAGE_MS);
    };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [count]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") exit();
      else if (e.key === "ArrowRight") setTurn((n) => n + 1);
      else if (e.key === "ArrowLeft") setTurn((n) => n + Math.max(count, 1) - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exit, count]);

  const index = count ? turn % count : 0;
  const page = pages[index];
  const unreachable = !online || (q.isError && !refused);
  const canFullscreen = !full && document.fullscreenEnabled;

  return (
    <div className="sb-tv" data-still={still} onClick={exit} data-testid="screen-tv">
      <header className="flex shrink-0 items-center gap-[2.4vmin]">
        <div className="shrink-0 rounded-[1.2vmin] bg-[#f3f7fc] px-[1.6vmin] py-[1vmin]">
          <img src={logo} alt={t("app.company")} className="block h-[6vmin] min-h-[26px] w-auto" />
        </div>
        <h1 className="sb-tv-title min-w-0" data-testid="text-tv-title">{page?.title ?? t("tv.title")}</h1>
      </header>

      <main className="min-h-0 flex-1">
        {page ? (
          <div key={page.id} className="sb-enter h-full" data-testid={`tv-page-${page.id}`}>{page.body}</div>
        ) : (
          <div className="flex h-full items-center justify-center text-center">
            <p className="sb-tv-label max-w-[80vw]" data-testid="text-tv-waiting">
              {unreachable ? t("tv.noConnectionEmpty") : board ? t("hl.noData") : t("app.loading")}
            </p>
          </div>
        )}
      </main>

      <footer className="flex shrink-0 items-center gap-[2vmin]">
        <div className="flex min-w-0 flex-1 items-center">
          {unreachable && !!page && (
            <span className="sb-tv-note flex items-center gap-[1vmin]" role="status" data-testid="text-tv-no-connection">
              <WifiOff className="h-[1.2em] w-[1.2em] shrink-0" strokeWidth={1.8} />
              {t("tv.noConnection")}
            </span>
          )}
        </div>
        {count > 1 && (
          <div className="flex shrink-0 items-center gap-[1.2vmin]" aria-hidden data-testid="tv-dots">
            {pages.map((p, i) => (
              <span key={p.id} className={cn("h-[1.3vmin] min-h-[6px] w-[1.3vmin] min-w-[6px] rounded-full transition-colors", i === index ? "bg-[#8cc0ff]" : "bg-[#2b4a75]")} />
            ))}
          </div>
        )}
        {/* Shown while the mouse moves; a screen nobody touches carries neither a button nor a pointer. */}
        <div className={cn("flex min-w-0 flex-1 items-center justify-end gap-[1.6vmin] transition-opacity duration-300", still && "pointer-events-none opacity-0")} data-testid="tv-controls">
          <span className="sb-tv-note hidden text-right sm:inline">{t("tv.exitHint")}</span>
          {canFullscreen && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void document.documentElement.requestFullscreen().catch(() => undefined);
              }}
              className="sb-tv-note flex shrink-0 items-center gap-[.9vmin] rounded-[1vmin] border border-[#2f4f7c] bg-[#14335c] px-[1.6vmin] py-[.9vmin] font-semibold !text-[#e6f0fc] hover:bg-[#1a3f70]"
              data-testid="button-tv-fullscreen"
            >
              <Maximize2 className="h-[1.1em] w-[1.1em]" strokeWidth={1.9} />
              {t("tv.fullscreen")}
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
