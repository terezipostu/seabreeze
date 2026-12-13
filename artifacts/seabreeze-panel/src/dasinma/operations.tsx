import { useViewState } from "@/lib/view-memory";
import { memo, useCallback, useMemo, type ReactNode } from "react";
import { useSettledSearch } from "@/lib/debounced-filter";
import { SearchField } from "@/components/sb/search-field";
import { Link } from "wouter";
import {
  getGetHaulingFiltersQueryKey, getGetHaulingOperationQueryKey, useGetHaulingFilters, useGetHaulingOperation,
  type HaulingSource, type HaulingSourceRow,
} from "@workspace/api-client-react";
import { ErrorState, Modal, SkeletonRows } from "@/components/sb/ui";
import { useAuth } from "@/lib/auth";
import { fmtDT, fmtNum } from "@/lib/format";
import { t, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { HoverFilterSelect } from "@/components/sb/hover-filter-select";
import { BASE, MissingMark, Select, fmtD, qty, unitWord } from "./shared";

/**
 * What the lists and reports of Daşınma share since one operation can be
 * known from several sources: the filters by name, the marks that say where
 * an operation was learned from, and the window that shows its source rows.
 */

export const SOURCES: HaulingSource[] = ["live", "excel", "contractor"];
export const sourceLabel = (kind: HaulingSource): string => t(`hl.src.${kind}` as TKey);

// ------------------------------------------------------------------ filters by name

type FilterState = { plate: string; point: string; transportType: string; project: string; contractor: string; source: "" | HaulingSource };
const NO_FILTERS: FilterState = { plate: "", point: "", transportType: "", project: "", contractor: "", source: "" };

/**
 * Period aside, every list and report is narrowed the same way. A name is
 * compared exactly as it is written — two spellings are two entries of a
 * list; a plate is compared without spaces, dashes and letter case.
 */
export function useNameFilters() {
  const [state, setState] = useViewState<FilterState>("state", NO_FILTERS);
  const [plate, commitPlate] = useSettledSearch(state.plate.trim());
  const params = useMemo(
    () => ({
      plate: plate || undefined,
      point: state.point || undefined,
      transportType: state.transportType || undefined,
      project: state.project || undefined,
      contractor: state.contractor || undefined,
      source: state.source || undefined,
    }),
    [plate, state.point, state.transportType, state.project, state.contractor, state.source],
  );
  const set = useCallback(<K extends keyof FilterState>(key: K, value: FilterState[K]) => {
    setState((s) => s[key] === value ? s : { ...s, [key]: value });
  }, []);
  return { state, set, params, commitPlate };
}

type NameFilterKey = "point" | "transportType" | "project" | "contractor";
const NAME_FILTERS: { key: NameFilterKey; list: "points" | "transportTypes" | "projects" | "contractors"; label: TKey }[] = [
  { key: "point", list: "points", label: "hl.f.point" },
  { key: "transportType", list: "transportTypes", label: "hl.f.type" },
  { key: "project", list: "projects", label: "hl.f.project" },
  { key: "contractor", list: "contractors", label: "hl.f.contractor" },
];

export const LEADERSHIP_REPORT_WIDTH = "w-full max-w-[1040px]";
export const LEADERSHIP_MATERIALS = ["Qum", "Torpaq", "Skala"] as const;

/** A search keystroke or a dashboard refresh should not rebuild hundreds
 * of unrelated options. Pass the original query arrays and stable setter. */
export const NameSelect = memo(function NameSelect({ field, label, options, value, set, testId, layout }: {
  field: NameFilterKey;
  label: TKey;
  options?: readonly string[];
  value: string;
  set: ReturnType<typeof useNameFilters>["set"];
  testId: string;
  layout: "list" | "report" | "dashboard";
}) {
  const values = new Set(options);
  // Keep an existing selection visible when the latest list omits it.
  if (value) values.add(value);
  const Control = layout === "list" ? Select : HoverFilterSelect;
  return (
    <Control value={value} onChange={v => set(field, v)} testId={`select-${testId}-${field}`} ariaLabel={t(label)}
      className={layout === "list" ? "max-w-[230px]" : "min-w-0 w-full"}>
      <option value="">{layout === "dashboard" ? t("common.all") : `${t(label)}: ${t("common.all")}`}</option>
      {Array.from(values, n => <option key={n} value={n}>{n}</option>)}
    </Control>
  );
});

export function NameFilters({ filters, testId, only, children, leadershipReport = false }: { filters: ReturnType<typeof useNameFilters>; testId: string; only?: NameFilterKey[]; children?: ReactNode; leadershipReport?: boolean }) {
  const names = useGetHaulingFilters({ query: { queryKey: getGetHaulingFiltersQueryKey(), staleTime: 60_000 } });
  const shown = NAME_FILTERS.filter((f) => !only || only.includes(f.key));
  const nameSelect = (field: NameFilterKey, label: TKey, options?: readonly string[]) => (
    <NameSelect key={field} field={field} label={label} options={options} value={filters.state[field]}
      set={filters.set} testId={testId} layout={leadershipReport ? "report" : "list"} />
  );
  if (leadershipReport) {
    return (
      <div className={cn(LEADERSHIP_REPORT_WIDTH, "grid grid-cols-2 gap-2 sm:grid-cols-3 min-[1280px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1.1fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]")} data-testid="leadership-report-filters">
        {nameSelect("project", "hl.dash.from", names.data?.projects)}
        {nameSelect("point", "hl.dash.to", names.data?.points)}
        {nameSelect("transportType", "hl.f.type", LEADERSHIP_MATERIALS)}
        <SearchField compact className="w-full" placeholder={t("hl.f.plate")} value={filters.state.plate}
          onChange={text => filters.set("plate", text)} onCommit={text => filters.commitPlate(text.trim())} testId={`input-${testId}-plate`} />
        {nameSelect("contractor", "hl.f.contractor", names.data?.contractors)}
        <HoverFilterSelect className="min-w-0 w-full" value={filters.state.source} onChange={v => filters.set("source", v as "" | HaulingSource)} testId={`select-${testId}-source`} ariaLabel={t("hl.f.source")}>
          <option value="">{t("hl.f.source")}: {t("common.all")}</option>
          {SOURCES.map(s => <option key={s} value={s}>{sourceLabel(s)}</option>)}
        </HoverFilterSelect>
        {children}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!only && (
        <SearchField compact className="w-full sm:w-[155px]" placeholder={t("hl.f.plate")} value={filters.state.plate}
          onChange={text => filters.set("plate", text)} onCommit={text => filters.commitPlate(text.trim())} testId={`input-${testId}-plate`} />
      )}
      {shown.map(f => nameSelect(f.key, f.label, names.data?.[f.list]))}
      {!only && (
        <Select value={filters.state.source} onChange={(v) => filters.set("source", v as "" | HaulingSource)} testId={`select-${testId}-source`} ariaLabel={t("hl.f.source")}>
          <option value="">{t("hl.f.source")}: {t("common.all")}</option>
          {SOURCES.map((s) => <option key={s} value={s}>{sourceLabel(s)}</option>)}
        </Select>
      )}
      {children}
    </div>
  );
}

// ------------------------------------------------------------------ where an operation is known from

const SOURCE_TONE: Record<HaulingSource, string> = {
  live: "bg-[#e3eefc] text-[#1c5cb4]",
  excel: "bg-[#e5f4ee] text-[#26775e]",
  contractor: "bg-[#fff3db] text-[#8a5f12]",
};

export function SourceMarks({ sources }: { sources: HaulingSource[] }) {
  return (
    <span className="inline-flex flex-wrap gap-1" data-testid="marks-source">
      {SOURCES.filter((s) => sources.includes(s)).map((s) => (
        <span key={s} className={cn("whitespace-nowrap rounded px-1.5 py-0.5 text-[10.5px] font-semibold", SOURCE_TONE[s])}>{t(`hl.srcShort.${s}` as TKey)}</span>
      ))}
    </span>
  );
}

/** The moment of an operation; a source that gives a day only shows the day. */
export function when(o: { unloadedAt: string | null; day: string }): string {
  return o.unloadedAt ? fmtDT(o.unloadedAt) : fmtD(o.day);
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[10.5px] text-[#7a8da4]">{label}</div>
      <div className="break-words text-[13px] font-semibold">{children}</div>
    </div>
  );
}

const or = (v: string | number | null | undefined): ReactNode => (v === null || v === undefined || v === "" ? "—" : v);

/** One source row: where it was read from and what it says, as it was read. */
export function SourceCard({ row, mark, action, testId }: { row: HaulingSourceRow; mark?: ReactNode; action?: ReactNode; testId?: string }) {
  const { can } = useAuth();
  const manage = can("hauling.manage");
  const place =
    row.kind === "live"
      ? null
      : [row.fileName, row.sheetName && `${t("hl.o.sheet")}: ${row.sheetName}`, row.rowNo !== null && `${t("hl.o.row")} ${row.rowNo}`].filter(Boolean).join(" · ");
  const href =
    row.kind === "excel" && row.sessionId && manage
      ? `${BASE}/tarixi-idxal?id=${row.sessionId}`
      : row.kind === "contractor" && row.fileId
        ? `${BASE}/podratci/setirler?fileId=${row.fileId}`
        : null;
  return (
    <div className="rounded-md border border-[#dce5ef] bg-[#fcfdff] p-3" data-testid={testId}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className={cn("rounded px-1.5 py-0.5 text-[10.5px] font-semibold", SOURCE_TONE[row.kind])}>{sourceLabel(row.kind)}</span>
        {mark}
        {place && (href ? <Link href={href} className="min-w-0 break-words text-[12px] text-[#1e6fd9] hover:underline" data-testid="link-source-place">{place}</Link> : <span className="min-w-0 break-words text-[12px] text-[#5a6d83]">{place}</span>)}
        {action && <span className="ml-auto">{action}</span>}
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
        <Fact label={t("hl.col.date")}>{when(row)}</Fact>
        <Fact label={t("hl.col.plate")}>{or(row.plateNumber)}</Fact>
        <Fact label={t("hl.col.quantity")}>{row.quantity === null ? "—" : <>{qty(row.quantity)} <span className="font-normal text-[#7a8da4]">{unitWord(row.unitName)}</span></>}</Fact>
        <Fact label={t("hl.col.trips")}>{fmtNum(row.trips)}</Fact>
        <Fact label={t("hl.col.receiptNo")}>{or(row.receiptNo)}</Fact>
        <Fact label={t("hl.col.project")}>{or(row.projectName)}</Fact>
        <Fact label={t("hl.col.point")}>{or(row.pointName)}</Fact>
        <Fact label={t("hl.col.contractor")}>{or(row.contractorName)}</Fact>
        {row.fromPlace && <Fact label={t("hl.col.from")}>{row.fromPlace}</Fact>}
        {row.transportTypeName && <Fact label={t("hl.col.type")}>{row.transportTypeName}</Fact>}
        {row.driverName && <Fact label={t("hl.col.driver")}>{row.driverName}</Fact>}
      </div>
    </div>
  );
}

/** An operation with every source row it stands for. */
export function OperationDialog({ id, onClose }: { id: number | null; onClose: () => void }) {
  const q = useGetHaulingOperation(id ?? 0, { query: { enabled: id !== null, queryKey: getGetHaulingOperationQueryKey(id ?? 0) } });
  const d = q.data;
  const o = d?.operation;
  return (
    <Modal open={id !== null} onClose={onClose} title={t("hl.o.title")} description={t("hl.o.sub")} wide>
      {q.isLoading ? (
        <SkeletonRows rows={4} />
      ) : q.isError || !d || !o ? (
        <ErrorState onRetry={() => void q.refetch()} />
      ) : (
        <div className="max-h-[70vh] space-y-4 overflow-y-auto" data-testid="dialog-operation">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-md bg-[#f3f7fc] p-3 sm:grid-cols-4">
            <Fact label={t("hl.col.date")}>{when(o)}</Fact>
            <Fact label={t("hl.col.plate")}>{or(o.plateNumber)}</Fact>
            <Fact label={t("hl.col.quantity")}>{o.quantity === null ? "—" : <>{qty(o.quantity)} <span className="font-normal text-[#7a8da4]">{unitWord(o.unitName)}</span></>}</Fact>
            <Fact label={t("hl.col.trips")}>{fmtNum(o.trips)}</Fact>
            <Fact label={t("hl.col.receiptNo")}>{or(o.receiptNo)}{o.missingInSource && <MissingMark />}</Fact>
            <Fact label={t("hl.col.project")}>{or(o.projectName)}</Fact>
            <Fact label={t("hl.col.point")}>{or(o.pointName)}</Fact>
            <Fact label={t("hl.col.type")}>{or(o.transportTypeName)}</Fact>
            <Fact label={t("hl.col.driver")}>{or(o.driverName)}</Fact>
            <Fact label={t("hl.col.contractor")}>{or(o.contractorName)}</Fact>
            <Fact label={t("hl.col.shiftNo")}>{or(o.shiftNo ?? o.shiftLabel)}</Fact>
            <Fact label={t("hl.col.operator")}>{or(o.operatorName)}</Fact>
            {o.fromPlace && <Fact label={t("hl.col.from")}>{o.fromPlace}</Fact>}
            {o.note && <Fact label={t("hl.col.note")}>{o.note}</Fact>}
          </div>
          <div>
            <h3 className="mb-2 text-[13px] font-bold">{t("hl.o.sources", { n: d.sources.length })}</h3>
            <div className="space-y-2">
              {d.sources.map((s) => (
                <SourceCard
                  key={`${s.kind}-${s.id}`}
                  row={s}
                  testId={`source-${s.kind}-${s.id}`}
                  mark={s.primary && d.sources.length > 1 ? <span className="rounded bg-[#edf0f5] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#4a607a]">{t("hl.o.primary")}</span> : undefined}
                />
              ))}
            </div>
            {d.sources.length > 1 && <p className="mt-2 text-[12px] text-[#7a8da4]">{t("hl.o.once")}</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}
