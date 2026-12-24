import { isLive } from "@/lib/live-updates";
import { useQueryClient } from "@tanstack/react-query";
import { ListRefresh } from "@/components/sb/list-refresh";
import { templateIndex } from "@/lib/registration-template-search";
import { searchWriting } from "@/components/sb/writing-assist";
import { DateTimeField } from "@/components/sb/date-time-field";
import { useMemo, useState } from "react";
import { Download, Filter, Plus, Search, X } from "lucide-react";
import {
  Direction, OperationType, RecordOrigin, RecordStatus, RecordWithoutParameter, getListRecordsQueryKey, getListRecordsQueryOptions, useListRecords,
  type ListRecordsParams,
} from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { useBreakpoint } from "@/hooks/use-breakpoint";
import { UNITS, useLabels } from "@/lib/meta";
import { apiBase } from "@/lib/format";
import { isYmd, positiveInt, useDebouncedText, useUrlState, type UrlPatch } from "@/lib/url-state";
import { t, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, LinkBtn, Page, Pager, SkeletonRows, btnClass } from "@/components/sb/ui";
import { CatalogPicker, type Picked } from "@/components/sb/catalog-picker";
import { RecordsTable } from "@/components/sb/records";
import { SearchField } from "@/components/sb/search-field";
import { isLeadershipRole } from "@/lib/leadership";
import { Select } from "@/dasinma/shared";

const PAGE_SIZE = 50;

const TYPES = Object.values(OperationType);
const DIRECTIONS = Object.values(Direction);
const STATUSES = Object.values(RecordStatus);
const ORIGINS = Object.values(RecordOrigin);
const WITHOUT = Object.values(RecordWithoutParameter);

function oneOf<T extends string>(list: readonly T[], value: string): T | undefined {
  return (list as readonly string[]).includes(value) ? (value as T) : undefined;
}

/** Names of the chosen catalog rows travel with the address only to be shown; the server gets the ids. */
const LABEL_OF = { companyId: "companyLabel", projectId: "projectLabel", productId: "productLabel" } as const;

/** What narrows the list from behind the «Filtr» button — the row opens by itself when the address carries one of them. */
const EXTRA = ["origin", "status", "plate", "companyId", "projectId", "productId", "onSite"];

/** A narrowing that comes with a link from a report and has no control of its own: shown as a label that can be taken off. */
type Scope = { key: string; text: string; remove: UrlPatch };

/**
 * The records list. Everything that narrows it lives in the address, so a row
 * of a report opens exactly the records it counts, the Excel export takes the
 * same records, and coming back from a record card finds the list as it was.
 */
export default function Records() {
  const { canAny, visibleTypes, tracksTrips, session } = useAuth();
  const leadership = isLeadershipRole(session.user.role);
  const L = useLabels();
  const url = useUrlState();
  const types = visibleTypes ? TYPES.filter((o) => visibleTypes.includes(o)) : TYPES;

  const q = url.get("q");
  const plate = url.get("plate");
  const operationType = oneOf(types, url.get("operationType"));
  const direction = oneOf(DIRECTIONS, url.get("direction"));
  const status = oneOf(STATUSES, url.get("status"));
  const origin = oneOf(ORIGINS, url.get("origin"));
  const dateFrom = isYmd(url.get("dateFrom")) ? url.get("dateFrom") : "";
  const dateTo = isYmd(url.get("dateTo")) ? url.get("dateTo") : "";
  const onSite = url.get("onSite") === "true" && tracksTrips;
  const page = positiveInt(url.get("page")) ?? 1;

  const senderCompanyName = url.get("senderCompanyName");
  const projectName = url.get("projectName");
  const productName = url.get("productName");
  const lineUnit = url.get("lineUnit");
  const documentNo = url.get("documentNo");
  const without = oneOf(WITHOUT, url.get("without"));
  const excludeCancelled = url.get("excludeCancelled") === "true";
  const createdById = positiveInt(url.get("createdById"));

  /** Any change of what is listed starts from the first page again. */
  const set = (patch: UrlPatch) => url.set({ ...patch, page: null });

  const picked = (id: keyof typeof LABEL_OF): Picked | null => {
    const n = positiveInt(url.get(id));
    return n ? { id: n, label: url.get(LABEL_OF[id]) || t("pick.unnamed") } : null;
  };
  const pick = (id: keyof typeof LABEL_OF) => (value: Picked | null) => set({ [id]: value?.id ?? null, [LABEL_OF[id]]: value?.label ?? null });
  const [company, project, product] = [picked("companyId"), picked("projectId"), picked("productId")];

  const [qText, setQText, commitSearch] = useDebouncedText(q, (text) => set({ q: text || null }));
  const [plateText, setPlateText, commitPlate] = useDebouncedText(plate, (text) => set({ plate: text || null }));

  const desktop = useBreakpoint("lg");
  const [mobileFilters, setMobileFilters] = useState(false);
  const [extraOpen, setExtraOpen] = useState(() => EXTRA.some((k) => url.get(k)));
  // Keep the desktop detail row expanded for applied filters. Phones show an active count instead.
  const extra = extraOpen || EXTRA.some((k) => url.get(k));
  const expanded = desktop ? extra : mobileFilters;
  const activeCount = [dateFrom, dateTo, operationType, direction, origin, status, plate, company, project, product, onSite].filter(Boolean).length;

  const filters = {
    ...(q ? { q } : {}),
    ...(plate ? { plate } : {}),
    ...(operationType ? { operationType } : {}),
    ...(direction ? { direction } : {}),
    ...(status ? { status } : {}),
    ...(origin ? { origin } : {}),
    ...(dateFrom ? { dateFrom } : {}),
    ...(dateTo ? { dateTo } : {}),
    ...(company ? { companyId: company.id } : {}),
    ...(project ? { projectId: project.id } : {}),
    ...(product ? { productId: product.id } : {}),
    ...(senderCompanyName ? { senderCompanyName } : {}),
    ...(projectName ? { projectName } : {}),
    ...(productName ? { productName } : {}),
    ...(lineUnit ? { lineUnit } : {}),
    ...(documentNo ? { documentNo } : {}),
    ...(without ? { without } : {}),
    ...(excludeCancelled ? { excludeCancelled } : {}),
    ...(createdById ? { createdById } : {}),
  } satisfies ListRecordsParams;
  const params: ListRecordsParams = { ...filters, ...(onSite ? { onSite } : {}), page, pageSize: PAGE_SIZE };

  const list = useListRecords(params, { query: { queryKey: getListRecordsQueryKey(params), placeholderData: (prev) => prev } });
  const searchNames = useMemo(() => templateIndex((list.data?.items ?? []).flatMap(r =>
    [r.senderCompanyName ?? "", r.receiverCompanyName ?? "", r.projectName ?? ""]), [], "senders"), [list.data]);

  // The file carries the whole list as narrowed here — not one page of it.
  const exportQuery = new URLSearchParams(Object.entries(filters).map(([k, v]) => [k, String(v)])).toString();
  const exportHref = `${apiBase}/records/export${exportQuery ? `?${exportQuery}` : ""}`;

  const unitText = (unit: string): string => (unit === "none" ? t("hl.noUnit") : unit.startsWith("text:") ? unit.slice(5) : (UNITS as readonly string[]).includes(unit) ? L.unit(unit) : unit);
  const scopes: Scope[] = [];
  if (senderCompanyName) scopes.push({ key: "sender", text: t("list.scope.sender", { name: senderCompanyName }), remove: { senderCompanyName: null } });
  if (projectName) scopes.push({ key: "project", text: t("list.scope.project", { name: projectName }), remove: { projectName: null } });
  // The unit belongs to the same goods line as the material, so the two are one label.
  if (productName) scopes.push({ key: "product", text: lineUnit ? t("list.scope.productUnit", { name: productName, unit: unitText(lineUnit) }) : t("list.scope.product", { name: productName }), remove: { productName: null, lineUnit: null } });
  else if (lineUnit) scopes.push({ key: "unit", text: t("list.scope.unit", { unit: unitText(lineUnit) }), remove: { lineUnit: null } });
  if (documentNo) scopes.push({ key: "document", text: t("list.scope.document", { no: documentNo }), remove: { documentNo: null } });
  if (without) scopes.push({ key: "without", text: t(`list.scope.without.${without}` as TKey), remove: { without: null } });
  if (createdById) scopes.push({ key: "creator", text: url.get("creatorLabel") ? t("list.scope.creator", { name: url.get("creatorLabel") }) : t("list.scope.creatorUnnamed"), remove: { createdById: null, creatorLabel: null } });
  if (excludeCancelled) scopes.push({ key: "active", text: t("list.scope.excludeCancelled"), remove: { excludeCancelled: null } });

  const clear = () => url.reset();

  const canExport = canAny("records.export.full", "records.export.own7d");
  const canCreate = canAny("records.create.scale", "records.create.other");
  const d = list.data;
  const qc = useQueryClient();
  function prepare(target: number) {
    if (!isLive() || list.isPlaceholderData || !d || Math.abs(target - d.page) !== 1 ||
        target < 1 || target > Math.ceil(d.total / d.pageSize)) return;
    return qc.prefetchQuery({ ...getListRecordsQueryOptions({ ...params, page: target }), retry: false });
  }

  const filterButtons = (
    <>
      <Btn expanded={expanded} onClick={() => desktop ? setExtraOpen(!extra) : setMobileFilters(!mobileFilters)} className={cn("sb-more-filters", (expanded || !desktop && activeCount > 0) && "border-[#b9d3f3] bg-[#e8f1fd] text-[#1763c5]")} testId="button-more-filters">
        <Filter size={13} />{t("list.moreFilters")}{!desktop && activeCount > 0 && ` (${activeCount})`}
      </Btn>
      <Btn onClick={clear} variant="ghost" testId="button-clear-filters"><X size={13} />{t("common.clear")}</Btn>
    </>
  );

  return (
    <Page
      title={t("list.title")}
      sub={t("list.sub")}
      actions={
        <>
          {canExport && (
            <a href={exportHref} target="_blank" rel="noreferrer" className={btnClass("default")} data-testid="link-export">
              <Download size={13} />{t("list.export")}
            </a>
          )}
          {canCreate && <LinkBtn href="/records/new" variant="primary" testId="link-new-record-list"><Plus size={13} />{t("nav.newRecord")}</LinkBtn>}
        </>
      }
    >
      <ListRefresh pending={list.isPlaceholderData} />
      <section className="sb-card overflow-hidden" aria-busy={list.isFetching}>
        <div className="sb-trip-search flex flex-wrap gap-2 border-b border-[#e1e9f3] p-3">
          <SearchField {...searchWriting("query", searchNames)} className="w-full sm:w-[335px]" value={qText} onChange={setQText} onCommit={commitSearch} placeholder={t("list.searchPh")} testId="input-search" />
          {!desktop && filterButtons}
          {(desktop || mobileFilters) && (
            <>
              <label className="sb-trip-calendar contents">
                {!desktop && t("common.dateFrom")}
                <DateTimeField type="date" value={dateFrom} onChange={(e) => set({ dateFrom: e.target.value || null })} className="sb-input !h-8 lg:!w-[140px]" aria-label={t("common.dateFrom")} title={t("common.dateFrom")} data-testid="input-date-from" />
              </label>
              <label className="sb-trip-calendar contents">
                {!desktop && t("common.dateTo")}
                <DateTimeField type="date" value={dateTo} onChange={(e) => set({ dateTo: e.target.value || null })} className="sb-input !h-8 lg:!w-[140px]" aria-label={t("common.dateTo")} title={t("common.dateTo")} data-testid="input-date-to" />
              </label>
              <Select popover={leadership} value={operationType ?? ""} onChange={v => set({ operationType: v || null })} className="!h-8 lg:!w-[160px]" testId="select-type" ariaLabel={t("rec.type")}>
                <option value="">{t("rec.type")}</option>
                {types.map((o) => <option key={o} value={o}>{L.op(o)}</option>)}
              </Select>
              <Select popover={leadership} value={direction ?? ""} onChange={v => set({ direction: v || null })} className="!h-8 lg:!w-[110px]" testId="select-direction" ariaLabel={t("rec.direction")}>
                <option value="">{t("rec.direction")}</option>
                {DIRECTIONS.map((o) => <option key={o} value={o}>{L.dir(o)}</option>)}
              </Select>
            </>
          )}
          {desktop && filterButtons}
        </div>
        {expanded && (
          <div className="sb-filter-row sb-trip-filters flex flex-wrap items-center gap-2 border-b border-[#dce5ef] bg-[#edf4fd] px-3 py-2">
            <select value={origin ?? ""} onChange={(e) => set({ origin: e.target.value || null })} className="sb-input !h-8 lg:!w-[190px]" data-testid="select-origin" aria-label={t("hist.origin")}>
              <option value="">{t("hist.origin")}</option>
              {ORIGINS.map((o) => <option key={o} value={o}>{t(`hist.origin.${o}` as TKey)}</option>)}
            </select>
            <select value={status ?? ""} onChange={(e) => set({ status: e.target.value || null })} className="sb-input !h-8 lg:!w-[160px]" data-testid="select-status" aria-label={t("common.status")}>
              <option value="">{t("common.status")}</option>
              {STATUSES.map((s) => <option key={s} value={s}>{L.status(s)}</option>)}
            </select>
            <SearchField compact className="w-full sm:w-[150px]" value={plateText} onChange={text => setPlateText(text.toUpperCase())} onCommit={text => commitPlate(text.toUpperCase())} placeholder={t("list.plateFilter")} data-writing-off="" testId="input-plate-filter" />
            <CatalogPicker kind="company" value={company} onChange={pick("companyId")} placeholder={t("pick.company")} testId="pick-company" className="w-full sm:w-[210px]" />
            <CatalogPicker kind="project" value={project} onChange={pick("projectId")} placeholder={t("pick.project")} testId="pick-project" className="w-full sm:w-[210px]" />
            <CatalogPicker kind="product" value={product} onChange={pick("productId")} placeholder={t("pick.product")} testId="pick-product" className="w-full sm:w-[210px]" />
            {tracksTrips && (
              <label className="flex items-center gap-2 text-[12.5px]">
                <input type="checkbox" checked={onSite} onChange={(e) => set({ onSite: e.target.checked ? "true" : null })} className="accent-[#1e6fd9]" data-testid="checkbox-onsite" />
                <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-[#259c78]" />{t("list.onSiteOnly")}</span>
              </label>
            )}
          </div>
        )}
        {scopes.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-[#e1e9f3] bg-[#f7fafe] px-3 py-2" data-testid="list-scopes">
            <span className="mr-1 text-[12px] text-[#60758e]">{t("list.scope.title")}</span>
            {scopes.map((scope) => (
              <span key={scope.key} className="inline-flex max-w-full items-center gap-1 rounded-md border border-[#c9dcf5] bg-[#e8f1fd] py-0.5 pl-2 pr-0.5 text-[12px] font-medium text-[#1a4f96]" data-testid={`scope-${scope.key}`}>
                <span className="min-w-0 truncate">{scope.text}</span>
                <button type="button" onClick={() => set(scope.remove)} aria-label={t("list.scope.remove", { name: scope.text })} title={t("list.scope.removeTitle")} className="flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-[#d3e4fa] max-lg:size-11" data-testid={`button-scope-remove-${scope.key}`}>
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        {list.isLoading ? (
          <SkeletonRows rows={10} />
        ) : list.isError || !d ? (
          <ErrorState onRetry={() => list.refetch()} />
        ) : !d.items.length ? (
          <EmptyState title={t("list.emptyTitle")} text={t("list.emptyText")} icon={<Search size={20} />} action={<Btn onClick={clear}>{t("common.clear")}</Btn>} />
        ) : (
          <RecordsTable items={d.items} extra={extra || (!desktop && mobileFilters)} />
        )}
        {d && d.total > 0 && <Pager onPrepare={prepare} page={d.page} pageSize={d.pageSize} total={d.total} shown={d.items.length} onPage={(p) => url.set({ page: p > 1 ? p : null })} />}
      </section>
    </Page>
  );
}
