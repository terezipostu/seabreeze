import { t } from "@/i18n";
import { cn } from "@/lib/utils";

export function SkeletonRows({ rows = 6, className = "" }: { rows?: number; className?: string }) {
  return (
    <div className={cn("sb-skeleton p-4", className)} data-testid="state-loading" role="status" aria-label={t("app.loading")}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden="true" className="grid h-9 grid-cols-[1fr_2fr_1fr] items-center gap-5 border-b border-[#edf2f7] last:border-0 sm:grid-cols-[1fr_2fr_2fr_1fr]">
          <div className="h-3 w-3/4 rounded bg-[#e8eef6]" />
          <div className={cn("h-3 rounded bg-[#e8eef6]", i % 2 ? "w-4/5" : "w-2/3")} />
          <div className="hidden h-3 w-3/5 rounded bg-[#e8eef6] sm:block" />
          <div className="h-3 w-2/3 justify-self-end rounded bg-[#e8eef6]" />
        </div>
      ))}
    </div>
  );
}

/** No imports from page modules here. The fallback stays in the small route shell. */
export function RouteSkeleton({ path }: { path?: string }) {
  const entry = path === "/records/new" || path === "/records/:id";
  const overview = path === "/" || path?.endsWith("/hesabatlar") || path === "/reports";
  return (
    <div className="sb-route-loading space-y-3" data-testid="page-loading" role="status" aria-label={t("app.loading")}>
      <div aria-hidden="true" className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <div className="h-8 w-44 max-w-full rounded bg-[#dee7f2]" />
          <div className="h-3 w-56 max-w-full rounded bg-[#e6edf6]" />
        </div>
        <div className="h-8 w-28 rounded-md bg-[#dee7f2]" />
      </div>
      <div className="sb-card flex flex-wrap gap-3 p-3" aria-hidden="true">
        <div className="h-8 w-1/3 rounded bg-[#e8eef6]" />
        <div className="h-8 w-1/4 rounded bg-[#e8eef6]" />
        <div className="h-8 w-1/5 rounded bg-[#e8eef6]" />
      </div>
      {entry ? (
        <div className="sb-skeleton grid gap-3 xl:grid-cols-[minmax(0,1fr)_300px]" aria-hidden="true">
          <div className="space-y-3">
            {[6,3,3].map((count, section) => (
              <div key={section} className="sb-card p-3">
                <div className="mb-5 h-4 w-36 rounded bg-[#dee7f2]" />
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {Array.from({ length: count }, (_, i) => (
                    <div key={i}><div className="mb-2 h-3 w-20 rounded bg-[#e8eef6]" /><div className="h-[33px] rounded border border-[#e8eef6]" /></div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="sb-card h-[300px] p-4">
            <div className="mb-5 h-5 w-32 rounded bg-[#dee7f2]" />
            {[0,1,2].map(i => <div key={i} className="mb-4 h-12 rounded bg-[#e8eef6]" />)}
          </div>
        </div>
      ) : (
        <>
          {overview && <MetricSkeleton />}
          <div className="sb-card" aria-hidden="true">
            <div className="h-10 rounded-t-lg bg-[#e8eef6]" />
            <SkeletonRows rows={overview ? 5 : 10} />
          </div>
        </>
      )}
    </div>
  );
}

export function MetricSkeleton() {
  return (
    <div aria-hidden="true" className="sb-card grid grid-cols-2 xl:grid-cols-4">
      {[0, 1, 2, 3].map(n => (
        <div className="space-y-3 p-4" key={n}>
          <div className="h-4 w-3/4 rounded bg-[#e8eef6]" />
          <div className="h-9 w-1/2 rounded bg-[#dee7f2]" />
          <div className="h-3 w-2/3 rounded bg-[#e8eef6]" />
        </div>
      ))}
    </div>
  );
}
