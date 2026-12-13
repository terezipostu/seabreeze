import { useEffect, useState } from "react";
import { useIsFetching } from "@tanstack/react-query";
import { Activity, RotateCcw } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { readMeasurements, resetMeasurements } from "@/lib/panel-performance";
import { Btn } from "./ui";

function ms(value?: number) {
  return value === undefined ? "—" : t("perf.ms", { n: value });
}

export default function PerformanceDialog({ onClose }: { onClose: () => void }) {
  const [sample, setSample] = useState(readMeasurements);
  const pending = useIsFetching();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) setSample(readMeasurements());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);
  const cards = [
    [t("perf.transition"), ms(sample.transition)],
    [t("perf.figures"), ms(sample.figures)],
    [t("perf.median"), ms(sample.median)],
    [t("perf.p95"), ms(sample.p95)],
  ] as const;
  const max = Math.max(1, ...sample.recent.map(r => r.ms));
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[92dvh] w-[calc(100%-2rem)] max-w-[580px] gap-3 rounded-2xl border-[#dce5ef] bg-[#fcfdff] p-4 text-[#19324e] sm:p-5" data-testid="performance-dialog">
        <div>
          <DialogTitle className="flex items-center gap-2 text-lg font-semibold">
            <Activity className="text-[#1e6fd9]" size={20} />{t("perf.title")}
          </DialogTitle>
          <DialogDescription className="mt-1.5 text-xs leading-5 text-[#536980]">{t("perf.description")}</DialogDescription>
        </div>
        <dl className="grid grid-cols-2 gap-2.5">
          {cards.map(([label, value]) => (
            <div key={label} className="flex flex-col justify-between gap-1 rounded-xl border border-[#dde8f4] bg-[#f3f8fe] px-3 py-2.5">
              <dt className="text-xs font-medium text-[#48627d]">{label}</dt>
              <dd className="text-xl font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {sample.departments.length > 0 ? (
          <section data-testid="performance-departments">
            <table className="w-full table-fixed text-right text-[11px] tabular-nums [overflow-wrap:anywhere] min-[380px]:text-xs">
              <caption className="pb-2 text-left text-[13px] font-semibold">{t("perf.byDepartment")}</caption>
              <thead className="text-[#526987]">
                <tr>
                  <th scope="col" className="w-[35%] pb-1 text-left font-medium">{t("perf.department")}</th>
                  <th scope="col" className="w-[12%] pb-1 font-medium">{t("perf.count")}</th>
                  <th scope="col" className="w-[28%] pb-1 font-medium">{t("perf.last")}</th>
                  <th scope="col" className="pb-1 font-medium">{t("perf.visitMedian")}</th>
                </tr>
              </thead>
              <tbody>
                {sample.departments.map(row => (
                  <tr key={row.department} className="border-t border-[#dce5ef]">
                    <th scope="row" className="py-1.5 text-left font-medium">{t(`dept.${row.department}`)}</th>
                    <td>{row.count}</td>
                    <td>{ms(row.last)}</td>
                    <td className="font-semibold">{ms(row.median)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-xs text-[#526987]">{t("perf.window")}</p>
          </section>
        ) : (
          <p className="text-xs text-[#526987]">{t("perf.noVisits")}</p>
        )}
        <section>
          <h3 className="mb-2 flex items-baseline justify-between gap-2 text-[13px] font-semibold">
            {t("perf.recent")}
            <span className="text-xs font-normal text-[#536980]" data-testid="performance-count">{t("perf.samples", { n: sample.count })}</span>
          </h3>
          {!sample.recent.length && <p className="text-xs text-[#536980]">{t(sample.resources ? "perf.empty" : "perf.unsupported")}</p>}
          {sample.recent.map(({ label, ms: value }, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_1fr_auto] items-center gap-3 py-1 text-xs">
              <span className="truncate" title={t(label)}>{t(label)}</span>
              <div className="h-1.5 overflow-hidden rounded-full bg-[#e4ecf7]" aria-hidden>
                <div className="h-full rounded-full bg-[#287be1]" style={{ width: `${value / max * 100}%` }} />
              </div>
              <span className="min-w-[66px] text-right font-medium tabular-nums">{ms(value)}</span>
            </div>
          ))}
        </section>
        <div className="flex items-center justify-between gap-2 border-t border-[#dce5ef] pt-3">
          <div className="space-y-1 text-xs text-[#536980]">
            <p>{t("perf.pending", { n: pending })}</p>
            <p>{t("perf.stalls", { n: sample.longTasks ? sample.stalls : "—" })}</p>
          </div>
          <Btn onClick={() => { resetMeasurements(); setSample(readMeasurements()); }} testId="performance-reset">
            <RotateCcw size={13} />{t("common.clear")}
          </Btn>
        </div>
      </DialogContent>
    </Dialog>
  );
}
