import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useBreakpoint } from "@/hooks/use-breakpoint";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { t } from "@/i18n";
import { qty } from "./shared";
import { fillGridPage, fillGridPageSize, fillGridRowHeight, type FillGridPoint } from "./point-fill-grid-layout";

const CIRCUMFERENCE = 2 * Math.PI * 24;

function formatShare(share: number): string {
  const percent = share * 100;
  return percent > 0 && percent < 0.05 ? "<0,1%" : `${qty(Math.round(percent * 10) / 10)}%`;
}

export function PointFillGrid({ ranking }: { ranking: readonly FillGridPoint[] }) {
  const desktop = useBreakpoint("lg");
  const body = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState<{ height: number; width: number } | null>(null);
  const [requestedPage, setRequestedPage] = useState(1);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || !desktop) return;
    const measure = () => {
      const height = el.clientHeight, width = el.clientWidth;
      setBounds(previous => previous?.height === height && previous.width === width ? previous : { height, width });
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [desktop]);
  const height = bounds?.height ?? null;
  const width = bounds?.width ?? null;
  const rowHeight = fillGridRowHeight(width);
  const size = desktop ? fillGridPageSize(height, width) : 6;
  const data = fillGridPage(ranking, requestedPage, size);
  // Keep paging within the new result set after live data or filters change.
  useEffect(() => {
    if (requestedPage !== data.page) setRequestedPage(data.page);
  }, [requestedPage, data.page]);
  const rows = Math.max(1, Math.ceil(data.items.length / 2));
  const dense = desktop && height !== null && (height - (rows - 1) * 2) / rows < 36;
  return (
    <div className="sb-point-fill-grid" data-dense={dense} data-testid="point-fill-grid" style={{ "--fill-grid-rows": Math.min(5, Math.max(1, Math.ceil(data.count / 2))) } as CSSProperties}>
      <div className="sb-point-fill-grid-body" ref={body}>
        <div className="sb-point-fill-items" style={{ gridTemplateRows: `repeat(${rows}, ${rowHeight}px)` }} data-testid="point-fill-grid-items">
          {data.items.map(p => {
            const percent = formatShare(p.share);
            const amount = `${qty(p.volume)} m³`;
            const label = `${p.name} · ${amount} · ${percent}`;
            return (
              <div key={p.key} className="sb-point-fill-item" data-testid={`fill-grid-item-${p.key}`} title={label} aria-label={label}>
                <svg viewBox="0 0 58 58" className="sb-point-fill-ring" aria-hidden="true">
                  <circle cx="29" cy="29" r="24" fill="none" stroke="#e1e9f3" strokeWidth="5" />
                  <circle cx="29" cy="29" r="24" fill="none" stroke="#2165b5" strokeWidth="5" strokeDasharray={`${CIRCUMFERENCE * p.share} ${CIRCUMFERENCE}`} transform="rotate(-90 29 29)" strokeLinecap={p.share >= .02 ? "round" : "butt"} />
                  <text x="29" y="33" textAnchor="middle" fontSize={percent.length > 5 ? "10.5" : "13"} fontWeight="700" fill="#1763c5">{percent}</text>
                </svg>
                <div className="min-w-0 flex-1">
                  <div className="sb-point-fill-name">{p.name}</div>
                  <div className="sb-point-fill-amount">{amount}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="sb-point-fill-footer">
        <div className="flex min-w-0 flex-1 items-baseline justify-between gap-1">
          <span className="shrink-0 text-[10.5px] text-[#60758e]">{t("hl.sh.analyticsFillTotal")}</span>
          <b className="break-all text-[13px] leading-tight text-[#1763c5]" data-testid="fill-grid-total">{qty(data.total)} m³</b>
        </div>
        {data.pages > 1 && (
          <div className="flex shrink-0 items-center gap-1 text-[10.5px] text-[#60758e]" data-testid="fill-grid-pager">
            <button type="button" className="sb-point-fill-page-button" aria-label={t("common.prev")} disabled={data.page <= 1} onClick={() => setRequestedPage(data.page - 1)} data-testid="fill-grid-prev"><ChevronLeft size={12} /></button>
            <span title={t("common.page", { page: data.page, pages: data.pages })}>{data.page}/{data.pages}</span>
            <button type="button" className="sb-point-fill-page-button" aria-label={t("common.next")} disabled={data.page >= data.pages} onClick={() => setRequestedPage(data.page + 1)} data-testid="fill-grid-next"><ChevronRight size={12} /></button>
          </div>
        )}
      </div>
    </div>
  );
}
