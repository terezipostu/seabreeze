import { columnLabels } from "./column-labels";
import { WarehouseDispatchDetail, WarehouseRecordDetail, WarehouseRepairReport } from "./warehouse-record-detail";
import { useBreakpoint } from "@/hooks/use-breakpoint";
import { refreshNavigation } from "@/lib/scale-navigation";
import { overviewQuery } from "@/lib/department-queries";
import { WindowedRows } from "@/components/sb/windowed-body";
import { useViewState } from "@/lib/view-memory";
import { liveInterval } from "@/lib/live-updates";
import { useState, type ReactNode } from "react";
import { SearchField } from "@/components/sb/search-field";
import { Link, useLocation, useSearch } from "wouter";
import { useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { ArrowDownToLine, ArrowUpFromLine, ChevronRight, FileSpreadsheet, Package, X } from "lucide-react";
import {
  getCountCargoQueryKey, getGetCargoQueryKey, getListCargoQueryKey,
  useCountCargo, useDecideCargo, useGetCargo, useListCargo,
  type Cargo, type CargoDecisionInputAction, type CargoDetail, type CargoDirection, type CargoList, type CargoRecord, type ListCargoParams,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { useDashboardEnabled } from "@/lib/auth";
import { useLabels } from "@/lib/meta";
import { apiBase, apiErrorMessage, apiStatus, fmtDT, fmtKg, fmtNum } from "@/lib/format";
import { bakuYmd, periodCaption, periodRange, PeriodPicker, usePeriod, type PeriodControl, type PeriodKey } from "@/dasinma/shared";
import { leadershipReportRange } from "@/dasinma/dashboard-period";
import { useFilterDraft, usePagedFilter } from "@/lib/debounced-filter";
import { t, tk, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, Field, FormError, Input, Modal, ModalFooter, Page, Pager, Pill, SkeletonRows, Tabs, btnClass } from "@/components/sb/ui";
import { Info, MediaTile, dash, senderName } from "@/components/sb/bot";

/**
 * Mərkəzi Anbar (v2.6) — the cargo as both departments show it.
 *
 * «Anbar müraciətləri» in Tərəzi and «Yüklər» in the Mərkəzi Anbar department
 * are the same board over the same answers of the server, so the number, the
 * invoice, the linked records and the current status cannot read differently
 * in the two places. What differs is what each may do: Tərəzi decides the
 * status and opens the linked record, Mərkəzi Anbar exports the list.
 */

export const CARGO_LISTS = ["pending", "in_review", "cancelled", "panel", "dispatch"] as const satisfies readonly CargoList[];
export const CARGO_DIRECTIONS = ["incoming", "outgoing"] as const satisfies readonly CargoDirection[];

/** The address of the cargo list in Tərəzi — a type of the one «Müraciətlər» section; `?cargo=ID` opens that cargo's card. */
export const CARGO_REQUESTS_PATH = "/requests";
export const cargoCardHref = (id: number) => `${CARGO_REQUESTS_PATH}?cargo=${id}`;

const LIST_TONE: Record<CargoList, string> = { pending: "pending", in_review: "onsite", cancelled: "rejected", panel: "archive_import", dispatch: "onsite" };

/** Everything the server was asked about cargo — the lists, the counts, the choices of a form, an open card — is asked again. */
export function invalidateCargo(qc: QueryClient) {
  refreshNavigation(qc);
  return qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith("/api/cargo") });
}

export const cargoTitle = (c: { number: number }) => t("wh.cargo.title", { n: c.number });
export const cargoStatusText = (list: CargoList) => tk("wh.status", list);
export const cargoDirectionText = (d: CargoDirection | null | undefined) => (d ? tk("wh.dir", d) : t("wh.dir.none"));

// The number of visible records depends on the reader's permissions. Use the
// server's status even when the operator's record is not visible to this role.
export function CargoStatusPill({ list, dispatch, testId }: Pick<Cargo, "list" | "dispatch"> & { testId?: string }) {
  if (dispatch) {
    return <Pill tone={dispatch.status === "departed" ? "approved" : "pending"} testId={testId}>
      <span className="whitespace-normal leading-tight">{tk("wh.dispatch", dispatch.status)}</span>
    </Pill>;
  }
  return <Pill tone={LIST_TONE[list]} testId={testId}>{cargoStatusText(list)}</Pill>;
}

function DispatchRequest({ dispatch }: Pick<Cargo, "dispatch">) {
  return dispatch ? <div className="mt-1 text-[12px] font-medium text-[#60758e]">{t("bot.req.title", { n: dispatch.requestNumber })}</div> : null;
}

export function CargoDirectionTag({ direction, testId }: { direction: CargoDirection | null | undefined; testId?: string }) {
  if (!direction) return <span className="text-[#8a99aa]" data-testid={testId}>{t("wh.dir.none")}</span>;
  const Icon = direction === "incoming" ? ArrowDownToLine : ArrowUpFromLine;
  return (
    <span className="inline-flex items-center gap-1.5 font-semibold" data-testid={testId}>
      <Icon size={12} className={direction === "incoming" ? "text-[#26775e]" : "text-[#1763c5]"} />
      {tk("wh.dir", direction)}
    </span>
  );
}

type Variant = "scale" | "warehouse";
type Filter = { direction: "" | CargoDirection; search: string; dateFrom: string; dateTo: string };
const NO_FILTER: Filter = { direction: "", search: "", dateFrom: "", dateTo: "" };

/** What the list and the Excel file are narrowed by; empty fields are left out. */
function filterQuery(f: Filter) {
  return {
    ...(f.direction ? { direction: f.direction } : {}),
    ...(f.search ? { search: f.search } : {}),
    ...(f.dateFrom ? { dateFrom: f.dateFrom } : {}),
    ...(f.dateTo ? { dateTo: f.dateTo } : {}),
  };
}

function FilterBar({ initial, onApply }: { initial: Filter; onApply: (v: Filter) => void }) {
  const { draft: value, change: onChange, flush } = useFilterDraft(initial, onApply);
  const empty = !value.direction && !value.search && !value.dateFrom && !value.dateTo;
  const directions: { key: "" | CargoDirection; label: string }[] = [
    { key: "", label: t("common.all") },
    ...CARGO_DIRECTIONS.map((d) => ({ key: d, label: tk("wh.dir", d) })),
  ];
  return (
    <div className="sb-card mb-3 flex flex-col gap-3 p-3 xl:flex-row xl:items-end">
      <div className="min-w-0">
        <span className="sb-label mb-1 block">{t("wh.f.direction")}</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("wh.f.direction")}>
          {directions.map((d) => (
            <button
              key={d.key || "all"}
              type="button"
              aria-pressed={value.direction === d.key}
              onClick={() => onChange({ ...value, direction: d.key })}
              data-testid={`filter-direction-${d.key || "all"}`}
              className={cn(
                "h-[33px] whitespace-nowrap rounded-md border px-3 text-[13px] font-semibold transition-colors",
                value.direction === d.key ? "border-[#1e6fd9] bg-[#e9f1fc] text-[#1e6fd9]" : "border-[#d7e1ed] bg-[#fcfdff] text-[#30465f] hover:bg-[#eaf2fc]",
              )}
            >
              {d.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-[1fr_150px_150px_auto] sm:items-end">
        <div className="min-w-0">
          <label className="sb-label mb-1 block" htmlFor="cargo-number-search">{t("wh.f.search")}</label>
          <SearchField id="cargo-number-search" value={value.search} onCommit={flush} inputMode="numeric" maxLength={20}
            placeholder={t("wh.f.searchPh")} testId="input-cargo-search"
            onChange={text => onChange({ ...value, search: text.replace(/\D/g, "") })} />
        </div>
        <Field label={t("wh.f.dateFrom")}>
          <Input type="date" value={value.dateFrom} onChange={(e) => onChange({ ...value, dateFrom: e.target.value })} data-testid="input-date-from" />
        </Field>
        <Field label={t("wh.f.dateTo")}>
          <Input type="date" value={value.dateTo} onChange={(e) => onChange({ ...value, dateTo: e.target.value })} data-testid="input-date-to" />
        </Field>
        <Btn disabled={empty} onClick={() => onChange(NO_FILTER)} testId="button-clear-filter">
          <X size={12} />{t("wh.f.clear")}
        </Btn>
      </div>
    </div>
  );
}

/** Who a cargo came from: the sender of the invoice, or whoever opened it in the panel. */
function CargoFrom({ cargo }: { cargo: Cargo }) {
  if (cargo.sender) {
    return (
      <>
        <div className="font-semibold">{senderName(cargo.sender)}</div>
        <div className="text-[11.5px] text-[#788da7]">{cargo.sender.company}</div>
      </>
    );
  }
  return <span className="font-semibold">{dash(cargo.openedByName)}</span>;
}

type Ask = { cargo: Cargo; action: CargoDecisionInputAction };

/** The page of a cargo list, or — inside «Müraciətlər» — just its content under the page that is already there. */
function BoardFrame({ embedded, title, sub, actions, children }: { embedded: boolean; title: string; sub: string; actions: ReactNode; children: ReactNode }) {
  return embedded ? <div>{actions && <div className="mb-3 flex justify-end">{actions}</div>}{children}</div> : <Page title={title} sub={sub} actions={actions}>{children}</Page>;
}

type WarehouseDirection = "all" | CargoDirection;
type OverviewRecord = {
  recordId: number; plateNumber: string; products: string[];
  weightKg: number | null; weightKind: "net" | "document" | null;
};
type OverviewRow = Pick<Cargo, "id" | "number" | "direction" | "createdAt" | "list" | "dispatch"> & { records: OverviewRecord[] };
type WarehouseOverview = {
  summary: { total: number; incoming: number; outgoing: number };
  availableDates?: { from: string; to: string };
  total: number; page: number; pageSize: number; items: OverviewRow[];
};

/** The warehouse has one overview with directional tabs. The old request
 * workflow is still available in Tərəzi and in each legacy cargo's card. */
function WarehouseOverviewContent({ direction, onDirection, period, query, onPage, onPrepare, onOpen }: {
  direction: WarehouseDirection; onDirection: (direction: WarehouseDirection) => void;
  period: PeriodControl; query: UseQueryResult<WarehouseOverview>;
  onPrepare: (page: number, key?: PeriodKey) => Promise<void>;
  onPage: (page: number) => void; onOpen: (id: number) => void;
}) {
  const data = query.data;
  const metrics = [
    { key: "total", label: "wh.overview.total", Icon: Package, color: "#1763c5" },
    { key: "incoming", label: "wh.overview.incoming", Icon: ArrowDownToLine, color: "#26775e" },
    { key: "outgoing", label: "wh.overview.outgoing", Icon: ArrowUpFromLine, color: "#b87924" },
  ] as const;
  const tabs: { key: WarehouseDirection; label: string }[] = [
    { key: "all", label: t("wh.overview.all") },
    { key: "incoming", label: t("wh.overview.incomingTab") },
    { key: "outgoing", label: t("wh.overview.outgoingTab") },
  ];
  const showStatus = direction === "outgoing" || data?.items.some(c => c.list !== "panel");
  const columns: TKey[] = ["wh.col.number", "wh.overview.date", "wh.overview.vehicle", "wh.overview.product", "wh.col.direction", "wh.overview.weight"];
  if (showStatus) columns.splice(1, 0, "common.status");
  const unique = (values: string[]) => [...new Set(values.filter(Boolean))].join(", ");
  const weight = (r: OverviewRecord) => r.weightKg == null ? "—" : fmtKg(r.weightKg) + " " + t("common.kg");
  return (
    <>
      <Tabs value={direction} onChange={onDirection} items={tabs} />
      <div className="sb-cargo-summary mb-3 grid grid-cols-1 gap-3 sm:grid-cols-3" data-testid="warehouse-cargo-summary">
        {metrics.map(({ key, label, Icon, color }) => (
          <section key={key} className="flex min-h-[120px] flex-col justify-between gap-2 rounded-lg border border-[#e2e9f2] bg-[#edf2f8] px-4 py-3" data-testid={`warehouse-cargo-metric-${key}`}>
            <Icon size={23} strokeWidth={1.8} style={{ color }} />
            <span className="text-[13.5px] font-medium text-[#60758e]">{t(label)}</span>
            <b className="text-[28px] leading-none tracking-tight tabular-nums" style={{ color }}>{data ? fmtNum(data.summary[key]) : "—"}</b>
          </section>
        ))}
      </div>
      <div className="mb-3"><PeriodPicker period={period} testId="warehouse-cargo-period" onPrepare={key => onPrepare(1, key)} /></div>
      <section className="sb-card overflow-hidden" data-testid={`list-cargo-overview-${direction}`}>
        <div className="overflow-x-auto">
          <table className="sb-table sb-warehouse-overview sb-stacked w-full min-w-[640px]" style={columnLabels(columns.map(h => t(h)))}>
            <thead><tr>
              {columns.map(h =>
                <th key={h} className={cn("px-4 py-2.5", h === "wh.overview.weight" && "text-right")}>{t(h)}</th>
              )}
            </tr></thead>
            <WindowedRows columns={columns.length} items={data?.items ?? []}>
              {c => (
                <tr key={c.id} className="sb-click" onClick={() => onOpen(c.id)} data-testid={`row-cargo-${c.id}`}>
                  <td className="px-4 py-2.5">
                    <button type="button" className="font-bold text-[#1763c5] hover:underline" onClick={e => { e.stopPropagation(); onOpen(c.id); }} data-testid={`text-cargo-number-${c.id}`}>{c.number}</button>
                    <DispatchRequest dispatch={c.dispatch} />
                  </td>
                  {showStatus && <td className="min-w-[175px] px-4 py-2.5">
                    {c.list === "panel" ? "—" : <CargoStatusPill list={c.list} dispatch={c.dispatch} testId={`pill-cargo-status-${c.id}`} />}
                  </td>}
                  <td className="whitespace-nowrap px-4 py-2.5">{fmtDT(c.createdAt)}</td>
                  <td className="px-4 py-2.5 font-semibold">{unique(c.records.map(r => r.plateNumber)) || dash(c.dispatch?.plateNumber)}</td>
                  <td className="px-4 py-2.5"><div className="min-w-28 max-w-[340px] whitespace-normal break-words">
                    {unique(c.records.flatMap(r => r.products)) || unique(c.dispatch?.products ?? []) || "—"}
                  </div></td>
                  <td className="px-4 py-2.5"><CargoDirectionTag direction={c.direction} /></td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums">
                    {c.records.length ? c.records.map(r => (
                      <div key={r.recordId}>
                        {weight(r)}
                        {r.weightKind && <span className="ml-1 text-[11px] font-normal text-[#788da7]">{t(r.weightKind === "net" ? "wh.overview.net" : "wh.overview.document")}</span>}
                      </div>
                    )) : "—"}
                  </td>
                </tr>
              )}
            </WindowedRows>
          </table>
        </div>
        {query.isPending ? <SkeletonRows rows={5} /> : !data ? (
          <ErrorState onRetry={() => query.refetch()} text={apiStatus(query.error) === 400 ? apiErrorMessage(query.error) : undefined} />
        ) : !data.items.length ? (
          <EmptyState title={t("wh.empty")} text={t("wh.emptyText")} icon={<Package size={20} strokeWidth={1.6} />} />
        ) : (
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} shown={data.items.length} onPage={onPage} onPrepare={onPrepare} summary={t("wh.paging", { shown: data.items.length, total: data.total })} />
        )}
      </section>
      <p className="mt-2 text-[11.5px] text-[#788da7]">{t("wh.overview.note")}</p>
    </>
  );
}

export function CargoBoard({ variant, title, sub, canDecide = false, canExport = false, embedded = false }: { variant: Variant; title: string; sub: string; canDecide?: boolean; canExport?: boolean; embedded?: boolean }) {
  const wide = useBreakpoint("md");
  const qc = useQueryClient();
  const { toast } = useToast();
  const search = useSearch();
  const [location, go] = useLocation();
  const [list, setList] = useViewState<CargoList>("cargo.list", "pending");
  const { page, setPage, filter, applyFilter } = usePagedFilter<Filter>(NO_FILTER, "cargo");
  const warehouse = variant === "warehouse";
  const [warehouseDirection, setWarehouseDirection] = useViewState<WarehouseDirection>("cargo.warehouseDirection", "all");
  const [allDates, setAllDates] = useViewState("cargo.allDates", true);
  const period = usePeriod("today");
  // A record card of Tərəzi sends here with `?cargo=ID`: that cargo's card opens over the list.
  const [focusRecord, setFocusRecord] = useState<number>();
  const [openId, setOpenId] = useState<number | null>(() => {
    const id = Number(new URLSearchParams(search).get("cargo"));
    return Number.isInteger(id) && id > 0 ? id : null;
  });
  const [ask, setAsk] = useState<Ask | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const narrowed = filterQuery(filter);
  const params: ListCargoParams = { list, ...narrowed, page };
  // Both lists and the open card are read again every half a minute, so a status decided or a weight read in Tərəzi shows without anyone asking for it.
  const q = useListCargo(params, { query: { enabled: !warehouse, queryKey: getListCargoQueryKey(params), refetchInterval: liveInterval(30_000) } });
  const count = useCountCargo({ query: { enabled: !warehouse, queryKey: getCountCargoQueryKey(), refetchInterval: liveInterval(30_000) } });
  const today = bakuYmd();
  const range = leadershipReportRange(period.key, period.key === "custom" ? period.custom : periodRange(period.key, today), today);
  // An unbounded query includes the original dates of archived scale tickets.
  // The download and the list share both direction and period filters.
  const warehouseParams = new URLSearchParams(allDates ? undefined : { dateFrom: range.from, dateTo: range.to });
  if (warehouseDirection !== "all") warehouseParams.set("direction", warehouseDirection);
  const warehouseExportQuery = warehouseParams.toString();
  warehouseParams.set("page", String(page));
  const firstPage = overviewQuery<WarehouseOverview>(warehouseParams.toString());
  const enabled = useDashboardEnabled(firstPage.queryKey);
  const overview = useQuery({
    ...firstPage,
    enabled: warehouse && enabled, refetchInterval: liveInterval(30_000),
  });
  function prepareOverview(nextPage: number, key?: PeriodKey) {
    const input = new URLSearchParams(warehouseParams);
    if (key) {
      const day = bakuYmd();
      const next = leadershipReportRange(key, periodRange(key, day), day);
      input.set("dateFrom", next.from);
      input.set("dateTo", next.to);
    }
    input.set("page", String(nextPage));
    return qc.prefetchQuery({ ...overviewQuery<WarehouseOverview>(input.toString()), retry: false });
  }
  const warehousePeriod: PeriodControl = {
    ...period, range,
    allDates: { selected: allDates, onSelect: () => { setAllDates(true); setPage(1); } },
    caption: allDates ? (overview.data?.availableDates ? periodCaption(overview.data.availableDates) : "") : undefined,
    setKey: key => { setAllDates(false); period.setKey(key); setPage(1); },
    setCustom: dates => { period.setCustom(dates); setPage(1); },
  };
  const detail = useGetCargo(openId ?? 0, { query: { enabled: openId !== null, queryKey: getGetCargoQueryKey(openId ?? 0), refetchInterval: liveInterval(30_000) } });
  const decide = useDecideCargo();

  const refresh = () => void invalidateCargo(qc);

  const close = () => {
    setOpenId(null);
    setFocusRecord(undefined);
    if (search) go(location, { replace: true });
  };

  const confirm = () => {
    if (!ask || decide.isPending) return;
    setErr(null);
    const { cargo, action } = ask;
    decide.mutate({ id: cargo.id, data: { action } }, {
      onSuccess: (updated) => {
        // The card stays open and shows the new status at once.
        qc.setQueryData(getGetCargoQueryKey(cargo.id), updated);
        toast({ title: t(action === "review" ? "wh.act.reviewed" : "wh.act.cancelled") });
        setAsk(null);
        refresh();
      },
      // A status somebody else changed in the meantime: the server says which, and the card is read again.
      onError: (e) => { setErr(apiErrorMessage(e)); refresh(); },
    });
  };

  const items = q.data?.items ?? [];
  const row = (warehouse ? overview.data?.items : items)?.find((c) => c.id === openId) ?? null;
  const current = detail.data?.id === openId ? detail.data : null;
  const pending = count.data?.pending ?? 0;
  const dispatchCount = count.data?.dispatch ?? 0;
  const tabs: { key: CargoList; label: ReactNode }[] = CARGO_LISTS.map((key) => ({
    key,
    label: key === "pending"
      ? <>{t("wh.tab.pending")}{pending > 0 && <span className="rounded bg-[#fff0cf] px-1.5 py-0.5 text-[11.5px] font-semibold leading-none text-[#9b6b14]" data-testid="badge-tab-pending">{pending}</span>}</>
      : key === "dispatch" && dispatchCount > 0
        ? <>{t("wh.tab.dispatch")} <span className="text-[12px] tabular-nums">({fmtNum(dispatchCount)})</span></>
        : tk("wh.tab", key),
  }));
  const panel = list === "panel";
  const dispatch = list === "dispatch";
  const showPages = !panel && !dispatch;
  const decided = list === "in_review" || list === "cancelled";
  const recordsLabel = t(variant === "scale" ? "wh.col.records" : "wh.col.documents");
  const exportHref = `${apiBase}/cargo/export?${warehouse ? warehouseExportQuery : new URLSearchParams({ list, ...narrowed }).toString()}`;
  const steps: CargoDecisionInputAction[] = !canDecide || !current || current.origin !== "bot" || current.list === "dispatch" ? [] : current.status === "pending" ? ["cancel", "review"] : current.status === "in_review" ? ["cancel"] : [];

  return (
    <BoardFrame
      embedded={embedded}
      title={title}
      sub={sub}
      actions={canExport && (
        <a href={exportHref} target="_blank" rel="noreferrer" className={btnClass("default")} data-testid="link-cargo-export">
          <FileSpreadsheet size={13} />{t("wh.export")}
        </a>
      )}
    >
      {warehouse ? (
        <><WarehouseRepairReport onOpen={(id,rid) => { setFocusRecord(rid); setOpenId(id); }} />
        <WarehouseOverviewContent direction={warehouseDirection} onDirection={v => { setWarehouseDirection(v); setPage(1); }}
          period={warehousePeriod} query={overview} onPrepare={prepareOverview} onPage={setPage} onOpen={setOpenId} /></>
      ) : (
        <>
      <Tabs value={list} onChange={(v) => { setList(v); setPage(1); }} items={tabs} />
      <FilterBar initial={filter} onApply={applyFilter} />
      <section className="sb-card overflow-hidden" data-testid={`list-cargo-${list}`}>
        {q.isLoading ? <SkeletonRows rows={6} /> : !q.data ? (
          <ErrorState onRetry={() => q.refetch()} text={apiStatus(q.error) === 400 ? apiErrorMessage(q.error) : undefined} />
        ) : !items.length ? (
          <EmptyState title={t("wh.empty")} text={t("wh.emptyText")} icon={<Package size={20} strokeWidth={1.6} />} />
        ) : (
          <>
            {wide ? (
              <div className="overflow-x-auto">
                <table className="sb-table w-full">
                  <thead><tr>
                    <th className="px-4 py-2">{t("wh.col.number")}</th>
                    {dispatch && <th className="px-4 py-2">{t("common.status")}</th>}
                    <th className="px-4 py-2">{t("wh.col.direction")}</th>
                    <th className="px-4 py-2">{t("wh.col.createdAt")}</th>
                    <th className="px-4 py-2">{t(panel ? "wh.col.openedBy" : "wh.col.sender")}</th>
                    {decided && <th className="px-4 py-2">{t("wh.col.statusAt")}</th>}
                    {dispatch && <th className="px-4 py-2">{t("wh.overview.vehicle")}</th>}
                    {showPages && <th className="px-4 py-2 text-right">{t("wh.col.pages")}</th>}
                    <th className="px-4 py-2 text-right">{recordsLabel}</th>
                    <th className="px-4 py-2" />
                  </tr></thead>
                  <WindowedRows columns={6 + Number(decided) + Number(showPages) + (dispatch ? 2 : 0)} items={items}>
                    {(c) => (
                      <tr key={c.id} className="sb-click" onClick={() => setOpenId(c.id)} data-testid={`row-cargo-${c.id}`}>
                        <td className="px-4 py-2.5 font-bold" data-testid={`text-cargo-number-${c.id}`}>
                          {c.number}<DispatchRequest dispatch={c.dispatch} />
                        </td>
                        {dispatch && <td className="px-4 py-2.5"><CargoStatusPill list={c.list} dispatch={c.dispatch} testId={`pill-cargo-status-${c.id}`} /></td>}
                        <td className="px-4 py-2.5"><CargoDirectionTag direction={c.direction} /></td>
                        <td className="px-4 py-2.5">{fmtDT(c.createdAt)}</td>
                        <td className="px-4 py-2.5"><CargoFrom cargo={c} /></td>
                        {decided && <td className="px-4 py-2.5">{fmtDT(c.statusAt)}</td>}
                        {dispatch && <td className="px-4 py-2.5 font-semibold">{dash(c.dispatch?.plateNumber)}</td>}
                        {showPages && <td className="px-4 py-2.5 text-right tabular-nums">{c.pageCount}</td>}
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums" data-testid={`text-cargo-records-${c.id}`}>{c.recordCount}</td>
                        <td className="px-4 py-2.5 text-[#8a99aa]"><ChevronRight size={14} /></td>
                      </tr>
                    )}
                  </WindowedRows>
                </table>
              </div>
            ) : (
              <div className="divide-y divide-[#e7edf4]">
                {items.map((c) => (
                  <button key={c.id} type="button" onClick={() => setOpenId(c.id)} className="block w-full p-3.5 text-left hover:bg-[#edf4fe]" data-testid={`card-cargo-${c.id}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[14.5px] font-bold">{cargoTitle(c)}</span>
                      <span className="text-[12.5px]"><CargoDirectionTag direction={c.direction} /></span>
                    </div>
                    {c.dispatch && <div className="mt-1 flex flex-wrap items-center gap-2">
                      <DispatchRequest dispatch={c.dispatch} />
                      <CargoStatusPill list={c.list} dispatch={c.dispatch} testId={`pill-cargo-status-${c.id}`} />
                    </div>}
                    <div className="mt-1 text-[12.5px]"><CargoFrom cargo={c} /></div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-[#60758e]">
                      <span>{fmtDT(c.createdAt)}</span>
                      {dispatch && <b>{dash(c.dispatch?.plateNumber)}</b>}
                      {showPages && <span>{t("wh.col.pages")}: <b className="text-[#0b1f3a]">{c.pageCount}</b></span>}
                      <span>{recordsLabel}: <b className="text-[#0b1f3a]">{c.recordCount}</b></span>
                    </div>
                  </button>
                ))}
              </div>
            )}
            <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} shown={items.length} onPage={setPage} summary={t("wh.paging", { shown: items.length, total: q.data.total })} />
          </>
        )}
      </section>
        </>
      )}

      <Modal open={openId !== null} onClose={close} title={current ? cargoTitle(current) : row ? cargoTitle(row) : t("wh.cargo.one")} wide>
        {openId !== null && (
          <div className="max-h-[75dvh] overflow-y-auto pr-1" data-testid="card-cargo">
            {current ? (
              <>
                <CargoCard cargo={current} variant={variant} focusRecord={focusRecord} />
                {steps.length > 0 && (
                  <ModalFooter>
                    {steps.map((action) => (
                      <Btn key={action} variant={action === "review" ? "primary" : "danger"} onClick={() => { setErr(null); setAsk({ cargo: current, action }); }} testId={`button-cargo-${action}`}>
                        {t(action === "review" ? "wh.act.review" : "wh.act.cancel")}
                      </Btn>
                    ))}
                  </ModalFooter>
                )}
              </>
            ) : detail.isError ? (
              apiStatus(detail.error) === 404 ? <EmptyState title={t("wh.card.notFound")} icon={<Package size={20} strokeWidth={1.6} />} /> : <ErrorState onRetry={() => detail.refetch()} />
            ) : <SkeletonRows rows={5} />}
          </div>
        )}
      </Modal>

      <Modal open={!!ask} onClose={() => setAsk(null)} title={ask ? t(ask.action === "review" ? "wh.act.reviewTitle" : "wh.act.cancelTitle") : ""}>
        {ask && (
          <>
            <p className="text-[13px] leading-relaxed text-[#30465f]" data-testid="text-cargo-confirm">
              {t(ask.action === "review" ? "wh.act.reviewText" : "wh.act.cancelText", { n: ask.cargo.number })}
            </p>
            <FormError message={err} />
            <ModalFooter>
              <Btn onClick={() => setAsk(null)}>{t("common.cancel")}</Btn>
              <Btn variant={ask.action === "review" ? "primary" : "danger"} disabled={decide.isPending} onClick={confirm} testId="button-cargo-confirm">
                {t(ask.action === "review" ? "wh.act.review" : "wh.act.cancel")}
              </Btn>
            </ModalFooter>
          </>
        )}
      </Modal>
    </BoardFrame>
  );
}

/** One cargo: who sent it, the invoice pages, the Tərəzi records linked to it with their weights, and what happened to it. */
function CargoCard({ cargo, variant, focusRecord }: { cargo: CargoDetail; variant: Variant; focusRecord?: number }) {
  const bot = cargo.origin === "bot";
  const { dispatch } = cargo;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <CargoStatusPill list={cargo.list} dispatch={dispatch} testId="pill-cargo-status" />
        <span className="text-[13px]"><CargoDirectionTag direction={cargo.direction} testId="text-cargo-direction" /></span>
        {dispatch && <b className="text-[13px]">{t("bot.req.title", { n: dispatch.requestNumber })}</b>}
        <span className="text-[12px] text-[#788da7]">{t(bot ? "wh.card.origin.bot" : "wh.card.origin.panel")}</span>
      </div>
      <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
        {cargo.sender ? (
          <>
            <Info label={t("wh.col.sender")} testId="text-cargo-sender">{senderName(cargo.sender)}</Info>
            <Info label={t("wh.card.senderPhone")}><span className="font-mono">{cargo.sender.phone}</span></Info>
            <Info label={t("bot.field.position")}>{dash(cargo.sender.position)}</Info>
            <Info label={t("bot.field.company")}>{dash(cargo.sender.company)}</Info>
          </>
        ) : (
          <Info label={t("wh.col.openedBy")} testId="text-cargo-opened-by">{dash(cargo.openedByName)}</Info>
        )}
        <Info label={t("wh.col.createdAt")}>{fmtDT(cargo.createdAt)}</Info>
        {bot && !dispatch && <Info label={t("wh.col.statusAt")}>{fmtDT(cargo.statusAt)}</Info>}
        {dispatch && <>
          <Info label={t("bot.req.plate")}>{dash(dispatch.plateNumber)}</Info>
          {variant === "scale" && <Info label={t("wh.overview.product")} className="sm:col-span-2">{dash(dispatch.products.join(", "))}</Info>}
        </>}
      </div>

      {dispatch && variant === "warehouse" && <WarehouseDispatchDetail id={cargo.id} />}
      {(!dispatch || cargo.media.length > 0) && <div className="mt-3 border-t border-[#e7edf4] pt-3" data-testid="section-cargo-pages">
        <div className="sb-label mb-2 text-[11.5px]">{t(dispatch ? "bot.req.media" : "wh.card.pages")} · {cargo.media.length}</div>
        {cargo.media.length ? (
          <div className="flex flex-wrap gap-2.5">{cargo.media.map((m, i) => <MediaTile key={m.id} media={m} label={t("wh.card.page", { n: i + 1 })} />)}</div>
        ) : <div className="text-[12.5px] text-[#8a99aa]">{t(bot ? "wh.card.noPages" : "wh.card.noPagesPanel")}</div>}
      </div>}

      <div className="mt-3 border-t border-[#e7edf4] pt-3" data-testid="section-cargo-records">
        <div className="sb-label mb-2 text-[11.5px]">{t(variant === "scale" ? "wh.col.records" : "wh.col.documents")} · {cargo.records.length}</div>
        {cargo.records.length ? (variant === "warehouse" ? <WarehouseRecordDetail key={cargo.id} initialId={focusRecord} cargoId={cargo.id} records={cargo.records} /> : <LinkedRecords records={cargo.records} variant={variant} />) : (
          <div className="text-[12.5px] text-[#8a99aa]">{t(variant === "scale" ? "wh.card.noRecords" : "wh.card.noDocuments")}</div>
        )}
      </div>
    </>
  );
}

/**
 * The Tərəzi records of a cargo with what the weighbridge receipt says: its
 * number, Brutto, Tara, Netto and the time. The figures are the record's own,
 * read with every answer of the server — a weight read later shows here by
 * itself. In Tərəzi the line opens the record; in Mərkəzi Anbar it is read only.
 */
function LinkedRecords({ records, variant }: { records: CargoRecord[]; variant: Variant }) {
  const wide = useBreakpoint("sm");
  const L = useLabels();
  const name = (r: CargoRecord) => {
    const text = t("wh.card.record", { id: r.recordId });
    return variant === "scale"
      ? <Link href={`/records/${r.recordId}`} className="font-bold text-[#1e6fd9] hover:underline" data-testid={`link-cargo-record-${r.recordId}`}>{text}</Link>
      : <span className="font-bold">{text}</span>;
  };
  // A paper document is not an indicator reading. Show its number and
  // mass in the same columns, explicitly labelled on both layouts.
  const number = (r: CargoRecord) => r.receiptNo?.trim() ||
    (r.documentNo?.trim() ? t("rec.documentNo") + " " + r.documentNo : "—");
  const weight = (r: CargoRecord) => r.netKg != null ? fmtKg(r.netKg)
    : r.documentWeightKg != null ? <>{fmtKg(r.documentWeightKg)} <small>{t("ws.document")}</small></> : "—";
  const about = (r: CargoRecord) => (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[#788da7]">
      <span>{L.op(r.operationType)}</span>
      {r.receiptNo && r.documentNo && <span>{t("rec.documentNo")}: {r.documentNo}</span>}
      {r.netKg != null && r.documentWeightKg != null && <span>{t("rec.docWeight")}: {fmtKg(r.documentWeightKg)}</span>}
      {r.status === "cancelled" && <Pill tone="rejected">{t("wh.card.recordCancelled")}</Pill>}
    </div>
  );
  return wide ? (
    <div className="overflow-x-auto rounded-md border border-[#e3eaf3]">
      <table className="sb-table sb-linked-weights w-full">
        <thead><tr>
          <th className="p-2">{t("wh.card.recordCol")}</th>
          <th className="p-2">{t("rec.plate")}</th>
          <th className="p-2">{t("wh.card.numberOrDoc")}</th>
          <th className="p-2 text-right">{t("rec.gross")}</th>
          <th className="p-2 text-right">{t("rec.tare")}</th>
          <th className="p-2 text-right">{t("wh.card.netOrDoc")}</th>
          <th className="p-2">{t("wh.card.time")}</th>
        </tr></thead>
        <WindowedRows columns={7} items={records}>
          {(r) => (
            <tr key={r.recordId} data-testid={`row-cargo-record-${r.recordId}`}>
              <td className="p-2">{name(r)}{about(r)}</td>
              <td className="p-2 font-mono font-semibold">{r.plateNumber}</td>
              <td className="p-2 font-semibold" data-testid={`text-cargo-receipt-${r.recordId}`}>{number(r)}</td>
              <td className="p-2 text-right tabular-nums" data-testid={`text-cargo-gross-${r.recordId}`}>{fmtKg(r.grossKg)}</td>
              <td className="p-2 text-right tabular-nums" data-testid={`text-cargo-tare-${r.recordId}`}>{fmtKg(r.tareKg)}</td>
              <td className="p-2 text-right font-bold tabular-nums" data-testid={`text-cargo-net-${r.recordId}`}>{weight(r)}</td>
              <td className="p-2">{fmtDT(r.at)}</td>
            </tr>
          )}
        </WindowedRows>
      </table>
    </div>
  ) : (
    <div className="space-y-2">
      {records.map((r) => (
        <div key={r.recordId} className="rounded-md border border-[#e3eaf3] p-2.5" data-testid={`card-cargo-record-${r.recordId}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13.5px]">
            {name(r)}
            <span className="font-mono text-[12.5px] font-semibold">{r.plateNumber}</span>
          </div>
          {about(r)}
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[12.5px]">
            <Fact label={t("wh.card.numberOrDoc")}>{number(r)}</Fact>
            <Fact label={t("wh.card.time")}>{fmtDT(r.at)}</Fact>
            <Fact label={t("rec.gross")}>{fmtKg(r.grossKg)}</Fact>
            <Fact label={t("rec.tare")}>{fmtKg(r.tareKg)}</Fact>
            <Fact label={t("wh.card.netOrDoc")}><b>{weight(r)}</b></Fact>
          </dl>
        </div>
      ))}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11.5px] text-[#788da7]">{label}</dt>
      <dd className="font-semibold tabular-nums">{children}</dd>
    </div>
  );
}
