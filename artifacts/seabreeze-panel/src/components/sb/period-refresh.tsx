import { getLang } from "@/i18n";

/** Inline next to the page caption. Never obscure or disable the period picker. */
export function PeriodRefresh({ active }: { active: boolean }) {
  return <span role="status" className="ml-2 inline-block text-[11.5px] font-medium text-[#1759a7]" data-testid="period-refresh">
    {active && (getLang() === "ru" ? "Данные обновляются…" : "Məlumatlar yenilənir…")}
  </span>;
}
