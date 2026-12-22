import { CatalogCheck } from "@/components/sb/catalog-check";
import { VerifiedRegister } from "@/components/sb/verified-register";
import { writing } from "@/components/sb/writing-assist";
import { mappedWritingKind } from "@/lib/writing";
import { createContext, useContext, useEffect, useState } from "react";
import { Link, useSearch } from "wouter";
import { refreshScale } from "@/lib/live-updates";
import { useQueryClient } from "@tanstack/react-query";
import { Download, FileSpreadsheet, Plus, Trash2, X } from "lucide-react";
import {
  getGetDailyDigestQueryKey, getGetImportQueryKey, getListImportsQueryKey,
  getListImportTypeLabelsQueryKey,
  useAttachImportFile, useDecideImportRows, useDeleteImport, useFixImportRows, useGetImport,
  useListImports, useListImportRows, useListImportTypeLabels, useListImportPeriodTotals,
  useRunImport, useUpdateImportSheet, useUploadImport, useValidateImport,
  useGetInitialReset, useRunInitialReset, getGetInitialResetQueryKey, useGetScaleWipe, useRunScaleWipe, getGetScaleWipeQueryKey,
  type ImportDepartment, type ImportRow, type ImportRowOutcome, type ImportSession, type ImportSheet, type ImportSheetInput,
} from "@workspace/api-client-react";
import { Progress } from "@/components/ui/progress";
import { useLabels } from "@/lib/meta";
import { useAuth } from "@/lib/auth";
import { apiBase, apiErrorMessage, fmtDT, fmtKg, fmtNum } from "@/lib/format";
import { getLang, t, tk } from "@/i18n";
import { OperationDialog } from "@/dasinma/operations";
import { qty } from "@/dasinma/shared";
import { Btn, EmptyState, ErrorState, Field, FormError, Input, Modal, ModalFooter, Page, Pill, Section, SkeletonRows, btnClass } from "@/components/sb/ui";

const statusTone: Record<string, string> = { uploaded: "archive_import", validated: "onsite", running: "pending", done: "active", failed: "cancelled" };

/**
 * The same import flow serves two departments: the weighbridge archive and
 * the historical workbooks of Daşınma. What differs — the target fields, the
 * wording and where a doubtful row is decided — follows the department.
 */
const Department = createContext<ImportDepartment>("scale");
const useHauling = () => useContext(Department) === "hauling";

export default function Imports() {
  return <ImportsScreen department="scale" />;
}

/** «Tarixi Excel idxalı» of Daşınma; `?id=` opens one import (the link from a source row). */
export function HaulingImports() {
  return <ImportsScreen department="hauling" />;
}

function ImportsScreen({ department }: { department: ImportDepartment }) {
  const { session } = useAuth();
  const hauling = department === "hauling";
  const linked = Number(new URLSearchParams(useSearch()).get("id"));
  const [activeId, setActiveId] = useState<number | null>(hauling && Number.isInteger(linked) && linked > 0 ? linked : null);
  const [wizard, setWizard] = useState(activeId !== null);
  const list = useListImports({ department }, { query: { queryKey: getListImportsQueryKey({ department }),
    refetchOnWindowFocus: true,
    refetchInterval: q => q.state.data?.some(s => s.status === "running") ? 5000 : 30000 } });
  return (
    <Department.Provider value={department}>
    <Page title={hauling ? t("hlh.title") : t("imp.title")} sub={hauling ? t("hlh.intro") : t("hist.intro")} actions={<Btn variant="primary" onClick={() => { setActiveId(null); setWizard(true); }} testId="button-new-import"><Plus size={13} />{t("imp.new")}</Btn>}>
      {!hauling && window.location.hostname === "test.sbconstruction.az" && <VerifiedRegister onOpen={id=>{setActiveId(id);setWizard(true);void list.refetch();}} />}
      {!hauling && session?.user.role === "super_admin" && <CatalogCheck />}
      {wizard && <Wizard key={activeId ?? "new"} id={activeId} setId={setActiveId} onClose={() => setWizard(false)} />}
      <Section title={t("imp.sessions")} className="mt-3">
        {list.isLoading ? <SkeletonRows /> : list.isError ? <ErrorState onRetry={() => list.refetch()} /> : !list.data?.length ? <EmptyState title={t("imp.empty")} icon={<FileSpreadsheet size={20} />} /> : (
          <div className="overflow-x-auto"><table className="sb-table w-full">
            <thead><tr>{[t("imp.file"), t("common.status"), t("imp.rows"), t("imp.imported"), t("imp.uploadedBy"), t("common.createdAt")].map((h) => <th key={h} className="px-4 py-2">{h}</th>)}</tr></thead>
            <tbody>{list.data.map((s) => <tr key={s.id} className="sb-click" onClick={() => { setActiveId(s.id); setWizard(true); }} data-testid={`row-import-${s.id}`}>
              <td className="px-4 py-3"><button className="font-semibold text-[#1e6fd9]" data-testid={`button-open-import-${s.id}`}>{s.fileName}</button></td>
              <td className="px-4"><Pill tone={statusTone[s.status]}>{tk("imp.st", s.status)}</Pill></td>
              <td className="px-4">{fmtNum(s.totalRows)}</td><td className="px-4">{fmtNum(s.counts.records)}</td><td className="px-4">{s.uploadedByName}</td><td className="px-4">{fmtDT(s.createdAt)}</td>
            </tr>)}</tbody>
          </table></div>
        )}
      </Section>
      {!hauling && session.user.role === "super_admin" && <InitialReset />}
      {!hauling && (session.user.role === "super_admin" || session.user.role === "admin") && <ScaleWipe />}
    </Page>
    </Department.Provider>
  );
}

function Wizard({ id, setId, onClose }: { id: number | null; setId: (id: number) => void; onClose: () => void }) {
  const qc = useQueryClient();
  const department = useContext(Department);
  const hauling = department === "hauling";
  const ns = hauling ? "hlh" : "hist";
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [existing, setExisting] = useState<number | null>(null);
  const [confirmRun, setConfirmRun] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const withdraw = useDeleteImport();
  const [dirtySheets, setDirtySheets] = useState<Set<number>>(new Set());
  const sess = useGetImport(id ?? 0, { query: { enabled: id !== null, queryKey: getGetImportQueryKey(id ?? 0), refetchInterval: (q) => (q.state.data as ImportSession | undefined)?.status === "running" ? 1000 : false } });
  // A saved link may reference an import belonging to a different department.
  const s = sess.data?.department === department ? sess.data : undefined;
  const upload = useUploadImport();
  const attach = useAttachImportFile();
  const validate = useValidateImport();
  const run = useRunImport();
  const busy = upload.isPending || attach.isPending || validate.isPending || run.isPending || withdraw.isPending || s?.status === "running";
  const refresh = () => {
    if (id) void qc.invalidateQueries({ queryKey: getGetImportQueryKey(id) });
    void qc.invalidateQueries({ queryKey: getListImportsQueryKey({ department }) });
    if (id) void qc.invalidateQueries({ queryKey: ["/api/import-rows", { sessionId: id }] });
    void qc.invalidateQueries({ queryKey: getGetDailyDigestQueryKey({ scope: department }) });
    if (hauling) {
      void qc.invalidateQueries({ predicate: q => typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith("/api/hauling/") });
    } else {
      void refreshScale(qc);
    }
  };
  useEffect(() => {
    if (s?.status === "done" || s?.status === "failed") refresh();
  }, [s?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const received = (r: ImportSession) => { qc.setQueryData(getGetImportQueryKey(r.id), r); void qc.invalidateQueries({ queryKey: getListImportsQueryKey({ department }) }); setErr(null); };
  const fail = (e: unknown) => setErr(apiErrorMessage(e));
  const doUpload = () => {
    if (!file) return;
    setErr(null); setExisting(null);
    upload.mutate({ data: { file }, params: { department } }, {
      onSuccess: (r) => { received(r); setId(r.id); },
      onError: (e) => { fail(e); const n = (e as { data?: { existingSessionId?: number } }).data?.existingSessionId; if (n) setExisting(n); },
    });
  };
  const p = s?.preview;
  return (
    <section className="sb-card p-4 space-y-4" data-testid="panel-import-wizard">
      <div className="flex items-center justify-between gap-3"><h2 className="sb-section">{s?.fileName ?? t("imp.new")}</h2><button onClick={onClose} aria-label={t("common.close")} data-testid="button-close-wizard"><X size={16} /></button></div>
      {!id ? (
        <div className="space-y-3 rounded-lg border-2 border-dashed border-[#c8d9ee] bg-[#f5f9fe] p-6">
          <label className={btnClass("default", "cursor-pointer")}>
            <input type="file" accept=".xlsx" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="input-import-file" />
            <FileSpreadsheet size={13} />{file ? file.name : t("hist.chooseFile")}
          </label>
          <div><Btn variant="primary" disabled={!file || busy} onClick={doUpload} testId="button-upload">{busy ? t("app.loading") : t("imp.upload")}</Btn></div>
          {existing && <Btn onClick={() => setId(existing)} testId="button-open-existing">{t("hist.openExisting")}</Btn>}
        </div>
      ) : sess.isLoading ? <SkeletonRows /> : sess.isError || !s ? <ErrorState onRetry={() => sess.refetch()} /> : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Pill tone={statusTone[s.status]}>{tk("imp.st", s.status)}</Pill>
            {s.hasFile && <a className={btnClass("default")} href={`${apiBase}/imports/${s.id}/file`} data-testid="link-source-file"><Download size={13} />{t("hist.originalFile")}</a>}
            <a className={btnClass("default")} href={`${apiBase}/imports/${s.id}/report`} data-testid="link-import-report"><Download size={13} />{t("imp.report")}</a>
            {hauling && <Btn variant="danger" className="ml-auto" disabled={busy} onClick={() => setWithdrawing(true)} testId="button-withdraw-import"><Trash2 size={13} />{t("hlh.withdraw")}</Btn>}
          </div>
          {!s.hasFile && <div className="rounded border border-[#f0dfb8] bg-[#fff8e8] p-3 space-y-2">
            <p className="text-[13.5px]">{t("hist.noFile")}</p>
            <label className={btnClass("default", busy ? "pointer-events-none opacity-50" : "cursor-pointer")}>
              <input type="file" accept=".xlsx" className="hidden" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) attach.mutate({ id: s.id, data: { file: f } }, { onSuccess: received, onError: fail }); e.target.value = ""; }} data-testid="input-attach-file" />
              <FileSpreadsheet size={13} />{attach.isPending ? t("app.loading") : t("hist.attachFile")}
            </label>
          </div>}
          <div className="space-y-3">{s.sheets.map((sheet) => <SheetEditor key={`${sheet.id}-${sheet.headerRowNo}`} sheet={sheet} sessionId={s.id} busy={busy} onSaved={received} onDirty={(dirty) => setDirtySheets((prev) => { const next = new Set(prev); if (dirty) next.add(sheet.id); else next.delete(sheet.id); return next; })} />)}</div>
          {dirtySheets.size > 0 && <p className="text-[13.5px] text-[#8a5f12]" role="status">{t("hist.unsaved")}</p>}
          <div className="flex flex-wrap gap-2">
            <Btn onClick={() => { setErr(null); validate.mutate({ id: s.id }, { onSuccess: received, onError: fail }); }} disabled={busy || dirtySheets.size > 0 || !s.sheets.some((x) => x.selected)} testId="button-validate">{validate.isPending ? t("app.loading") : t("imp.validate")}</Btn>
            {p && <Btn variant="primary" onClick={() => setConfirmRun(true)} disabled={busy || dirtySheets.size > 0} testId="button-run-import">{s.status === "failed" ? t("hist.resume") : t("imp.run")}</Btn>}
          </div>
          {p && <div data-testid="panel-import-preview" className="space-y-3">
            <p className="text-[13.5px] text-[#60758e]">{hauling ? t("hlh.previewNote") : t("hist.previewNote")}</p>
            <Counts counts={p} ns={ns} />
            {!hauling && Object.keys(p.byType).length > 0 && <div className="flex flex-wrap gap-3 text-[13.5px]">{Object.entries(p.byType).map(([k, n]) => <span key={k}>{tk("op", k)}: <b>{fmtNum(n)}</b></span>)}</div>}
            {[...p.reasons, ...p.warnings].map((x, i) => <p className="text-[12.5px] text-[#8a5f12]" key={i}>{x.label} · {fmtNum(x.count)}</p>)}
          </div>}
          {s.status === "running" && <div data-testid="panel-import-progress" className="space-y-2"><p className="text-[13.5px]">{t("imp.running", { p: s.progress })}</p><Progress value={s.progress} /></div>}
          {s.error && <FormError message={s.error} />}
          <Section title={t("hist.results")}><div className="px-4 pb-4"><Counts counts={s.counts} ns={ns} />{s.reasons.map((x) => <p key={`${x.outcome}-${x.code}`} className="mt-2 text-[12.5px]">{x.label} · {fmtNum(x.count)}</p>)}</div></Section>
          <Rows session={s} busy={busy} onChanged={refresh} />
          {s.periodTotals > 0 && <PeriodTotals sessionId={s.id} />}
        </>
      )}
      <FormError message={err} />
      <Modal open={confirmRun} onClose={() => setConfirmRun(false)} title={t("imp.run")} description={hauling ? t("hlh.runConfirm") : t("hist.runConfirm")}>
        {p && <Counts counts={p} ns={ns} />}
        <ModalFooter><Btn onClick={() => setConfirmRun(false)}>{t("common.cancel")}</Btn><Btn variant="primary" disabled={busy} onClick={() => { if (s) run.mutate({ id: s.id, data: { retryErrors: true } }, { onSuccess: (r) => { received(r); setConfirmRun(false); }, onError: (e) => { fail(e); setConfirmRun(false); } }); }} testId="button-confirm-import">{t("common.confirm")}</Btn></ModalFooter>
      </Modal>
      <Modal open={withdrawing} onClose={() => { if (!withdraw.isPending) setWithdrawing(false); }} title={t("hlh.withdrawTitle")} description={t("hlh.withdrawText", { file: s?.fileName ?? "" })}>
        <ModalFooter><Btn disabled={withdraw.isPending} onClick={() => setWithdrawing(false)}>{t("common.cancel")}</Btn><Btn variant="danger" disabled={withdraw.isPending} onClick={() => { if (!s) return; setErr(null); withdraw.mutate({ id: s.id }, { onSuccess: () => { setWithdrawing(false); qc.removeQueries({ queryKey: getGetImportQueryKey(s.id) }); refresh(); onClose(); }, onError: (e) => { fail(e); setWithdrawing(false); } }); }} testId="button-confirm-withdraw">{withdraw.isPending ? t("app.loading") : t("hlh.withdraw")}</Btn></ModalFooter>
      </Modal>
    </section>
  );
}

function Counts({ counts, ns }: { counts: { rows: number; records: number; errors: number; review: number; duplicates: number; totals: number; notes: number }; ns: string }) {
  return <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">{(["rows", "records", "errors", "review", "duplicates", "totals", "notes"] as const).map((key) => <div key={key} className="rounded border border-[#e3eaf3] bg-[#f9fbfe] p-3"><div className="text-[11.5px] text-[#60758e]">{tk(`${ns}.count`, key)}</div><b className="text-[25px]">{fmtNum(counts[key])}</b></div>)}</div>;
}

function SheetEditor({ sheet, sessionId, busy, onSaved, onDirty }: { sheet: ImportSheet; sessionId: number; busy: boolean; onSaved: (s: ImportSession) => void; onDirty: (dirty: boolean) => void }) {
  const L = useLabels();
  const hauling = useHauling();
  const [f, setF] = useState<ImportSheetInput>({ selected: sheet.selected, kind: sheet.kind, headerRowNo: sheet.headerRowNo, mapping: { ...sheet.mapping }, typeMapping: { ...sheet.typeMapping }, defaultType: sheet.defaultType, weightUnit: sheet.weightUnit, totalUnit: sheet.totalUnit, saveAsDefault: false });
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(() => JSON.stringify(f));
  const dirty = JSON.stringify(f) !== saved;
  useEffect(() => { onDirty(dirty); }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDirty(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useUpdateImportSheet();
  // Record types are a matter of the weighbridge archive only.
  const types = useListImportTypeLabels(sessionId, sheet.id, { query: { enabled: !hauling, queryKey: getListImportTypeLabelsQueryKey(sessionId, sheet.id) } });
  const locked = busy || save.isPending;
  const targets = f.kind !== "detail" ? L.meta?.importTotalTargets : hauling ? L.meta?.haulingImportTargets : L.meta?.importTargets;
  const changedHeader = f.headerRowNo !== sheet.headerRowNo;
  return <details className="rounded-lg border border-[#d8e3ef]" data-testid={`sheet-${sheet.id}`}>
    <summary className="cursor-pointer p-3 text-[13.5px] font-semibold">{sheet.name ?? t("hist.unknownSheet")} · {fmtNum(sheet.totalRows)} {t("imp.rows")} · {sheet.selected ? t("hist.selected") : t("hist.notSelected")}</summary>
    <div className="space-y-3 border-t border-[#e3eaf3] p-3">
      {sheet.locked && <p className="text-[12.5px] text-[#8a5f12]">{hauling ? t("hlh.locked") : t("hist.locked")}</p>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={f.selected} disabled={locked || sheet.locked} onChange={(e) => setF({ ...f, selected: e.target.checked })} />{t("hist.takeSheet")}</label>
        <Field label={t("hist.sheetKind")}><select className="sb-input" value={f.kind} disabled={locked || sheet.locked} onChange={(e) => setF({ ...f, kind: e.target.value as ImportSheetInput["kind"] })}><option value="detail">{t("hist.detail")}</option><option value="period_totals">{t("hist.periodTotals")}</option></select></Field>
        <Field label={t("hist.headerRow")}><Input type="number" min={1} value={f.headerRowNo} disabled={locked || sheet.locked} onChange={(e) => setF({ ...f, headerRowNo: Number(e.target.value) })} /></Field>
        {hauling
          ? <Field label={f.kind === "detail" ? t("hlh.sheetUnit") : t("hist.totalUnit")}><Input {...writing("unit")} value={f.totalUnit ?? ""} disabled={locked || sheet.locked} onChange={(e) => setF({ ...f, totalUnit: e.target.value || null })} data-testid={`input-sheet-unit-${sheet.id}`} /></Field>
          : <Field label={t("hist.weightUnit")}><select className="sb-input" value={f.weightUnit} disabled={locked || sheet.locked} onChange={(e) => setF({ ...f, weightUnit: e.target.value as "kg" | "ton" })}><option value="kg">{t("common.kg")}</option><option value="ton">{t("common.ton")}</option></select></Field>}
      </div>
      {changedHeader && <p className="text-[13.5px] text-[#8a5f12]">{t("hist.headerChanged")}</p>}
      <div className="overflow-x-auto max-h-[370px]"><table className="sb-table w-full"><thead><tr><th className="px-3 py-2">{t("imp.header")}</th><th className="px-3">{t("imp.sample")}</th><th className="px-3">{t("imp.field")}</th></tr></thead><tbody>{sheet.headers.map((h, i) => <tr key={i}>
        <td className="px-3 py-2 font-semibold">{h || "—"}</td><td className="max-w-[250px] truncate px-3">{sheet.sampleRows.slice(0, 3).map((r) => r[i]).filter(Boolean).join(" · ") || "—"}</td><td className="px-3"><select className="sb-input min-w-[190px]" aria-label={`${t("imp.field")}: ${h}`} value={f.mapping[h] ?? ""} disabled={locked || sheet.locked || changedHeader} onChange={(e) => setF({ ...f, mapping: { ...f.mapping, [h]: e.target.value } })} data-testid={`select-mapping-${sheet.id}-${i}`}><option value="">{t("imp.ignore")}</option>{targets?.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select></td>
      </tr>)}</tbody></table></div>
      {!hauling && <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("hist.defaultType")}><select className="sb-input" value={f.defaultType ?? ""} disabled={locked} onChange={(e) => setF({ ...f, defaultType: (e.target.value || null) as ImportSheetInput["defaultType"] })}><option value="">{t("hist.undecided")}</option>{L.meta?.operationTypes.filter((x) => x.key !== "unassigned").map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select></Field>
        {f.kind === "period_totals" && <Field label={t("hist.totalUnit")}><Input {...writing("unit")} value={f.totalUnit ?? ""} disabled={locked || sheet.locked} onChange={(e) => setF({ ...f, totalUnit: e.target.value || null })} /></Field>}
      </div>}
      {hauling ? null : types.isError ? <ErrorState onRetry={() => types.refetch()} /> : !!types.data?.length && <div className="space-y-2"><p className="text-[13.5px] font-semibold">{t("hist.typeMapping")}</p>{types.data.map((x) => <label key={x.label} className="grid items-center gap-2 text-[12.5px] sm:grid-cols-2"><span>{x.label || t("hist.emptyCell")} · {fmtNum(x.rows)}</span><select className="sb-input" value={f.typeMapping[x.label] ?? x.suggestion ?? ""} disabled={locked} onChange={(e) => setF({ ...f, typeMapping: { ...f.typeMapping, [x.label]: e.target.value } })}><option value="">{t("hist.undecided")}</option>{L.meta?.operationTypes.filter((o) => o.key !== "unassigned").map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select></label>)}</div>}
      <label className="flex items-center gap-2 text-[12.5px]"><input type="checkbox" disabled={locked} checked={f.saveAsDefault ?? false} onChange={(e) => setF({ ...f, saveAsDefault: e.target.checked })} />{t("imp.saveDefault")}</label>
      <Btn disabled={locked || !Number.isInteger(f.headerRowNo) || f.headerRowNo < 1} onClick={() => { setErr(null); save.mutate({ id: sessionId, sheetId: sheet.id, data: f }, { onSuccess: (s) => { const fresh = s.sheets.find((x) => x.id === sheet.id); if (fresh) { const next = { ...f, headerRowNo: fresh.headerRowNo, mapping: fresh.mapping, typeMapping: fresh.typeMapping }; setF(next); setSaved(JSON.stringify(next)); } onDirty(false); onSaved(s); }, onError: (e) => setErr(apiErrorMessage(e)) }); }} testId={`button-save-sheet-${sheet.id}`}>{save.isPending ? t("app.loading") : t("hist.saveSheet")}</Btn>
      <FormError message={err} />
    </div>
  </details>;
}

function Rows({ session: s, busy, onChanged }: { session: ImportSession; busy: boolean; onChanged: () => void }) {
  const [outcome, setOutcome] = useState<ImportRowOutcome>("error");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<ImportRow | null>(null);
  const [deciding, setDeciding] = useState<{ row: ImportRow; decision: "same" | "separate" } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const hauling = useHauling();
  const ns = hauling ? "hlh" : "hist";
  const [opened, setOpened] = useState<number | null>(null);
  const decide = useDecideImportRows();
  const q = useListImportRows({ sessionId: s.id, outcome, page, pageSize: 20 }, { query: { refetchInterval: busy ? 2000 : false } });
  const refresh = () => { onChanged(); void q.refetch(); };
  return <Section title={t("hist.sourceRows")}>
    <div className="space-y-3 px-4 pb-4">
      <select aria-label={t("common.status")} className="sb-input" style={{ width: "auto" }} value={outcome} onChange={(e) => { setOutcome(e.target.value as ImportRowOutcome); setPage(1); }} data-testid="select-import-outcome">{(["error", "review", "record", "duplicate", "total", "note"] as const).map((x) => <option value={x} key={x}>{tk(`${ns}.outcome`, x)}</option>)}</select>
      {q.isLoading ? <SkeletonRows /> : q.isError ? <ErrorState onRetry={() => q.refetch()} /> : !q.data?.items.length ? <EmptyState title={t("hist.noRows")} /> : <div className="space-y-2">{q.data.items.map((row) => {
        const sheet = s.sheets.find((x) => x.id === row.sheetId);
        return <div key={row.id} className="rounded border border-[#e3eaf3] p-3 text-[13.5px]" data-testid={`import-row-${row.id}`}>
          <div className="flex flex-wrap justify-between gap-2"><b>{sheet?.name ?? t("hist.unknownSheet")} · {t("imp.row")} {row.rowNo}</b><Pill tone={row.outcome === "error" ? "cancelled" : row.outcome === "review" ? "pending" : "active"}>{row.outcome ? tk(`${ns}.outcome`, row.outcome) : "—"}</Pill></div>
          {row.reason && <p className="my-2 text-[#8a5f12]">{row.reason}</p>}
          {row.warnings.map((w, i) => <p key={i} className="text-[#8a5f12]">{w.message}</p>)}
          {row.match && <div className="my-2 rounded bg-[#f3f7fc] p-2"><Link className="font-semibold text-[#1e6fd9]" href={`/records/${row.match.id}`}>#{row.match.id} · {row.match.plateNumber || "—"}</Link><p>{fmtDT(row.match.date)} · {row.match.documentNo ?? "—"} · {fmtKg(row.match.netKg ?? row.match.documentWeightKg)} {t("common.kg")}</p><p>{row.match.fileName} · {row.match.sheetName} · {row.match.rowNo}</p></div>}
          <details className="my-2"><summary className="cursor-pointer text-[#60758e]">{t("hist.cells")}</summary><div className="mt-2 grid gap-2 sm:grid-cols-2">{row.cells.map((cell, i) => <div key={i} className="break-words"><span className="text-[#60758e]">{sheet?.headers[i] || `#${i + 1}`}: </span>{cell || "—"}{row.fixes?.[String(i)] !== undefined && <b className="ml-2 text-[#26775e]">→ {row.fixes[String(i)] || t("hist.emptyCell")}</b>}</div>)}</div></details>
          <div className="flex flex-wrap gap-2">
            {row.outcome === "error" && <Btn disabled={busy} onClick={() => setEditing(row)} testId={`button-fix-row-${row.id}`}>{t("hist.fix")}</Btn>}
            {row.outcome === "review" && hauling && <><span className="basis-full text-[#60758e]">{t("hlh.reviewNote")}</span><Link className={btnClass("default")} href="/dasinma/yoxlama" data-testid={`link-review-${row.id}`}>{t("hlh.openReviews")}</Link></>}
            {row.operationId && <Btn onClick={() => setOpened(row.operationId)} testId={`button-open-operation-${row.id}`}>{t("hlh.openOperation")}</Btn>}
            {row.outcome === "review" && !hauling && <><Btn disabled={busy || decide.isPending} onClick={() => setDeciding({ row, decision: "same" })} testId={`button-same-${row.id}`}>{t("hist.same")}</Btn><Btn disabled={busy || decide.isPending} onClick={() => setDeciding({ row, decision: "separate" })} testId={`button-separate-${row.id}`}>{t("hist.separate")}</Btn></>}
            {row.recordId && <Link className={btnClass("default")} href={`/records/${row.recordId}`}>{t("hist.openRecord")} #{row.recordId}</Link>}
          </div>
        </div>;
      })}</div>}
      {q.data && q.data.total > 20 && <div className="flex items-center justify-between gap-3"><Btn disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("hist.previous")}</Btn><span className="text-[13.5px]">{page} / {Math.ceil(q.data.total / 20)}</span><Btn disabled={page * 20 >= q.data.total} onClick={() => setPage(page + 1)}>{t("hist.next")}</Btn></div>}
      <FormError message={err} />
      {editing && <FixRow row={editing} session={s} onClose={() => setEditing(null)} onChanged={refresh} />}
      {hauling && <OperationDialog id={opened} onClose={() => setOpened(null)} />}
      <Modal open={!!deciding} onClose={() => setDeciding(null)} title={deciding?.decision === "same" ? t("hist.same") : t("hist.separate")} description={deciding?.decision === "same" ? t("hist.sameConfirm") : t("hist.separateConfirm")}>
        {deciding && <p className="text-[13.5px]">{t("imp.row")} {deciding.row.rowNo} · {deciding.row.reason}</p>}
        <ModalFooter><Btn onClick={() => setDeciding(null)}>{t("common.cancel")}</Btn><Btn variant="primary" disabled={decide.isPending} onClick={() => { if (!deciding) return; setErr(null); decide.mutate({ id: s.id, data: { ids: [deciding.row.id], decision: deciding.decision } }, { onSuccess: () => { refresh(); setDeciding(null); }, onError: (e) => { setErr(apiErrorMessage(e)); setDeciding(null); } }); }} testId="button-confirm-row-decision">{t("common.confirm")}</Btn></ModalFooter>
      </Modal>
    </div>
  </Section>;
}

function FixRow({ row, session: s, onClose, onChanged }: { row: ImportRow; session: ImportSession; onClose: () => void; onChanged: () => void }) {
  const sheet = s.sheets.find((x) => x.id === row.sheetId);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(row.cells.map((cell, i) => [String(i), row.fixes?.[String(i)] ?? cell])));
  const [err, setErr] = useState<string | null>(null);
  const fix = useFixImportRows();
  return <Modal open onClose={onClose} title={t("hist.fix")} description={t("hist.fixNote")} wide>
    <div className="max-h-[60vh] overflow-y-auto grid gap-3 sm:grid-cols-2">{row.cells.map((cell, i) => {
      const header = sheet?.headers[i];
      const target = header ? sheet?.mapping[header] : undefined;
      return <Field key={i} label={header || "#" + (i + 1)} hint={t("hist.original") + ": " + (cell || "—")}>
        <Input {...writing(mappedWritingKind(target))} value={values[String(i)] ?? ""}
          onChange={(e) => setValues({ ...values, [String(i)]: e.target.value })} data-testid={"input-fix-" + i} />
      </Field>;
    })}</div>
    <FormError message={err} />
    <ModalFooter><Btn onClick={onClose}>{t("common.cancel")}</Btn><Btn variant="primary" disabled={fix.isPending} onClick={() => {
      const fixes: Record<string, string | null> = {};
      row.cells.forEach((cell, i) => { const k = String(i); if (values[k] !== (row.fixes?.[k] ?? cell)) fixes[k] = values[k] === cell ? null : values[k]; });
      fix.mutate({ id: s.id, data: { ids: [row.id], fixes } }, { onSuccess: () => { onChanged(); onClose(); }, onError: (e) => setErr(apiErrorMessage(e)) });
    }} testId="button-reprocess-row">{fix.isPending ? t("app.loading") : t("hist.reprocess")}</Btn></ModalFooter>
  </Modal>;
}

function PeriodTotals({ sessionId }: { sessionId: number }) {
  const q = useListImportPeriodTotals(sessionId);
  const hauling = useHauling();
  return <Section title={t("hist.periodTotals")}><div className="px-4 pb-4"><p className="mb-3 text-[12.5px] text-[#60758e]">{hauling ? t("hlh.totalsNote") : t("hist.totalsNote")}</p>{q.isLoading ? <SkeletonRows /> : q.isError ? <ErrorState onRetry={() => q.refetch()} /> : q.data?.map((x) => <div key={x.id} className="border-t border-[#e3eaf3] py-2 text-[13.5px]">{x.periodLabel} · {x.label} · <b>{hauling ? qty(x.value) : fmtKg(x.value)} {x.unitText}</b><p className="text-[11.5px] text-[#60758e]">{x.sheetName} · {t("imp.row")} {x.rowNo}</p></div>)}</div></Section>;
}

function InitialReset() {
  const qc = useQueryClient();
  const q = useGetInitialReset();
  const reset = useRunInitialReset();
  const [phrase, setPhrase] = useState("");
  const [restore, setRestore] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const d = q.data;
  const ready = !!d && !d.done && !d.importRunning && d.exportFresh && downloaded && restore && phrase === d.phrase && !reset.isPending && !exporting;
  const exportAll = async () => {
    setErr(null); setExporting(true); setDownloaded(false);
    try {
      const response = await fetch(`${apiBase}/system/initial-reset/export`, { credentials: "include", headers: { "X-Language": getLang() } });
      if (!response.ok) throw { status: response.status, data: await response.json().catch(() => null) };
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = "SeaBreeze-ilkin-kecid.xlsx"; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      // The export counts once the server has written it down — on another server process that can be a moment after the last byte.
      let fresh = (await q.refetch()).data?.exportFresh;
      for (let i = 0; i < 5 && !fresh; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        fresh = (await q.refetch()).data?.exportFresh;
      }
    } catch (e) { setErr(apiErrorMessage(e)); } finally { setExporting(false); }
  };
  return <details className="sb-card mt-3 border-[#e8c5c1]" data-testid="panel-initial-reset">
    <summary className="cursor-pointer p-4 text-[13.5px] font-bold text-[#a0443f]">{t("hist.resetTitle")}</summary>
    <div className="space-y-3 px-4 pb-4">
      {q.isLoading ? <SkeletonRows /> : q.isError || !d ? <ErrorState onRetry={() => q.refetch()} /> : d.done ? <p className="text-[13.5px]">{t("hist.resetDone")} · {fmtDT(d.doneAt)}</p> : <>
        <p className="rounded border border-[#e8c5c1] bg-[#fff4f2] p-3 text-[13.5px] text-[#a0443f]">{t("hist.resetWarning")}</p>
        <div className="grid gap-3 md:grid-cols-2">{[{ title: t("hist.removes"), rows: d.removes }, { title: t("hist.keeps"), rows: d.keeps }].map((group) => <div key={group.title} className="rounded border border-[#e3eaf3] p-3"><h3 className="mb-2 text-[13.5px] font-bold">{group.title}</h3>{group.rows.map((row) => <p className="flex justify-between gap-3 py-1 text-[12.5px]" key={row.key}><span>{row.label}</span><b>{fmtNum(row.count)}</b></p>)}</div>)}</div>
        <Btn disabled={exporting || reset.isPending || d.importRunning} onClick={exportAll} testId="button-reset-export"><Download size={13} />{exporting ? t("app.loading") : t("hist.fullExport")}</Btn>
        <label className="flex items-start gap-2 text-[13.5px]"><input type="checkbox" checked={downloaded} disabled={!d.exportFresh || exporting || reset.isPending} onChange={(e) => setDownloaded(e.target.checked)} data-testid="checkbox-reset-downloaded" />{t("hist.savedExport")}</label>
        <label className="flex items-start gap-2 text-[13.5px]"><input type="checkbox" checked={restore} disabled={reset.isPending} onChange={(e) => setRestore(e.target.checked)} data-testid="checkbox-restore-point" />{t("hist.restorePoint")}</label>
        <p className="text-[12.5px] text-[#60758e]">{t("hist.offlineBeforeReset")}</p>
        <Field label={t("hist.resetPhrase", { phrase: d.phrase })}><Input value={phrase} onChange={(e) => setPhrase(e.target.value)} disabled={reset.isPending} autoComplete="off" data-writing-off="" data-testid="input-reset-phrase" /></Field>
        {d.importRunning && <p className="text-[13.5px] text-[#8a5f12]">{t("hist.resetImportRunning")}</p>}
        <Btn variant="danger" disabled={!ready} onClick={() => setConfirm(true)} testId="button-initial-reset">{t("hist.resetTitle")}</Btn>
      </>}
      <FormError message={err} />
      <Modal open={confirm} onClose={() => { if (!reset.isPending) setConfirm(false); }} title={t("hist.resetTitle")} description={t("hist.resetWarning")}>
        <p className="text-[13.5px]">{t("hist.resetFinal")}</p>
        <ModalFooter><Btn disabled={reset.isPending} onClick={() => setConfirm(false)}>{t("common.cancel")}</Btn><Btn variant="danger" disabled={!ready} onClick={() => { setErr(null); reset.mutate({ data: { phrase, restorePointConfirmed: restore } }, { onSuccess: (r) => { qc.clear(); qc.setQueryData(getGetInitialResetQueryKey(), r); setConfirm(false); setPhrase(""); }, onError: (e) => { setErr(apiErrorMessage(e)); setConfirm(false); void q.refetch(); } }); }} testId="button-confirm-initial-reset">{reset.isPending ? t("app.loading") : t("common.confirm")}</Btn></ModalFooter>
      </Modal>
    </div>
  </details>;
}

/** Super Admin only: empties the Tərəzi data for good (after a restore point); it can be run again. */
function ScaleWipe() {
  const qc = useQueryClient();
  const q = useGetScaleWipe();
  const wipe = useRunScaleWipe();
  const [phrase, setPhrase] = useState("");
  const [restore, setRestore] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const d = q.data;
  const ready = !!d && !d.importRunning && restore && phrase === d.phrase && !wipe.isPending;
  const rows = (list: { key: string; label: string; count: number }[]) => (
    <table className="sb-table w-full text-[13px]"><tbody>
      {list.map((c) => <tr key={c.key}><td className="px-3 py-1">{c.label}</td><td className="px-3 py-1 text-right font-semibold tabular-nums" data-testid={`text-wipe-${c.key}`}>{fmtNum(c.count)}</td></tr>)}
    </tbody></table>
  );
  return <details className="sb-card mt-3 border-[#e8c5c1]" data-testid="panel-scale-wipe">
    <summary className="cursor-pointer p-4 text-[13.5px] font-bold text-[#a0443f]">{t("wipe.title")}</summary>
    <div className="space-y-3 border-t border-[#e8c5c1] p-4">
      {q.isLoading ? <SkeletonRows /> : q.isError || !d ? <ErrorState onRetry={() => q.refetch()} /> : <>
        <p className="rounded border border-[#e8c5c1] bg-[#fff4f2] p-3 text-[13.5px] text-[#a0443f]">{t("wipe.warning")}</p>
        {d.lastWipedAt && <p className="text-[13px]" data-testid="text-wipe-last">{t("wipe.last", { at: fmtDT(d.lastWipedAt) })}</p>}
        {done && <p className="text-[13.5px] font-semibold text-[#26775e]" data-testid="text-wipe-done">{t("wipe.done")}</p>}
        <div className="grid gap-3 md:grid-cols-2">
          <div><div className="sb-label mb-1">{t("wipe.removes")}</div>{rows(d.removes)}</div>
          <div><div className="sb-label mb-1">{t("wipe.keeps")}</div>{rows(d.keeps)}</div>
        </div>
        <label className="flex items-start gap-2 text-[13.5px]"><input type="checkbox" checked={restore} disabled={wipe.isPending} onChange={(e) => setRestore(e.target.checked)} data-testid="checkbox-wipe-restore" />{t("hist.restorePoint")}</label>
        <Field label={t("hist.resetPhrase", { phrase: d.phrase })}><Input value={phrase} onChange={(e) => setPhrase(e.target.value)} disabled={wipe.isPending} autoComplete="off" data-writing-off="" data-testid="input-wipe-phrase" /></Field>
        {d.importRunning && <p className="text-[13.5px] text-[#8a5f12]">{t("hist.resetImportRunning")}</p>}
        <Btn variant="danger" disabled={!ready} onClick={() => setConfirm(true)} testId="button-scale-wipe">{t("wipe.title")}</Btn>
      </>}
      <FormError message={err} />
      <Modal open={confirm} onClose={() => { if (!wipe.isPending) setConfirm(false); }} title={t("wipe.title")} description={t("wipe.warning")}>
        <p className="text-[13.5px]">{t("wipe.final")}</p>
        <ModalFooter><Btn disabled={wipe.isPending} onClick={() => setConfirm(false)}>{t("common.cancel")}</Btn><Btn variant="danger" disabled={!ready} onClick={() => { setErr(null); wipe.mutate({ data: { phrase, restorePointConfirmed: restore } }, { onSuccess: (r) => { qc.clear(); qc.setQueryData(getGetScaleWipeQueryKey(), r); setConfirm(false); setPhrase(""); setRestore(false); setDone(true); }, onError: (e) => { setErr(apiErrorMessage(e)); setConfirm(false); void q.refetch(); } }); }} testId="button-confirm-scale-wipe">{wipe.isPending ? t("app.loading") : t("common.confirm")}</Btn></ModalFooter>
      </Modal>
    </div>
  </details>;
}
