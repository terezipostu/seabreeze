import { dateParams } from "../period-selection";
import { useEffect, useState } from "react";
import { useLocation, useSearch } from "wouter";
import {
  HaulingReportKind, getGetHaulingReportQueryKey, 
  useGetHaulingReport, type HaulingReportColumn,
} from "@workspace/api-client-react";
import { Page } from "@/components/sb/ui";
import { useAuth } from "@/lib/auth";
import { fmtDT, fmtNum, fmtTime } from "@/lib/format";
import { t, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { LEADERSHIP_REPORT_WIDTH, NameFilters, useNameFilters } from "../operations";
import { BASE, DataState, ExportButtons, PeriodPicker, PrintHeader, StatusBanner, Table, Td, buildQuery, fmtD, periodCaption, pct, qty, unitName, unitWord, useHaulingPeriod, isHaulingLeadership } from "../shared";

const KINDS = Object.values(HaulingReportKind);
type Kind = (typeof KINDS)[number];
const isKind = (v: string | null): v is Kind => !!v && (KINDS as string[]).includes(v);

/** A value of a column; a quantity carries the unit of its own column. */
function cell(col: HaulingReportColumn, v: unknown) {
  if (v === null || v === undefined || v === "") return "—";
  switch (col.type) {
    case "int": return fmtNum(Number(v));
    case "qty": return <><b>{qty(Number(v))}</b> <span className="text-[#7a8da4]">{unitWord(col.unit)}</span></>;
    case "pct": return pct(Number(v));
    case "datetime": return fmtDT(String(v));
    case "date": return fmtD(String(v));
    case "time": return fmtTime(String(v));
    default: return String(v);
  }
}

const NUMERIC = new Set(["int", "qty", "pct"]);

export default function ReportDetail() {
  const { session } = useAuth();
  const leadership = isHaulingLeadership(session.user.role);
  const search = useSearch();
  const [, go] = useLocation();
  const fromUrl = new URLSearchParams(search).get("kind");
  const [kind, setKind] = useState<Kind>(isKind(fromUrl) ? fromUrl : "transport_type");
  useEffect(() => {
    if (isKind(fromUrl) && fromUrl !== kind) setKind(fromUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromUrl]);
  const pick = (k: Kind) => {
    setKind(k);
    go(`${BASE}/hesabatlar/detalli?kind=${k}`, { replace: true });
  };

  const period = useHaulingPeriod("month", leadership);
  const filters = useNameFilters();
  const { range } = period;
  const params = { kind, ...dateParams(range), ...filters.params };
  const q = useGetHaulingReport(params, { query: { queryKey: getGetHaulingReportQueryKey(params), placeholderData: (prev) => prev } });
  const d = q.data;
  // With more than one unit in the period every per-unit column says which unit it is.
  const heading = (c: HaulingReportColumn) => {
    const label = leadership && c.key === "trips" ? t("hl.rp.tripCount") : c.label;
    return d && d.units.length > 1 && c.unit !== undefined ? `${label} · ${unitName(c.unit)}` : label;
  };
  const exportPath = `/hauling/reports/detail/export${buildQuery(params)}`;
  const right = d ? d.columns.map((c, i) => (NUMERIC.has(c.type) ? i : -1)).filter((i) => i >= 0) : [];
  const title = t(`hl.rp.k.${kind}` as TKey);

  return (
    <Page title={t("hl.rp.title")} sub={leadership ? undefined : t("hl.rp.sub")} actions={leadership ? undefined : <ExportButtons excelPath={exportPath} disabled={!d || d.rows.length === 0} testId="report" />}>
      <StatusBanner />
      <PrintHeader title={`${t("hl.rp.title")} · ${title}`} from={range.from} to={range.to} dateRanges={range.dateRanges} />
      <div className="no-print mb-3 flex flex-col gap-2">
        <select className="hl-kind sb-input" aria-label={t("hl.rp.title")} value={kind}
          onChange={e => { if (isKind(e.target.value)) pick(e.target.value); }}>
          {KINDS.map(k => <option key={k} value={k}>{t(`hl.rp.k.${k}` as TKey)}</option>)}
        </select>
        <div className="hl-kind-tabs flex flex-wrap gap-1 rounded-md border border-[#d7e1ed] bg-[#fcfdff] p-1" role="tablist" data-testid="tabs-report-kind">
          {KINDS.map((k) => (
            <button key={k} type="button" onClick={() => pick(k)} data-testid={`tab-kind-${k}`} className={cn("h-7 rounded px-2.5 text-[12px] font-semibold transition-colors", kind === k ? "bg-[#1e6fd9] text-white" : "text-[#4a607a] hover:bg-[#eaf2fc]")}>
              {t(`hl.rp.k.${k}` as TKey)}
            </button>
          ))}
        </div>
        <PeriodPicker period={period} />
        <NameFilters filters={filters} testId="report" leadershipReport={leadership} />
      </div>

      <section className={cn("sb-card", leadership && kind === "transport_type" && LEADERSHIP_REPORT_WIDTH, "print:max-w-none")} data-testid={`report-${kind}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="sb-section">{title}</h2>
          <span className="text-[12px] text-[#7a8da4]">{periodCaption(range)}{d && d.rows.length > 0 ? ` · ${t("hl.cat.count", { n: fmtNum(d.rows.length) })}` : ""}</span>
        </div>
        <DataState isLoading={q.isLoading} isError={q.isError} refetch={() => void q.refetch()} empty={!!d && d.rows.length === 0}>
          {d && (
            <Table head={d.columns.map(heading)} right={right} testId="table-report" phone={{ primary: d.columns.length > 6 ? [0, 1, ...right.slice(0, 2)] : undefined }}>
              {d.rows.map((row, i) => (
                <tr key={i} data-testid={`row-report-${i}`}>
                  {d.columns.map((c, ci) => (
                    <Td key={c.key} right={NUMERIC.has(c.type)} className={ci === 0 ? "font-semibold" : undefined}>{cell(c, row[c.key])}</Td>
                  ))}
                </tr>
              ))}
              <tr className="bg-[#f4f7fb] font-bold" data-testid="row-report-total">
                {d.columns.map((c, ci) => (
                  <Td key={c.key} right={NUMERIC.has(c.type)}>{ci === 0 ? t("hl.rp.total") : c.key in d.totals ? cell(c, d.totals[c.key]) : ""}</Td>
                ))}
              </tr>
            </Table>
          )}
        </DataState>
      </section>
    </Page>
  );
}
