import { templateIndex } from "@/lib/registration-template-search";
import { searchWriting } from "@/components/sb/writing-assist";
import { dateParams } from "../period-selection";
import { isLive } from "@/lib/live-updates";
import { useQueryClient } from "@tanstack/react-query";
import { useViewState } from "@/lib/view-memory";
import { useSettledSearch } from "@/lib/debounced-filter";
import { SearchField } from "@/components/sb/search-field";
import { useMemo, useState } from "react";
import { getListHaulingReceiptsQueryKey, getListHaulingReceiptsQueryOptions, useListHaulingReceipts } from "@workspace/api-client-react";
import { Page, Pager } from "@/components/sb/ui";
import { fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { NameFilters, OperationDialog, SourceMarks, useNameFilters, when } from "../operations";
import { HAULING_REFRESH_MS, DataState, ExportButtons, MissingMark, PeriodPicker, PrintHeader, StatusBanner, Table, Td, buildQuery, qty, totalsText, unitWord, useListPage, useHaulingPeriod } from "../shared";

const PAGE_SIZE = 50;

export default function Receipts() {
  const period = useHaulingPeriod("today");
  const [q, setQ] = useViewState("q", "");
  const [debounced, commitSearch] = useSettledSearch(q.trim());
  const filters = useNameFilters();
  const searchNames = useMemo(() => templateIndex([
    ...(filters.names?.projects ?? []), ...(filters.names?.points ?? []),
    ...(filters.names?.contractors ?? []), ...(filters.names?.transportTypes ?? []),
  ], [], "projects"), [filters.names]);
  const [opened, setOpened] = useState<number | null>(null);

  const base = {
    q: debounced || undefined,
    ...dateParams(period.range),
    ...filters.params,
  };
  const [page, setPage] = useListPage(base);
  const params = { ...base, page, pageSize: PAGE_SIZE };
  const list = useListHaulingReceipts(params, { query: { queryKey: getListHaulingReceiptsQueryKey(params), refetchInterval: HAULING_REFRESH_MS, placeholderData: (prev) => prev } });
  const data = list.data;
  const qc = useQueryClient();
  function prepare(page: number, range = period.range) {
    if (!isLive() || list.isPlaceholderData) return;
    const input = { ...params, page, ...dateParams(range) };
    return qc.prefetchQuery({ ...getListHaulingReceiptsQueryOptions(input), retry: false });
  }
  const exportPath = `/hauling/receipts/export${buildQuery(base)}`;

  // Keep the 50-row grid stable while only the draft search text changes.
  const table = useMemo(() => (
    <Table
      head={[t("hl.col.receiptNo"), t("hl.col.date"), t("hl.col.plate"), t("hl.col.driver"), t("hl.col.card"), t("hl.col.project"), t("hl.col.type"), t("hl.col.quantity"), t("hl.col.trips"), t("hl.col.point"), t("hl.col.contractor"), t("hl.col.shiftNo"), t("hl.col.printCount"), t("hl.col.source")]}
      right={[7, 8, 12]}
      testId="table-receipts"
      phone={{ primary: [0, 1, 2, 5, 6, 7] }}
    >
      {data?.items.map((r) => (
        <tr key={r.id} className="sb-click" onClick={() => setOpened(r.id)} data-testid={`row-receipt-${r.id}`}>
          <Td><b>{r.receiptNo ?? "—"}</b>{r.missingInSource && <MissingMark />}</Td>
          <Td>{when(r)}</Td>
          <Td><b>{r.plateNumber ?? "—"}</b></Td>
          <Td>{r.driverName ?? "—"}</Td>
          <Td>{r.cardNo ?? (r.isCardless ? <span className="rounded bg-[#fff3db] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#9b6b14]">{t("hl.col.noCard")}</span> : "—")}</Td>
          <Td>{r.projectName ?? "—"}</Td>
          <Td>{r.transportTypeName ?? "—"}</Td>
          <Td right><b>{qty(r.quantity)}</b> <span className="text-[#7a8da4]">{unitWord(r.unitName)}</span></Td>
          <Td right>{fmtNum(r.trips)}</Td>
          <Td>{r.pointName ?? "—"}</Td>
          <Td>{r.contractorName ?? "—"}</Td>
          <Td>{r.shiftNo ?? r.shiftLabel ?? "—"}</Td>
          <Td right className={r.printCount === 0 ? "text-[#b65a54]" : undefined}>{r.printCount ?? "—"}</Td>
          <Td><SourceMarks sources={r.sources} /></Td>
        </tr>
      ))}
    </Table>
  ), [data?.items]);

  return (
    <Page title={t("hl.rc.title")} sub={t("hl.rc.sub")} actions={<ExportButtons excelPath={exportPath} disabled={!data || data.total === 0} testId="receipts" />}>
      <StatusBanner />
      <PrintHeader title={t("hl.rc.title")} from={period.range.from} to={period.range.to} dateRanges={period.range.dateRanges} />
      <div className="no-print mb-3 flex flex-col gap-2">
        <PeriodPicker period={period} onPrepare={key => prepare(1, period.preview(key))} />
        <SearchField {...searchWriting("query", searchNames)} className="w-full" value={q} onChange={setQ} onCommit={text => commitSearch(text.trim())} placeholder={t("hl.rc.search")} testId="input-receipts-search" />
        <NameFilters filters={filters} testId="receipts" />
      </div>

      <section className="sb-card">
        {data && data.total > 0 && (
          <div className="flex items-center justify-between gap-2 border-b border-[#e7edf4] px-4 py-2.5 text-[12px] text-[#5a6d83]" data-testid="text-receipts-total">
            {t("hl.rc.total", { n: fmtNum(data.total), trips: fmtNum(data.trips), qty: totalsText(data.totals) })}
          </div>
        )}
        <DataState isLoading={list.isLoading} isError={list.isError} refetch={() => void list.refetch()} empty={!!data && data.items.length === 0}>
          {table}
          {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} shown={data.items.length} onPage={setPage} onPrepare={prepare} />}
        </DataState>
      </section>
      <OperationDialog id={opened} onClose={() => setOpened(null)} />
    </Page>
  );
}
