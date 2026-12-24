import { useViewState } from "@/lib/view-memory";
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { ArrowRight, Boxes, Container, FileSpreadsheet, Truck } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { getGetContractorReportSummaryQueryKey, useGetContractorReportSummary, useResetContractorReportSummary, useRestoreContractorReportSummary } from "@workspace/api-client-react";
import { Btn, EmptyState, ErrorState, Page, Section, SkeletonRows } from "@/components/sb/ui";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { apiErrorMessage, fmtDT, fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { periodCaption, Bars, ExportButtons, Metric, PrintHeader, MultiSelect, Table, Td, buildQuery, pct, qty } from "../../shared";
import { CR_BASE, ReportPeriodPicker, SourceNote, monthLabel, periodText, useContractorFilters, useReportPeriod } from "./shared";

/** «Xülasəni sıfırla»: the figures start from zero; imported files and rows stay and show on «Sətirlər». */
function ResetBar({ resetAt }: { resetAt: string | null | undefined }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [asking, setAsking] = useState(false);
  const reset = useResetContractorReportSummary();
  const restore = useRestoreContractorReportSummary();
  if (!can("hauling.manage")) return resetAt ? <p className="no-print mb-3 text-[12px] text-[#7a8da4]" data-testid="text-cr-reset-note">{t("hl.cr.sm.resetNote", { at: fmtDT(resetAt) })}</p> : null;
  const done = (message: string) => ({
    onSuccess: () => { setAsking(false); void qc.invalidateQueries({ queryKey: [getGetContractorReportSummaryQueryKey()[0]] }); toast({ title: message }); },
    onError: (e: unknown) => toast({ title: apiErrorMessage(e), variant: "destructive" as const }),
  });
  const busy = reset.isPending || restore.isPending;
  return (
    <div className="no-print mb-3 flex flex-wrap items-center gap-2 rounded-md border border-[#dce5ef] bg-[#f7fafd] px-3 py-2 text-[12.5px]" data-testid="bar-cr-reset">
      {resetAt && !asking && <span className="text-[#5f748c]" data-testid="text-cr-reset-note">{t("hl.cr.sm.resetNote", { at: fmtDT(resetAt) })}</span>}
      {asking ? (
        <>
          <span className="font-semibold text-[#8a3b2e]">{t("hl.cr.sm.resetAsk")}</span>
          <Btn variant="danger" disabled={busy} onClick={() => reset.mutate(undefined, done(t("hl.cr.sm.resetDone")))} testId="button-cr-reset-yes">{t("hl.cr.sm.resetYes")}</Btn>
          <Btn variant="ghost" disabled={busy} onClick={() => setAsking(false)} testId="button-cr-reset-no">{t("common.cancel")}</Btn>
        </>
      ) : (
        <>
          <Btn variant="ghost" disabled={busy} onClick={() => setAsking(true)} testId="button-cr-reset"><RotateCcw size={13} />{t("hl.cr.sm.reset")}</Btn>
          {resetAt && <Btn variant="ghost" disabled={busy} onClick={() => restore.mutate(undefined, done(t("hl.cr.sm.restoreDone")))} testId="button-cr-restore">{t("hl.cr.sm.restore")}</Btn>}
        </>
      )}
    </div>
  );
}

export default function ContractorSummary() {
  const { can } = useAuth();
  const period = useReportPeriod();
  const [contractor, setContractor] = useViewState<string[]>("contractor", []);
  const [project, setProject] = useViewState<string[]>("project", []);
  const [category, setCategory] = useViewState<string[]>("category", []);
  const filters = useContractorFilters();

  const params = { dateFrom: period.range.from, dateTo: period.range.to, dateRanges: period.range.dateRanges, contractor: contractor.length ? contractor : undefined, project: project.length ? project : undefined, category: category.length ? category : undefined };
  const q = useGetContractorReportSummary(params, { query: { queryKey: getGetContractorReportSummaryQueryKey(params), placeholderData: (prev) => prev } });
  const d = q.data;
  const nothingImported = !!filters.data && filters.data.contractors.length === 0;
  const empty = !!d && d.rows === 0;
  const exportPath = `/hauling/contractor-reports/summary/export${buildQuery({ ...params })}`;
  const rowsLink = (extra: Record<string, string | undefined>) => `${CR_BASE}/setirler${buildQuery({ ...params, ...period.link, ...extra })}`;

  const pivot = useMemo(() => {
    if (!d) return null;
    const months = d.byMonth.map((m) => m.month);
    const cells = new Map(d.byContractorMonth.map((c) => [`${c.contractor}|${c.month}`, c]));
    return { months, cells, contractors: d.byContractor.map((c) => c.label ?? "") };
  }, [d]);

  return (
    <Page title={t("hl.cr.sm.title")} sub={t("hl.cr.sm.sub")} actions={<ExportButtons excelPath={exportPath} disabled={!d || d.rows === 0} testId="cr-summary" />}>
      <PrintHeader title={t("hl.cr.sm.title")} from={period.range.from ?? d?.dateFrom ?? undefined} to={period.range.to ?? d?.dateTo ?? undefined} dateRanges={period.range.dateRanges} />
      <SourceNote />
      <ResetBar resetAt={d?.resetAt} />
      <div className="no-print mb-3 flex flex-col gap-2">
        <ReportPeriodPicker period={period} />
        <div className="hl-fields flex flex-wrap items-center gap-2">
          <MultiSelect value={contractor} onChange={setContractor} testId="select-cr-summary-contractor" ariaLabel={t("hl.cr.f.contractor")}>
            <option value="">{t("hl.cr.f.contractor")}: {t("common.all")}</option>
            {filters.data?.contractors.map((c) => <option key={c} value={c}>{c}</option>)}
          </MultiSelect>
          <MultiSelect value={project} onChange={setProject} testId="select-cr-summary-project" ariaLabel={t("hl.cr.f.project")}>
            <option value="">{t("hl.cr.f.project")}: {t("common.all")}</option>
            {filters.data?.projects.map((p) => <option key={p} value={p}>{p}</option>)}
          </MultiSelect>
          {!!filters.data?.categories.length && (
            <MultiSelect value={category} onChange={setCategory} testId="select-cr-summary-category" ariaLabel={t("hl.cr.f.category")}>
              <option value="">{t("hl.cr.f.category")}: {t("common.all")}</option>
              {filters.data.categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </MultiSelect>
          )}
        </div>
      </div>

      {q.isLoading ? (
        <SkeletonRows rows={8} />
      ) : q.isError ? (
        <ErrorState onRetry={() => void q.refetch()} />
      ) : nothingImported || !d ? (
        <section className="sb-card">
          <EmptyState
            title={t("hl.cr.noData")}
            text={t("hl.cr.noDataText")}
            icon={<FileSpreadsheet size={20} />}
            action={can("hauling.manage") ? <Link href={`${CR_BASE}/idxal`} className="inline-flex h-8 items-center gap-2 rounded-md border border-[#1e6fd9] bg-[#1E6FD9] px-3 text-[12.5px] font-semibold text-white" data-testid="link-cr-go-import">{t("hl.nav.crImport")} <ArrowRight size={12} /></Link> : undefined}
          />
        </section>
      ) : empty ? (
        <section className="sb-card"><EmptyState title={t("hl.noData")} text={t("hl.cr.noMatch")} /></section>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-[9px] border border-[#dce5ef] bg-[#dce5ef] sm:grid-cols-4">
            <div className="bg-[#fcfdff]"><Metric label={t("hl.cr.trips")} value={fmtNum(d.trips)} icon={Container} accent note={t("hl.cr.tripsNote", { n: fmtNum(d.rows) })} testId="metric-cr-trips" /></div>
            <div className="bg-[#fcfdff]"><Metric label={t("hl.cr.volume")} value={qty(d.volume)} unit="m³" icon={Boxes} note={d.trips ? t("hl.cr.volumeNote", { avg: qty(d.volume / d.trips) }) : undefined} testId="metric-cr-volume" /></div>
            <div className="bg-[#fcfdff]"><Metric label={t("hl.cr.vehicles")} value={fmtNum(d.vehicles)} icon={Truck} note={t("hl.cr.vehiclesNote")} testId="metric-cr-vehicles" /></div>
            <div className="bg-[#fcfdff]"><Metric label={t("hl.cr.files")} value={fmtNum(d.files)} icon={FileSpreadsheet} note={period.range.from && period.range.to ? periodCaption({ from: period.range.from, to: period.range.to, dateRanges: period.range.dateRanges }) : periodText(d.dateFrom, d.dateTo)} testId="metric-cr-files" /></div>
          </div>

          <div className="mb-4 grid gap-4 lg:grid-cols-2">
            <Section title={t("hl.cr.sm.byContractor")} testId="section-cr-by-contractor" extra={<Link href={rowsLink({})} className="no-print inline-flex items-center gap-1 text-[12px] font-semibold text-[#1e6fd9] hover:underline" data-testid="link-cr-rows">{t("hl.nav.crRows")} <ArrowRight size={12} /></Link>}>
              <Bars items={d.byContractor.map((c) => ({ label: c.label ?? "—", value: c.volume, trips: c.trips, share: d.volume ? (c.volume / d.volume) * 100 : 0 }))} unit="m³" tripsLabel={t("hl.cr.trips").toLowerCase()} testId="bars-cr-contractor" />
            </Section>
            <Section title={t("hl.cr.sm.byProject")} testId="section-cr-by-project">
              <Table head={["#", t("hl.cr.f.project"), t("hl.cr.trips"), t("hl.cr.volume"), t("hl.ov.share")]} right={[2, 3, 4]}>
                {d.byProject.map((p, i) => (
                  <tr key={p.label ?? `__none_${i}`} data-testid={`row-cr-project-${i}`}>
                    <Td className="w-8 text-[#7a8da4]">{i + 1}</Td>
                    <Td>{p.label ? <Link href={rowsLink({ project: p.label })} className="font-semibold hover:underline">{p.label}</Link> : <span className="text-[#7a8da4]">{t("hl.cr.sm.noProject")}</span>}</Td>
                    <Td right>{fmtNum(p.trips)}</Td>
                    <Td right><b>{qty(p.volume)}</b> <span className="text-[#7a8da4]">m³</span></Td>
                    <Td right>{pct(d.volume ? (p.volume / d.volume) * 100 : 0)}</Td>
                  </tr>
                ))}
              </Table>
            </Section>
          </div>

          <Section title={t("hl.cr.sm.byMonth")} testId="section-cr-by-month">
            <Table head={[t("hl.cr.sm.month"), t("hl.cr.rows"), t("hl.cr.trips"), t("hl.cr.volume")]} right={[1, 2, 3]}>
              {d.byMonth.map((m) => (
                <tr key={m.month} data-testid={`row-cr-month-${m.month}`}>
                  <Td><b>{monthLabel(m.month)}</b></Td>
                  <Td right>{fmtNum(m.rows)}</Td>
                  <Td right>{fmtNum(m.trips)}</Td>
                  <Td right><b>{qty(m.volume)}</b> <span className="text-[#7a8da4]">m³</span></Td>
                </tr>
              ))}
              <tr className="bg-[#f5f8fc] font-semibold">
                <Td>{t("hl.cr.sm.total")}</Td>
                <Td right>{fmtNum(d.rows)}</Td>
                <Td right>{fmtNum(d.trips)}</Td>
                <Td right>{qty(d.volume)} <span className="font-normal text-[#7a8da4]">m³</span></Td>
              </tr>
            </Table>
          </Section>

          {pivot && pivot.contractors.length > 1 && pivot.months.length > 0 && (
            <Section title={t("hl.cr.sm.pivot")} className="mt-4" testId="section-cr-pivot" extra={<span className="text-[11.5px] text-[#7a8da4]">{t("hl.cr.sm.pivotHint")}</span>}>
              <Table head={[t("hl.cr.f.contractor"), ...pivot.months.map(monthLabel), t("hl.cr.sm.total")]} right={pivot.months.map((_, i) => i + 1).concat(pivot.months.length + 1)}>
                {d.byContractor.map((c) => (
                  <tr key={c.label ?? ""} data-testid={`row-cr-pivot-${c.label ?? ""}`}>
                    <Td><b>{c.label}</b></Td>
                    {pivot.months.map((m) => {
                      const cell = pivot.cells.get(`${c.label ?? ""}|${m}`);
                      return (
                        <Td key={m} right className={cell ? undefined : "text-[#c0ccda]"}>
                          {cell ? <><span className="text-[#7a8da4]">{fmtNum(cell.trips)}</span> · <b>{qty(cell.volume)}</b></> : "—"}
                        </Td>
                      );
                    })}
                    <Td right><span className="text-[#7a8da4]">{fmtNum(c.trips)}</span> · <b>{qty(c.volume)}</b></Td>
                  </tr>
                ))}
              </Table>
            </Section>
          )}
        </>
      )}
    </Page>
  );
}
