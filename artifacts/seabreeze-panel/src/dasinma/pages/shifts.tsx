import { useEffect, useState } from "react";
import { getListHaulingShiftsQueryKey, useListHaulingShifts, type HaulingShiftStatus } from "@workspace/api-client-react";
import { Page, Pager, Pill } from "@/components/sb/ui";
import { elapsed, fmtDT, fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { NameFilters, useNameFilters } from "../operations";
import { DataState, MissingMark, PeriodPicker, Select, StatusBanner, Table, Td, fmtD, totalsText, useHaulingStatus, usePeriod } from "../shared";

const PAGE_SIZE = 50;

export default function Shifts() {
  const { status } = useHaulingStatus();
  const period = usePeriod("week");
  const filters = useNameFilters();
  const point = filters.state.point;
  const [st, setSt] = useState<"" | HaulingShiftStatus>("");
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [period.range.from, period.range.to, point, st]);

  const openParams = { status: "open" as const, pageSize: 50 };
  const open = useListHaulingShifts(openParams, { query: { queryKey: getListHaulingShiftsQueryKey(openParams), refetchInterval: 60_000 } });
  const params = { dateFrom: period.range.from, dateTo: period.range.to, point: point || undefined, status: st || undefined, page, pageSize: PAGE_SIZE };
  const list = useListHaulingShifts(params, { query: { queryKey: getListHaulingShiftsQueryKey(params), placeholderData: (prev) => prev } });
  const data = list.data;

  const row = (s: NonNullable<typeof data>["items"][number]) => (
    <tr key={s.id} data-testid={`row-shift-${s.id}`}>
      <Td>
        <b>{s.shiftNo ?? s.title ?? "—"}</b>{s.missingInSource && <MissingMark />}
        {s.historical && <span className="ml-1.5 whitespace-nowrap rounded bg-[#e5f4ee] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#26775e]" data-testid="mark-historical">{t("hl.sh.historical")}</span>}
      </Td>
      <Td>{s.pointName ?? "—"}</Td>
      <Td>{s.operatorName ?? "—"}</Td>
      {/* A shift known from a workbook has its day only: no hour is made up for it. */}
      <Td>{s.startedAt ? fmtDT(s.startedAt) : s.shiftDate ? fmtD(s.shiftDate) : "—"}</Td>
      <Td>{s.endedAt ? fmtDT(s.endedAt) : s.status === "open" && s.startedAt ? <span className="text-[#26775e]">{elapsed(s.startedAt)}</span> : "—"}</Td>
      <Td right>{fmtNum(s.unloadCount)}</Td>
      <Td right><b>{totalsText(s.totals)}</b></Td>
      <Td><Pill tone={s.status === "open" ? "active" : "archive_import"}>{s.status === "open" ? t("hl.sh.open") : t("hl.sh.closed")}</Pill></Td>
    </tr>
  );
  const head = [t("hl.col.shiftNo"), t("hl.col.point"), t("hl.col.operator"), t("hl.col.start"), t("hl.col.end"), t("hl.col.unloadCount"), t("hl.col.quantity"), t("common.status")];

  return (
    <Page title={t("hl.sh.title")} sub={t("hl.sh.sub")}>
      <StatusBanner status={status} />
      {open.data && open.data.items.length > 0 && (
        <section className="sb-card mb-4" data-testid="section-open-shifts">
          <div className="flex items-center gap-2 px-4 py-3">
            <h2 className="sb-section">{t("hl.sh.openNow")}</h2>
            <span className="ml-auto rounded bg-[#e5f4ee] px-1.5 py-0.5 text-[11.5px] font-semibold text-[#26775e]">{open.data.total}</span>
          </div>
          <Table head={head} right={[5, 6]} testId="table-open-shifts">{open.data.items.map(row)}</Table>
        </section>
      )}
      <div className="mb-3 flex flex-col gap-2">
        <PeriodPicker period={period} />
        <NameFilters filters={filters} testId="shifts" only={["point"]}>
          <Select value={st} onChange={(v) => setSt(v as "" | HaulingShiftStatus)} testId="select-shifts-status" ariaLabel={t("hl.f.status")}>
            <option value="">{t("hl.f.status")}: {t("common.all")}</option>
            <option value="open">{t("hl.sh.open")}</option>
            <option value="closed">{t("hl.sh.closed")}</option>
          </Select>
        </NameFilters>
      </div>
      <section className="sb-card">
        <DataState isLoading={list.isLoading} isError={list.isError} refetch={() => void list.refetch()} empty={!!data && data.items.length === 0}>
          <Table head={head} right={[5, 6]} testId="table-shifts">{data?.items.map(row)}</Table>
          {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} shown={data.items.length} onPage={setPage} />}
        </DataState>
      </section>
    </Page>
  );
}
