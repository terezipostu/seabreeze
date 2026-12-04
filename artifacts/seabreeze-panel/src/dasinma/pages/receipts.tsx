import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { getListHaulingReceiptsQueryKey, useListHaulingReceipts } from "@workspace/api-client-react";
import { Page, Pager } from "@/components/sb/ui";
import { fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { NameFilters, OperationDialog, SourceMarks, useNameFilters, when } from "../operations";
import { HAULING_REFRESH_MS, DataState, ExportButtons, MissingMark, PeriodPicker, PrintHeader, StatusBanner, Table, Td, buildQuery, qty, totalsText, unitWord, useHaulingStatus, usePeriod } from "../shared";

const PAGE_SIZE = 50;

export default function Receipts() {
  const { status } = useHaulingStatus();
  const period = usePeriod("today");
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const filters = useNameFilters();
  const [page, setPage] = useState(1);
  const [opened, setOpened] = useState<number | null>(null);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);
  useEffect(() => setPage(1), [debounced, period.range.from, period.range.to, filters.key]);

  const params = {
    q: debounced || undefined,
    dateFrom: period.range.from,
    dateTo: period.range.to,
    ...filters.params,
    page,
    pageSize: PAGE_SIZE,
  };
  const list = useListHaulingReceipts(params, { query: { queryKey: getListHaulingReceiptsQueryKey(params), refetchInterval: HAULING_REFRESH_MS, staleTime: 0, placeholderData: (prev) => prev } });
  const data = list.data;
  const exportPath = `/hauling/receipts/export${buildQuery({ q: debounced, dateFrom: period.range.from, dateTo: period.range.to, ...filters.params })}`;

  return (
    <Page title={t("hl.rc.title")} sub={t("hl.rc.sub")} actions={<ExportButtons excelPath={exportPath} disabled={!data || data.total === 0} testId="receipts" />}>
      <StatusBanner status={status} />
      <PrintHeader title={t("hl.rc.title")} from={period.range.from} to={period.range.to} />
      <div className="no-print mb-3 flex flex-col gap-2">
        <PeriodPicker period={period} />
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 basis-[220px]">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#8a99aa]" />
            <input className="sb-input h-[31px] pl-8" placeholder={t("hl.rc.search")} value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-receipts-search" />
          </label>
        </div>
        <NameFilters filters={filters} testId="receipts" />
      </div>

      <section className="sb-card">
        {data && data.total > 0 && (
          <div className="flex items-center justify-between gap-2 border-b border-[#e7edf4] px-4 py-2.5 text-[12px] text-[#5a6d83]" data-testid="text-receipts-total">
            {t("hl.rc.total", { n: fmtNum(data.total), trips: fmtNum(data.trips), qty: totalsText(data.totals) })}
          </div>
        )}
        <DataState isLoading={list.isLoading} isError={list.isError} refetch={() => void list.refetch()} empty={!!data && data.items.length === 0}>
          <Table
            head={[t("hl.col.receiptNo"), t("hl.col.date"), t("hl.col.plate"), t("hl.col.driver"), t("hl.col.card"), t("hl.col.project"), t("hl.col.type"), t("hl.col.quantity"), t("hl.col.trips"), t("hl.col.point"), t("hl.col.contractor"), t("hl.col.shiftNo"), t("hl.col.printCount"), t("hl.col.source")]}
            right={[7, 8, 12]}
            testId="table-receipts"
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
          {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} shown={data.items.length} onPage={setPage} />}
        </DataState>
      </section>
      <OperationDialog id={opened} onClose={() => setOpened(null)} />
    </Page>
  );
}
