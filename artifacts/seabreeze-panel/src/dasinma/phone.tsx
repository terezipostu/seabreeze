import { Children, cloneElement, isValidElement, useId, useState, type ReactNode } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { useBreakpoint } from "@/hooks/use-breakpoint";
import { WindowedBody, WindowedRows } from "@/components/sb/windowed-body";
import { t } from "@/i18n";
import "./phone.css";

/** Preserve active fields when closing a filter panel or turning the phone. */
export function PhoneFilters({ count, children }: { count: number; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return (
    <div className="hl-filters">
      <button type="button" className="hl-toggle" aria-controls={id} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <SlidersHorizontal size={16} aria-hidden="true" />
        {t("list.moreFilters")}
        {!!count && <span>{count}</span>}
        <ChevronDown size={17} aria-hidden="true" />
      </button>
      <div id={id} className="hl-filter-body">{children}</div>
    </div>
  );
}

export type PhoneColumns = {
  /** Zero-based columns to show before the detail switch. */
  primary?: readonly number[];
};

type RowProps = { children: ReactNode; className?: string };
type CellProps = { children: ReactNode; className?: string; colSpan?: number };

/** Reflow the actual cells, retaining table semantics, values, events and
 * original column order when printed. Skip placeholders and colspan totals. */
function PhoneRow({ row, labels, primary }: { row: ReactNode; labels: readonly string[]; primary?: readonly number[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!isValidElement<RowProps>(row) || row.type !== "tr") return <>{row}</>;
  const cells = Children.toArray(row.props.children);
  if (cells.length !== labels.length || cells.some(cell => !isValidElement<CellProps>(cell) || cell.props.colSpan)) return <>{row}</>;
  const showToggle = !!primary && primary.length < cells.length;
  return cloneElement(row, { className: [row.props.className, "hl-record", expanded && "hl-expanded"].filter(Boolean).join(" ") },
    cells.map((cell, index) => {
      if (!isValidElement<CellProps>(cell)) return cell;
      const fold = showToggle && !primary.includes(index);
      return cloneElement(cell, { className: [cell.props.className, fold && "hl-extra"].filter(Boolean).join(" ") },
        <span className="hl-label" aria-hidden="true">{labels[index]}</span>, cell.props.children);
    }),
    showToggle && <td className="hl-extra-toggle">
      <button type="button" className="hl-toggle" aria-expanded={expanded}
        onClick={event => { event.stopPropagation(); setExpanded(value => !value); }}>
        {t(expanded ? "common.close" : "jr.details")} <ChevronDown size={16} aria-hidden="true" />
      </button>
    </td>,
  );
}

export function HaulingRows({ head, phone, children }: {
  head: ReactNode[]; phone?: PhoneColumns; children: ReactNode;
}) {
  const desktop = useBreakpoint("lg");
  const labels = head.every((h): h is string => typeof h === "string") ? head : undefined;
  if (desktop || !labels) return <WindowedBody columns={head.length}>{children}</WindowedBody>;
  // Tables can contain an array of data rows followed by one total row.
  // Flatten just that level for the windowed renderer, without copying each row.
  const rows = Array.isArray(children) ? children.flat(1).filter(Boolean) : [children];
  return <WindowedRows columns={head.length} items={rows}>
    {(row, index) => <PhoneRow key={isValidElement(row) && row.key !== null ? "row:" + row.key : "slot:" + index} row={row} labels={labels} primary={phone?.primary} />}
  </WindowedRows>;
}
