import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetCurrentNoticeQueryKey, getListNoticesQueryKey, useGetCurrentNotice } from "@workspace/api-client-react";
import { fmtDT } from "@/lib/format";
import { serverNowMs, stripViewAt, timerDelayMs } from "@/lib/notice";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

const logo = `${import.meta.env.BASE_URL}images/seabreeze-logo-alpha.png`;

/** How often the server is asked whether a notice was sent, withdrawn or ended by hand. */
const ASK_EVERY_MS = 30_000;

/**
 * The strip of the improvement works: before they begin it tells when they
 * start, while they are under way it carries the apology. It stands in the
 * page flow — on the sign-in page, in the department window and under the
 * header of every department — so it covers neither a button nor the menu,
 * and it goes away by itself when the works end, are ended by hand or the
 * notice is withdrawn.
 *
 * Between two answers of the server the strip moves on by the server's clock
 * (see `lib/notice`): the announcement turns into the apology at the start and
 * disappears at the end without the page being reloaded, also while the
 * server cannot be reached.
 */
export function NoticeStrip({ className }: { className?: string }) {
  const qc = useQueryClient();
  const q = useGetCurrentNotice({
    query: { queryKey: getGetCurrentNoticeQueryKey(), refetchInterval: ASK_EVERY_MS, refetchOnWindowFocus: true, retry: false },
  });
  const data = q.data;
  const receivedAt = q.dataUpdatedAt;
  const refetch = q.refetch;
  /** Raised each time the timer fires, so the strip looks at the clock again. */
  const [look, setLook] = useState(0);

  const view = data ? stripViewAt(data.notice, serverNowMs(data.serverTime, receivedAt, Date.now())) : null;
  const nextChangeMs = view?.nextChangeMs ?? null;
  const serverTime = data?.serverTime ?? null;

  useEffect(() => {
    if (nextChangeMs === null || serverTime === null) return;
    const delay = timerDelayMs(nextChangeMs, serverNowMs(serverTime, receivedAt, Date.now()));
    const id = window.setTimeout(() => {
      setLook((n) => n + 1);
      // The works may have been moved or ended meanwhile; the server has the last word.
      void refetch();
      // «Bildirişlər» shows the same stage on its card: where that screen is open it follows the strip
      // at once instead of at its next look. Nobody else keeps the list, so nothing is asked for them.
      void qc.invalidateQueries({ queryKey: getListNoticesQueryKey() });
    }, delay);
    return () => window.clearTimeout(id);
  }, [nextChangeMs, serverTime, receivedAt, refetch, look, qc]);

  // The strip opens smoothly only when it appears on a screen that is already open; a screen that
  // is opened while a notice is on shows it at once, so moving between screens does not shake the page.
  const shown = view !== null;
  const before = useRef<boolean | null>(null);
  const [entering, setEntering] = useState(false);
  useLayoutEffect(() => {
    if (!shown) setEntering(false);
    else if (before.current === false) setEntering(true);
    before.current = shown;
  }, [shown]);

  if (!view) return null;

  return (
    <div className={cn("sb-notice-wrap no-print", className)} data-entering={entering}>
      <div
        className={cn(
          "sb-notice flex items-center gap-3 border-b px-4 py-2 sm:px-6",
          view.phase === "active" ? "border-[#c9dcf5] bg-[#e7f0fd] text-[#0b1f3a]" : "border-[#d5e2f3] bg-[#f1f6fd] text-[#16365f]",
        )}
        role="status"
        data-testid="strip-notice"
        data-phase={view.phase}
      >
        <img src={logo} alt={t("app.company")} width={720} height={226} className="h-5 w-auto shrink-0 sm:h-6" draggable={false} />
        <span className="min-w-0 flex-1 text-[13px] font-semibold leading-[1.45]" data-testid="text-notice">
          {view.phase === "active" ? t("strip.active") : t("strip.announced", { at: fmtDT(view.startsAt) })}
        </span>
      </div>
    </div>
  );
}
