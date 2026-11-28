import { useEffect, useMemo, useState } from "react";
import { Link, useSearch } from "wouter";
import { Search, X } from "lucide-react";
import { getListContractorReportRowsQueryKey, useListContractorReportRows } from "@workspace/api-client-react";
import { Page, Pager } from "@/components/sb/ui";
import { fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { DataState, ExportButtons, PrintHeader, Select, Table, Td, buildQuery, fmtD, qty } from "../../shared";
import { CR_BASE, ReportPeriodPicker, SourceNote, useContractorFilters, useReportPeriod } from "./shared";

const PAGE_SIZE = 50;

export default function ContractorRows() {
  // Links from the summary / import screens preselect filters through the query string.
  const search = useSearch();
  const initial = useMemo(() => new URLSearchParams(search), [search]);
  const period = useReportPeriod(initial.get("dateFrom") && initial.get("dateTo") ? "custom" : "all");
  const [contractor, setContractor] = useState(initial.get("contractor") ?? "");
  const [project, setProject] = useState(initial.get("project") ?? "");
  const [category, setCategory] = useState(initial.get("category") ?? "");
  const [fileId, setFileId] = useState(initial.get("fileId") ?? "");
  const [plate, setPlate] = useState("");
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState({ plate: "", q: "" });
  const [page, setPage] = useState(1);
  const filters = useContractorFilters();

  useEffect(() => {
    const from = initial.get("dateFrom");
    const to = initial.get("dateTo");
    if (from && to) period.setCustom({ from, to });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on first render / link change
  }, [initial]);
  useEffect(() => {
    const id = setTimeout(() => setDebounced({ plate: plate.trim(), q: q.trim() }), 300);
    return () => clearTimeout(id);
  }, [plate, q]);
  useEffect(() => setPage(1), [debounced, period.range.from, period.range.to, contractor, project, category, fileId]);

  const base = {
    dateFrom: period.range.from,
    dateTo: period.range.to,
    contractor: contractor || undefined,
    project: project || undefined,
    category: category || undefined,
    fileId: fileId ? Number(fileId) : undefined,
    plate: debounced.plate || undefined,
    q: debounced.q || undefined,
  };
  const params = { ...base, page, pageSize: PAGE_SIZE };
  const list = useListContractorReportRows(params, { query: { queryKey: getListContractorReportRowsQueryKey(params), placeholderData: (prev) => prev } });
  const data = list.data;
  const exportPath = `/hauling/contractor-reports/rows/export${buildQuery(base)}`;
  const hasCategories = !!filters.data?.categories.length || !!category;
  const showFromTo = !!data?.items.some((r) => r.fromPlace || r.toPlace);
  const showCompany = !!data?.items.some((r) => r.companyName && r.companyName !== r.contractorName);

  return (
    <Page title={t("hl.cr.rw.title")} sub={t("hl.cr.rw.sub")} actions={<ExportButtons excelPath={exportPath} disabled={!data || data.total === 0} testId="cr-rows" />}>
      <PrintHeader title={t("hl.cr.rw.title")} from={period.range.from} to={period.range.to} />
      <SourceNote />
      <div className="no-print mb-3 flex flex-col gap-2">
        <ReportPeriodPicker period={period} />
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 basis-[200px]">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#8a99aa]" />
            <input className="sb-input h-[31px] pl-8" placeholder={t("hl.cr.f.search")} value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-cr-rows-search" />
          </label>
          <input className="sb-input h-[31px] w-[150px]" placeholder={t("hl.cr.f.plate")} value={plate} onChange={(e) => setPlate(e.target.value)} aria-label={t("hl.cr.f.plate")} data-testid="input-cr-rows-plate" />
          <Select value={contractor} onChange={setContractor} testId="select-cr-rows-contractor" ariaLabel={t("hl.cr.f.contractor")}>
            <option value="">{t("hl.cr.f.contractor")}: {t("common.all")}</option>
            {filters.data?.contractors.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
          <Select value={project} onChange={setProject} testId="select-cr-rows-project" ariaLabel={t("hl.cr.f.project")}>
            <option value="">{t("hl.cr.f.project")}: {t("common.all")}</option>
            {project && !filters.data?.projects.includes(project) && <option value={project}>{project}</option>}
            {filters.data?.projects.map((p) => <option key={p} value={p}>{p}</option>)}
          </Select>
          {hasCategories && (
            <Select value={category} onChange={setCategory} testId="select-cr-rows-category" ariaLabel={t("hl.cr.f.category")}>
              <option value="">{t("hl.cr.f.category")}: {t("common.all")}</option>
              {filters.data?.categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          )}
          {fileId && (
            <button type="button" onClick={() => setFileId("")} className="inline-flex h-[31px] items-center gap-1.5 rounded-md border border-[#c6daf3] bg-[#eaf2fd] px-2.5 text-[12px] font-semibold text-[#1e4f8f]" data-testid="button-cr-rows-clear-file" title={t("hl.cr.rw.clearFile")}>
              {t("hl.cr.rw.fileOnly", { id: fileId })} <X size={12} />
            </button>
          )}
        </div>
      </div>

      <section className="sb-card">
        {data && data.total > 0 && (
          <div className="flex items-center justify-between gap-2 border-b border-[#e7edf4] px-4 py-2.5 text-[12px] text-[#5a6d83]" data-testid="text-cr-rows-total">
            {t("hl.cr.rw.total", { n: fmtNum(data.total), trips: fmtNum(data.sumTrips), vol: qty(data.sumVolume) })}
          </div>
        )}
        <DataState isLoading={list.isLoading} isError={list.isError} refetch={() => void list.refetch()} empty={!!data && data.items.length === 0} emptyText={filters.data && filters.data.contractors.length === 0 ? t("hl.cr.noDataText") : t("hl.cr.noMatch")}>
          <Table
            head={[
              t("hl.cr.col.date"), t("hl.cr.col.contractor"), ...(showCompany ? [t("hl.cr.col.company")] : []), t("hl.cr.col.project"),
              ...(showFromTo ? [t("hl.cr.col.from"), t("hl.cr.col.to")] : []), t("hl.cr.col.plate"), t("hl.cr.col.trips"), t("hl.cr.col.volume"),
              ...(hasCategories ? [t("hl.cr.col.category")] : []), t("hl.cr.col.source"),
            ]}
            right={(() => {
              const plateIdx = 3 + (showCompany ? 1 : 0) + (showFromTo ? 2 : 0);
              return [plateIdx + 1, plateIdx + 2];
            })()}
            testId="table-cr-rows"
          >
            {data?.items.map((r) => (
              <tr key={r.id} data-testid={`row-cr-${r.id}`}>
                <Td>{fmtD(r.tripDate)}</Td>
                <Td><b>{r.contractorName}</b></Td>
                {showCompany && <Td className="text-[#5a6d83]">{r.companyName && r.companyName !== r.contractorName ? r.companyName : "—"}</Td>}
                <Td>{r.project ?? "—"}</Td>
                {showFromTo && <Td>{r.fromPlace ?? "—"}</Td>}
                {showFromTo && <Td>{r.toPlace ?? "—"}</Td>}
                <Td><b>{r.plateNumber}</b></Td>
                <Td right>{fmtNum(r.trips)}</Td>
                <Td right><b>{qty(r.volume)}</b></Td>
                {hasCategories && <Td>{r.category ? <span className="rounded bg-[#eef4fd] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#1e4f8f]">{r.category}</span> : "—"}</Td>}
                <Td className="text-[11.5px] text-[#7a8da4]">
                  <Link href={`${CR_BASE}/idxal`} className="hover:underline" title={`${t("hl.cr.col.sheet")}: ${r.sheetName} · ${t("hl.cr.col.rowNo")} ${r.rowNo}`}>#{r.fileId}</Link> · {r.sheetName}:{r.rowNo}
                </Td>
              </tr>
            ))}
          </Table>
          {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} shown={data.items.length} onPage={setPage} />}
        </DataState>
      </section>
    </Page>
  );
}
