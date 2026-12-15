import { writing } from "@/components/sb/writing-assist";
import { templateIndex } from "@/lib/registration-template-search";
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, CheckCircle2, FileSpreadsheet, FileUp, Trash2, X } from "lucide-react";
import {
  getGetDailyDigestQueryKey, getGetContractorReportFiltersQueryKey, getGetContractorReportSummaryQueryKey, getListContractorReportFilesQueryKey, getListContractorReportRowsQueryKey,
  useDeleteContractorReportFile, useImportContractorReport, useListContractorReportFiles, usePreviewContractorReport,
  type ContractorReportFile, type ContractorReportPreview,
} from "@workspace/api-client-react";
import { Btn, EmptyState, ErrorState, Field, FormError, Input, Modal, ModalFooter, Page, Section, SkeletonRows, btnClass } from "@/components/sb/ui";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage, fmtDT, fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Table, Td, buildQuery, qty } from "../../shared";
import { CR_BASE, SourceNote, periodText } from "./shared";

function Steps({ step }: { step: number }) {
  const labels = [t("hl.cr.im.step1"), t("hl.cr.im.step2"), t("hl.cr.im.step3")];
  return (
    <div className="flex items-center gap-2 overflow-x-auto px-4 pb-3">
      {labels.map((l, i) => (
        <div key={l} className="flex shrink-0 items-center gap-2">
          <span className={cn("flex h-5 w-5 items-center justify-center rounded text-[10px] font-bold", i < step ? "bg-[#e5f4ee] text-[#26775e]" : i === step ? "bg-[#1e6fd9] text-white" : "bg-[#edf2f8] text-[#8396ac]")}>
            {i < step ? <CheckCircle2 size={11} /> : `0${i + 1}`}
          </span>
          <span className={cn("text-[12.5px]", i === step ? "font-bold" : "text-[#6f8298]")}>{l}</span>
          {i < labels.length - 1 && <span className="mx-1 h-px w-8 bg-[#dce5ef]" />}
        </div>
      ))}
    </div>
  );
}

function useInvalidateReports() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: getGetDailyDigestQueryKey({ scope: "hauling" }) });
    void qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith("/api/hauling/") });
    void qc.invalidateQueries({ queryKey: getListContractorReportFilesQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetContractorReportFiltersQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetContractorReportSummaryQueryKey().slice(0, 1) });
    void qc.invalidateQueries({ queryKey: getListContractorReportRowsQueryKey().slice(0, 1) });
  };
}

/** Three-step wizard: pick the file → confirm sheets and contractor → result. The file is kept in memory and sent again with the choice. */
function Wizard() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ContractorReportPreview | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [contractor, setContractor] = useState("");
  const [result, setResult] = useState<ContractorReportFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const invalidate = useInvalidateReports();
  const { toast } = useToast();

  const previewM = usePreviewContractorReport({
    mutation: {
      onSuccess: (p) => {
        setPreview(p);
        setContractor(p.suggestedContractorName);
        // Recognised sheets are preselected, except a smaller sheet whose dates a bigger one already covers (a repeat).
        setSelected(new Set(p.sheets.filter((s) => s.recognized && !s.overlapsWith).map((s) => s.name)));
        setError(null);
      },
      onError: (e) => setError(apiErrorMessage(e)),
    },
  });
  const importM = useImportContractorReport({
    mutation: {
      onSuccess: (f) => {
        setResult(f);
        setError(null);
        invalidate();
        toast({ title: t("hl.cr.im.imported") });
      },
      onError: (e) => setError(apiErrorMessage(e)),
    },
  });

  const step = result ? 2 : preview ? 1 : 0;
  const reset = () => { setFile(null); setPreview(null); setSelected(new Set()); setContractor(""); setResult(null); setError(null); };

  const totals = useMemo(() => {
    if (!preview) return null;
    const sel = preview.sheets.filter((s) => selected.has(s.name));
    const dates = sel.flatMap((s) => [s.dateFrom, s.dateTo]).filter((d): d is string => !!d);
    return {
      sheets: sel.length,
      rows: sel.reduce((a, s) => a + s.rowCount, 0),
      trips: sel.reduce((a, s) => a + s.trips, 0),
      volume: sel.reduce((a, s) => a + s.volume, 0),
      from: dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : null,
      to: dates.length ? dates.reduce((a, b) => (a > b ? a : b)) : null,
    };
  }, [preview, selected]);

  const pick = (f: File | null) => {
    if (f && !/\.xlsx$/i.test(f.name)) { setError(t("hl.cr.im.onlyXlsx")); setFile(null); return; }
    setError(null);
    setFile(f);
  };
  const toggle = (name: string) => setSelected((prev) => { const n = new Set(prev); if (n.has(name)) n.delete(name); else n.add(name); return n; });
  const canImport = !!file && !!totals && totals.sheets > 0 && contractor.trim().length > 0 && !importM.isPending;

  return (
    <section className="sb-card" data-testid="card-cr-import-wizard">
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <h2 className="sb-section">{preview ? preview.fileName : t("hl.cr.im.new")}</h2>
        {step > 0 && <button onClick={reset} className="text-[#6a7f98]" aria-label={t("common.close")} data-testid="button-cr-wizard-reset"><X size={15} /></button>}
      </div>
      <Steps step={step} />
      <div className="border-t border-[#e3eaf3] p-4">
        {step === 0 && (
          <>
            <div className="flex flex-col items-center gap-3 rounded-lg border-2 border-dashed border-[#c8d9ee] bg-[#f5f9fe] px-6 py-10 text-center">
              <FileUp size={26} className="text-[#6f93c4]" />
              <label className={btnClass("default", "cursor-pointer")}>
                <input type="file" accept=".xlsx" className="hidden" onChange={(e) => pick(e.target.files?.[0] ?? null)} data-testid="input-cr-file" />
                {file ? file.name : t("hl.cr.im.drop")}
              </label>
              <Btn variant="primary" disabled={!file || previewM.isPending} onClick={() => file && previewM.mutate({ data: { file } })} testId="button-cr-preview">
                {previewM.isPending ? t("hl.cr.im.reading") : t("hl.cr.im.read")}
              </Btn>
              <p className="max-w-[560px] text-[12px] text-[#6f8298]">{t("hl.cr.im.hint")}</p>
            </div>
            <FormError message={error} />
          </>
        )}

        {step === 1 && preview && totals && (
          <div className="space-y-4">
            <Field label={t("hl.cr.im.contractor")} required hint={preview.contractorAlternatives.length ? t("hl.cr.im.contractorHint", { names: preview.contractorAlternatives.join(", ") }) : t("hl.cr.im.contractorHintPlain")} error={contractor.trim() ? undefined : t("hl.cr.im.contractorRequired")}>
              <Input value={contractor} onChange={(e) => setContractor(e.target.value)} list="cr-contractor-options" maxLength={120} {...writing("company", templateIndex(preview.contractorAlternatives, [], "senders"))} data-testid="input-cr-contractor" />
              <datalist id="cr-contractor-options">
                {[preview.suggestedContractorName, ...preview.contractorAlternatives].filter((v, i, a) => v && a.indexOf(v) === i).map((v) => <option key={v} value={v} />)}
              </datalist>
            </Field>

            <div>
              <div className="sb-label mb-1">{t("hl.cr.im.sheets")}</div>
              <p className="mb-2 text-[12px] text-[#6f8298]">{t("hl.cr.im.sheetsHint")}</p>
              <div className="max-h-[420px] overflow-auto rounded-md border border-[#e3eaf3]">
                <table className="sb-table w-full">
                  <thead className="sticky top-0">
                    <tr>
                      <th className="w-8 px-3 py-2" />
                      <th className="px-3 py-2">{t("hl.cr.im.col.sheet")}</th>
                      <th className="px-3 py-2 text-right">{t("hl.cr.im.col.rows")}</th>
                      <th className="px-3 py-2 text-right">{t("hl.cr.im.col.skipped")}</th>
                      <th className="px-3 py-2">{t("hl.cr.im.col.period")}</th>
                      <th className="px-3 py-2 text-right">{t("hl.cr.im.col.trips")}</th>
                      <th className="px-3 py-2 text-right">{t("hl.cr.im.col.volume")}</th>
                      <th className="px-3 py-2">{t("hl.cr.im.col.note")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.sheets.map((s) => {
                      const on = selected.has(s.name);
                      return (
                        <tr key={s.name} className={cn(!s.recognized && "text-[#9aa8b8]", s.recognized && !on && "opacity-60")} data-testid={`row-cr-sheet-${s.name}`}>
                          <td className="px-3 py-2">
                            <input type="checkbox" className="accent-[#1e6fd9]" checked={on} disabled={!s.recognized} onChange={() => toggle(s.name)} aria-label={s.name} data-testid={`checkbox-cr-sheet-${s.name}`} />
                          </td>
                          <td className="px-3 py-2 font-semibold">{s.name}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{s.recognized ? fmtNum(s.rowCount) : "—"}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-[#7a8da4]" title={s.skippedSamples.length ? `${t("hl.cr.im.skippedTitle")}\n${s.skippedSamples.map((k) => `${k.rowNo}: ${k.text}`).join("\n")}` : undefined}>{s.recognized ? fmtNum(s.skippedRows) : "—"}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{s.recognized ? periodText(s.dateFrom, s.dateTo) : "—"}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{s.recognized ? fmtNum(s.trips) : "—"}</td>
                          <td className="px-3 py-2 text-right tabular-nums"><b>{s.recognized ? qty(s.volume) : "—"}</b></td>
                          <td className="px-3 py-2 text-[11.5px]">
                            {!s.recognized && <span>{t("hl.cr.im.unrecognized")}</span>}
                            {s.recognized && (
                              <span className="flex flex-wrap gap-x-2 gap-y-0.5">
                                {s.tableCount > 1 && <span className="text-[#5a6d83]">{t("hl.cr.im.tables", { n: s.tableCount })}</span>}
                                {s.categories.length > 0 && <span className="text-[#1e4f8f]">{t("hl.cr.im.categories", { list: s.categories.join(", ") })}</span>}
                                {!s.hasTripsColumn && <span className="text-[#7a5a14]">{t("hl.cr.im.noTrips")}</span>}
                                {s.overlapsWith && <span className="inline-flex items-center gap-1 text-[#b65a54]"><AlertTriangle size={11} />{t("hl.cr.im.overlap", { name: s.overlapsWith })}</span>}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-[#f5f8fc] px-3 py-2.5">
              <span className="text-[12.5px] font-semibold text-[#30465f]" data-testid="text-cr-selected">
                {totals.sheets ? t("hl.cr.im.selected", { sheets: fmtNum(totals.sheets), rows: fmtNum(totals.rows), trips: fmtNum(totals.trips), vol: qty(totals.volume) }) : t("hl.cr.im.nothingSelected")}
                {totals.from && totals.to && <span className="ml-2 font-normal text-[#7a8da4]">({periodText(totals.from, totals.to)})</span>}
              </span>
              <div className="flex items-center gap-2">
                <Btn onClick={reset} testId="button-cr-cancel">{t("hl.cr.im.cancel")}</Btn>
                <Btn variant="primary" disabled={!canImport} onClick={() => file && importM.mutate({ data: { file, contractorName: contractor.trim(), sheets: JSON.stringify([...selected]) } })} testId="button-cr-import">
                  {importM.isPending ? t("hl.cr.im.running") : t("hl.cr.im.run")}
                </Btn>
              </div>
            </div>
            <FormError message={error} />
          </div>
        )}

        {step === 2 && result && (
          <div className="flex flex-col items-center gap-3 px-6 py-8 text-center" data-testid="state-cr-imported">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#cfe8dc] bg-[#e5f4ee] text-[#26775e]"><CheckCircle2 size={22} /></div>
            <b className="text-[14.5px]">{t("hl.cr.im.done")}</b>
            <p className="max-w-[560px] text-[12.5px] text-[#5a6d83]">
              {t("hl.cr.im.doneText", { contractor: result.contractorName, file: result.fileName, rows: fmtNum(result.rowCount), trips: fmtNum(result.trips), vol: qty(result.volume), from: result.dateFrom ? periodText(result.dateFrom, result.dateFrom) : "—", to: result.dateTo ? periodText(result.dateTo, result.dateTo) : "—" })}
            </p>
            <div className="mt-1 flex flex-wrap justify-center gap-2">
              <Link href={`${CR_BASE}/setirler${buildQuery({ fileId: result.id })}`} className={btnClass("default")} data-testid="link-cr-result-rows">{t("hl.cr.im.viewRows")} <ArrowRight size={12} /></Link>
              <Link href={CR_BASE} className={btnClass("default")} data-testid="link-cr-result-summary">{t("hl.cr.im.viewSummary")} <ArrowRight size={12} /></Link>
              <Btn variant="primary" onClick={reset} testId="button-cr-another"><FileUp size={13} />{t("hl.cr.im.another")}</Btn>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function History() {
  const files = useListContractorReportFiles({ query: { queryKey: getListContractorReportFilesQueryKey() } });
  const [toDelete, setToDelete] = useState<ContractorReportFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const invalidate = useInvalidateReports();
  const { toast } = useToast();
  const del = useDeleteContractorReportFile({
    mutation: {
      onSuccess: () => { setToDelete(null); setError(null); invalidate(); toast({ title: t("hl.cr.im.deleted") }); },
      onError: (e) => setError(apiErrorMessage(e)),
    },
  });

  return (
    <Section title={t("hl.cr.im.history")} className="mt-4" testId="section-cr-history">
      {files.isLoading ? (
        <SkeletonRows rows={3} />
      ) : files.isError ? (
        <ErrorState onRetry={() => void files.refetch()} />
      ) : !files.data?.length ? (
        <EmptyState title={t("hl.cr.im.historyEmpty")} text={t("hl.cr.im.historyEmptyText")} icon={<FileSpreadsheet size={20} />} />
      ) : (
        <Table head={["#", t("hl.cr.im.h.file"), t("hl.cr.im.h.contractor"), t("hl.cr.im.h.sheets"), t("hl.cr.im.h.period"), t("hl.cr.im.h.rows"), t("hl.cr.im.h.trips"), t("hl.cr.im.h.volume"), t("hl.cr.im.h.by"), t("hl.cr.im.h.at"), ""]} right={[5, 6, 7]} testId="table-cr-files">
          {files.data.map((f) => {
            const chosen = f.sheets.filter((s) => s.selected);
            const skipped = f.sheets.length - chosen.length;
            return (
              <tr key={f.id} data-testid={`row-cr-file-${f.id}`}>
                <Td className="text-[#7a8da4]">{f.id}</Td>
                <Td><Link href={`${CR_BASE}/setirler${buildQuery({ fileId: f.id })}`} className="inline-flex items-center gap-2 font-semibold hover:underline" data-testid={`link-cr-file-rows-${f.id}`}><FileSpreadsheet size={13} className="text-[#3f8a5f]" />{f.fileName}</Link></Td>
                <Td><b>{f.contractorName}</b></Td>
                <Td className="max-w-[220px] text-[12px]">
                  <span className="block truncate" title={chosen.map((s) => s.name).join(", ")}>
                    {chosen.length <= 3 ? chosen.map((s) => s.name).join(", ") : `${chosen.slice(0, 2).map((s) => s.name).join(", ")} +${chosen.length - 2}`}
                    {skipped > 0 && <span className="ml-1.5 text-[#7a8da4]">({t("hl.cr.im.h.skippedSheets", { n: skipped })})</span>}
                  </span>
                </Td>
                <Td className="whitespace-nowrap">{periodText(f.dateFrom, f.dateTo)}</Td>
                <Td right>{fmtNum(f.rowCount)}</Td>
                <Td right>{fmtNum(f.trips)}</Td>
                <Td right><b>{qty(f.volume)}</b></Td>
                <Td>{f.uploadedByName}</Td>
                <Td className="whitespace-nowrap">{fmtDT(f.createdAt)}</Td>
                <Td right>
                  <Btn variant="danger" className="h-7 px-2" onClick={() => { setError(null); setToDelete(f); }} testId={`button-cr-file-delete-${f.id}`} title={t("hl.cr.im.delete")}><Trash2 size={12} />{t("hl.cr.im.delete")}</Btn>
                </Td>
              </tr>
            );
          })}
        </Table>
      )}
      <Modal open={!!toDelete} onClose={() => !del.isPending && setToDelete(null)} title={t("hl.cr.im.deleteTitle")}>
        {toDelete && (
          <>
            <p className="text-[13px] text-[#30465f]" data-testid="text-cr-delete-confirm">{t("hl.cr.im.deleteText", { file: toDelete.fileName, contractor: toDelete.contractorName, rows: fmtNum(toDelete.rowCount) })}</p>
            <FormError message={error} />
            <ModalFooter>
              <Btn onClick={() => setToDelete(null)} disabled={del.isPending} testId="button-cr-delete-cancel">{t("common.cancel")}</Btn>
              <Btn variant="danger" onClick={() => del.mutate({ id: toDelete.id })} disabled={del.isPending} testId="button-cr-delete-confirm"><Trash2 size={12} />{del.isPending ? t("app.loading") : t("hl.cr.im.delete")}</Btn>
            </ModalFooter>
          </>
        )}
      </Modal>
    </Section>
  );
}

export default function ContractorImport() {
  return (
    <Page title={t("hl.cr.im.title")} sub={t("hl.cr.im.sub")}>
      <SourceNote />
      <Wizard />
      <History />
    </Page>
  );
}
