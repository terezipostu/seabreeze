import { t } from "@/i18n";

// Show a small status only while the previous filter's rows remain visible.
// Position it outside normal flow, including when the pager is below the fold.
export function ListRefresh({ pending }: { pending: boolean }) {
  if (!pending) return null;
  return (
    <span role="status" className="no-print pointer-events-none fixed right-4 top-16 z-20 rounded-md border border-[#b9d3f3] bg-[#f5faff] px-3 py-1 text-xs font-semibold text-[#17599e]">
      {t("app.loading")}
    </span>
  );
}
