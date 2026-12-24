import { columnLabels } from "@/components/sb/column-labels";
import { WindowedBody } from "@/components/sb/windowed-body";
import { AnimatedMetric } from "@/components/sb/panel-motion";
import { type ReactNode } from "react";
import { fmtNum } from "@/lib/format";
import { t, tk } from "@/i18n";
import { cn } from "@/lib/utils";
import { Pill } from "@/components/sb/ui";
import { type MachineStatus, type MachineType, type OrderDirection, type OrderStatus, type PeriodType } from "./data";

// ------------------------------------------------------------------ labels

export const typeLabel = (k: MachineType) => tk("tr.mt", k);
export const periodLabel = (k: PeriodType) => tk("tr.p", k);
export const periodUnit = (k: PeriodType) => tk("tr.pu", k);
export const azn = (n: number) => `${fmtNum(n)} ${t("tr.c.azn")}`;
export const hrs = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} ${t("tr.c.h")}`;

const machineTone: Record<MachineStatus, string> = { working: "active", idle: "archive_import", repair: "cancelled", rented_out: "onsite" };
const orderTone: Record<OrderStatus, string> = { pending: "pending", active: "active", finished: "archive_import", cancelled: "cancelled" };

export function MachineStatusPill({ status, testId }: { status: MachineStatus; testId?: string }) {
  return <Pill tone={machineTone[status]} testId={testId}>{tk("tr.ms", status)}</Pill>;
}
export function OrderStatusPill({ status, testId }: { status: OrderStatus; testId?: string }) {
  return <Pill tone={orderTone[status]} testId={testId}>{tk("tr.os", status)}</Pill>;
}
export function DirectionPill({ direction }: { direction: OrderDirection }) {
  return (
    <span className={cn("inline-flex items-center rounded px-1.5 py-1 text-[11.5px] font-semibold leading-none", direction === "in" ? "bg-[#e4effe] text-[#1763c5]" : "bg-[#eaf4ef] text-[#26775e]")}>
      {direction === "in" ? t("tr.o.inShort") : t("tr.o.outShort")}
    </span>
  );
}

export function Select({ value, onChange, children, testId, className }: { value: string; onChange: (v: string) => void; children: ReactNode; testId?: string; className?: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={cn("sb-input", className)} data-testid={testId}>
      {children}
    </select>
  );
}

export function Table({ head, children, right = [] }: { head: string[]; children: ReactNode; right?: number[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="sb-table sb-stacked w-full" style={columnLabels(head)}>
        <thead>
          <tr>{head.map((h, i) => <th key={i} className={cn("px-3 py-2.5", right.includes(i) && "text-right")}>{h}</th>)}</tr>
        </thead>
        <WindowedBody columns={head.length}>{children}</WindowedBody>
      </table>
    </div>
  );
}

export function Metric({ label, value, unit, note, icon: Icon, accent, testId }: { label: string; value: ReactNode; unit?: string; note?: ReactNode; icon: React.ComponentType<{ size?: number; className?: string; strokeWidth?: number }>; accent?: boolean; testId?: string }) {
  return (
    <div className="sb-dashboard-metric p-4" data-testid={testId}>
      <div className="mb-3 flex items-center justify-between">
        <span className="text-[11.5px] font-medium text-[#60758e]">{label}</span>
        <Icon size={15} className="text-[#7e9cc0]" strokeWidth={1.7} />
      </div>
      <div className="sb-metric-row flex items-baseline gap-2">
        <strong className={cn("text-[31.5px] leading-none tracking-[-1px] sm:text-[36px]", accent && "text-[#1e6fd9]")}><AnimatedMetric value={value} /></strong>
        {unit && <span className="text-[11.5px] text-[#6f8094]">{unit}</span>}
      </div>
      {note && <p className="mt-3 text-[10.5px] text-[#8493a5]">{note}</p>}
    </div>
  );
}
