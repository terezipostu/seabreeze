import { useViewState } from "@/lib/view-memory";
import { templateIndex } from "@/lib/registration-template-search";
import { searchWriting } from "@/components/sb/writing-assist";
import { useEffect, useMemo, useState } from "react";
import { SearchField } from "@/components/sb/search-field";
import { Link, useSearch } from "wouter";
import { X } from "lucide-react";
import { getListContractorReportRowsQueryKey, useListContractorReportRows } from "@workspace/api-client-react";
import { Page, Pager } from "@/components/sb/ui";
import { fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { DataState, ExportButtons, PrintHeader, MultiSelect, Table, Td, buildQuery, fmtD, qty, useListPage } from "../../shared";
import { CR_BASE, ReportPeriodPicker, SourceNote, useContractorFilters, useReportPeriod } from "./shared";

const PAGE_SIZE = 50;

export default function ContractorRows() {
  // Links from the summary / import screens preselect filters through the query string.
  const search = useSearch();
  return <FilteredRows key={search} initial={new URLSearchParams(search)} />;
}

function FilteredRows({ initial }: { initial: URLSearchParams }) {
  const period = useReportPeriod(initial);
  // A drill-down has its own explicit filters. Keep it independent from
  // ordinary menu visits, even when both lead to the same list.
  const remember = !initial.size;
  const selected = (key: string) => [...new Set(initial.getAll(key).filter(Boolean))].sort();
  const [contractor, setContractor] = useViewState("contractor", () => selected("contractor"), remember);
  const [project, setProject] = useViewState("project", () => selected("project"), remember);
  const [category, setCategory] = useViewState("category", () => selected("category"), remember);
  const [fileId, setFileId] = useViewState("fileId", initial.get("fileId") ?? "", remember);
  const [plate, setPlate] = useViewState("plate", "", remember);
  const [q, setQ] = useViewState("q", "", remember);
  const [debounced, setDebounced] = useState(() => ({ plate: plate.trim(), q: q.trim() }));
  const filters = useContractorFilters();

  useEffect(() => {
    const next = { plate: plate.trim(), q: q.trim() };
    if (!next.plate && !next.q) { setDebounced(next); return; }
    const id = setTimeout(() => setDebounced(next), 200);
    return () => clearTimeout(id);
  }, [plate, q]);

  const base = {
    dateFrom: period.range.from,
    dateTo: period.range.to,
    dateRanges: period.range.dateRanges,
    contractor: contractor.length ? contractor : undefined,
    project: project.length ? project : undefined,
    category: category.length ? category : undefined,
    fileId: fileId ? Number(fileId) : undefined,
    plate: debounced.plate || undefined,
    q: debounced.q || undefined,
  };
  const [page, setPage] = useListPage(base);
  const params = { ...base, page, pageSize: PAGE_SIZE };
  const list = useListContractorReportRows(params, { query: { queryKey: getListContractorReportRowsQueryKey(params), placeholderData: (prev) => prev } });
  const data = list.data;
  const searchNames = useMemo(() => templateIndex([
    ...(filters.data?.contractors ?? []), ...(filters.data?.projects ?? []), ...(filters.data?.categories ?? []),
  ], [], "senders"), [filters.data]);
  const exportPath = `/hauling/contractor-reports/rows/export${buildQuery(base)}`;
  const hasCategories = !!filters.data?.categories.length || !!category.length;
  const showFromTo = !!data?.items.some((r) => r.fromPlace || r.toPlace);
  const showCompany = !!data?.items.some((r) => r.companyName && r.companyName !== r.contractorName);

  const plateIdx = 3 + (showCompany ? 1 : 0) + (showFromTo ? 2 : 0);
  // Keep the 50-row grid stable while only the draft search text changes.
  const table = useMemo(() => (
    <Table
      head={[
        t("hl.cr.col.date"), t("hl.cr.col.contractor"), ...(showCompany ? [t("hl.cr.col.company")] : []), t("hl.cr.col.project"),
        ...(showFromTo ? [t("hl.cr.col.from"), t("hl.cr.col.to")] : []), t("hl.cr.col.plate"), t("hl.cr.col.trips"), t("hl.cr.col.volume"),
        ...(hasCategories ? [t("hl.cr.col.category")] : []), t("hl.cr.col.source"),
      ]}
      right={[plateIdx + 1, plateIdx + 2]}
      phone={{ primary: [0, 1, plateIdx, plateIdx + 2] }}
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
  ), [data?.items, showCompany, showFromTo, hasCategories, plateIdx]);

  return (
    <Page title={t("hl.cr.rw.title")} sub={t("hl.cr.rw.sub")} actions={<ExportButtons excelPath={exportPath} disabled={!data || data.total === 0} testId="cr-rows" />}>
      <PrintHeader title={t("hl.cr.rw.title")} from={period.range.from} to={period.range.to} dateRanges={period.range.dateRanges} />
      <SourceNote />
      <div className="no-print mb-3 flex flex-col gap-2">
        <ReportPeriodPicker period={period} />
        <div className="hl-fields flex flex-wrap items-center gap-2">
          <SearchField {...searchWriting("query", searchNames)} className="w-full sm:flex-1 sm:basis-[240px]" value={q} onChange={setQ}
            placeholder={t("hl.cr.f.search")} testId="input-cr-rows-search" />
          <SearchField compact className="w-full sm:w-[155px]" value={plate} onChange={setPlate}
            placeholder={t("hl.cr.f.plate")} data-writing-off="" testId="input-cr-rows-plate" />
          <MultiSelect value={contractor} onChange={setContractor} testId="select-cr-rows-contractor" ariaLabel={t("hl.cr.f.contractor")}>
            <option value="">{t("hl.cr.f.contractor")}: {t("common.all")}</option>
            {filters.data?.contractors.map((c) => <option key={c} value={c}>{c}</option>)}
          </MultiSelect>
          <MultiSelect value={project} onChange={setProject} testId="select-cr-rows-project" ariaLabel={t("hl.cr.f.project")}>
            <option value="">{t("hl.cr.f.project")}: {t("common.all")}</option>
            {filters.data?.projects.map((p) => <option key={p} value={p}>{p}</option>)}
          </MultiSelect>
          {hasCategories && (
            <MultiSelect value={category} onChange={setCategory} testId="select-cr-rows-category" ariaLabel={t("hl.cr.f.category")}>
              <option value="">{t("hl.cr.f.category")}: {t("common.all")}</option>
              {filters.data?.categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </MultiSelect>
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
          {table}
          {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} shown={data.items.length} onPage={setPage} />}
        </DataState>
      </section>
    </Page>
  );
}
