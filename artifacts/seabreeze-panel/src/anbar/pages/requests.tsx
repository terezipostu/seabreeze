import { useViewState } from "@/lib/view-memory";
import { liveInterval } from "@/lib/live-updates";
import { useState, type ReactNode } from "react";
import { ChevronRight, MessageSquareText } from "lucide-react";
import {
  getCountWarehouseRequestsQueryKey, getListWarehouseRequestsQueryKey,
  useCountWarehouseRequests, useListWarehouseRequests, type BotRequest,
} from "@workspace/api-client-react";
import { fmtDT } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { usePagedFilter } from "@/lib/debounced-filter";
import { t, tk, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, Modal, Page, Pager, Pill, SkeletonRows, Tabs } from "@/components/sb/ui";
import { FilterBar, Info, MediaTile, RequestHistory, dash, filterParams, senderName, warehouseStatusKey, type DateFilter } from "@/components/sb/bot";
import { DocumentDetail } from "@/components/sb/bot-document";

/** Refresh requests and pending count after WhatsApp or panel decisions. */
const LIVE_MS = liveInterval(5_000);

type Status = "pending" | "approved" | "cancelled";
type TypeKey = "all" | "entry" | "exit" | "declaration" | "release_act" | "leadership_act";
const TYPE_KEYS: TypeKey[] = ["all", "release_act", "leadership_act"];
const TYPE_LABEL: Record<TypeKey, TKey> = {
  all: "common.all", entry: "bot.req.kind.entry", exit: "bot.req.kind.exit", declaration: "wh.req.type.declaration",
  release_act: "bot.req.type.release_act", leadership_act: "bot.req.type.leadership_act",
};
function typeParams(type: TypeKey) {
  if (type === "entry" || type === "exit") return { kind: type, requestType: "regular" as const };
  if (type === "all") return {};
  return { requestType: type };
}
/** Mərkəzi Anbar lists only staff-created release acts, with the same scope for all permitted profiles. */
export default function WarehouseRequestsPage() {
  const { session } = useAuth();
  const merged = session.user.role === "manager" || session.user.role === "top_manager";
  const [type, setType] = useViewState<TypeKey>("type", "all");
  const [status, setStatus] = useViewState<Status>("status", "pending");
  const { page, setPage, filter, applyFilter } = usePagedFilter<DateFilter>({ search: "", dateFrom: "", dateTo: "" });
  const [openId, setOpenId] = useState<number | null>(null);
  const activeType = merged && type === "leadership_act" ? "release_act" : type;
  const params = { status, ...typeParams(activeType), ...filterParams(filter, filter.search, page) };
  const q = useListWarehouseRequests(params, { query: { queryKey: getListWarehouseRequestsQueryKey(params), refetchInterval: LIVE_MS } });
  const count = useCountWarehouseRequests({ query: { queryKey: getCountWarehouseRequestsQueryKey(), refetchInterval: LIVE_MS } });
  const items = q.data?.items ?? [];
  const current = items.find((r) => r.id === openId) ?? null;
  const pending = count.data?.pending ?? 0;
  const tabs: { key: Status; label: ReactNode }[] = [
    { key: "pending", label: <>{t("bot.req.tab.pending")}{pending > 0 && <span className="rounded bg-[#fff0cf] px-1.5 py-0.5 text-[11.5px] font-semibold leading-none text-[#9b6b14]" data-testid="badge-wh-pending">{pending}</span>}</> },
    { key: "approved", label: t("bot.req.tab.approved") },
    { key: "cancelled", label: t("bot.req.tab.cancelled") },
  ];

  return (
    <Page title={t("wh.nav.requests")} sub={t("wh.requests.sub")}>
      <div className="sb-card mb-3 flex flex-col gap-1.5 p-3" data-testid="filter-wh-request-type">
        <span className="sb-label">{t("bot.req.type")}</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("bot.req.type")}>
          {TYPE_KEYS.filter(k => !merged || k !== "leadership_act").map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={activeType === k}
              onClick={() => { setType(k); setPage(1); setOpenId(null); }}
              data-testid={`filter-wh-type-${k}`}
              className={cn(
                "h-[33px] whitespace-nowrap rounded-md border px-3 text-[13px] font-semibold transition-colors",
                activeType === k ? "border-[#1e6fd9] bg-[#e9f1fc] text-[#1e6fd9]" : "border-[#d7e1ed] bg-[#fcfdff] text-[#30465f] hover:bg-[#eaf2fc]",
              )}
            >{t(TYPE_LABEL[k])}</button>
          ))}
        </div>
      </div>
      <Tabs value={status} onChange={(s) => { setStatus(s); setPage(1); setOpenId(null); }} items={tabs} />
      <FilterBar items={q.data?.items} initial={filter} onApply={applyFilter} placeholder={t("bot.req.searchPh")} />
      <section className="sb-card overflow-hidden" data-testid={`list-wh-requests-${status}`}>
        {q.isLoading ? <SkeletonRows rows={6} /> : !q.data ? <ErrorState onRetry={() => q.refetch()} /> : !items.length ? (
          <EmptyState title={t("bot.req.empty")} text={t("bot.req.emptyText")} icon={<MessageSquareText size={20} />} />
        ) : (
          <>
            <div className="divide-y divide-[#e7edf4]">
              {items.map((r) => <Row key={r.id} r={r} onOpen={() => setOpenId(r.id)} />)}
            </div>
            <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} shown={items.length} onPage={setPage} />
          </>
        )}
      </section>
      <Modal open={!!current} onClose={() => setOpenId(null)} title={current ? t("bot.req.title", { n: current.number }) : ""} wide>
        {current && (
          <div className="max-h-[75dvh] overflow-y-auto pr-1">
            <div className="mb-3"><Pill tone={current.status === "cancelled" ? "rejected" : current.status} testId="pill-wh-request-status">{t(warehouseStatusKey(current))}</Pill></div>
            {current.document && <div className="mb-3 border-b border-[#e7edf4] pb-3"><DocumentDetail request={current} warehouseView /></div>}
            <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
              <Info label={t("bot.req.sender")}>{senderName(current.sender)}</Info>
              <Info label={t("bot.req.kind")}>{tk("bot.req.kind", current.kind)}</Info>
              {current.requestType !== "regular" && <Info label={t("bot.req.type")} testId="text-wh-request-type">{t(TYPE_LABEL[current.requestType])}</Info>}
              <Info label={t("bot.req.plate")}><span className="font-mono">{dash(current.plate)}</span></Info>
              <Info label={t("bot.req.project")}>{dash(current.project)}</Info>
              <Info label={t("bot.req.material")}>{dash(current.material)}</Info>
              <Info label={t("bot.req.destination")}>{dash(current.destination)}</Info>
              <Info label={t("bot.req.purpose")} className="sm:col-span-2">{dash(current.purpose)}</Info>
            </div>
            <RequestHistory request={current} />
            <div className="mt-3 border-t border-[#e7edf4] pt-3">
              <div className="sb-label mb-2 text-[11.5px]">{t("bot.req.media")}</div>
              {current.media.length ? <div className="flex flex-wrap gap-2.5">{current.media.map((m) => <MediaTile key={m.id} media={m} />)}</div> : <div className="text-[12.5px] text-[#8a99aa]">{t("bot.req.noMedia")}</div>}
            </div>
          </div>
        )}
      </Modal>
    </Page>
  );
}

function Row({ r, onOpen }: { r: BotRequest; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center justify-between gap-3 p-3.5 text-left hover:bg-[#edf4fe]" data-testid={`row-wh-request-${r.id}`}>
      <div className="min-w-0">
        <div className="text-[14.5px] font-bold">{t("bot.req.title", { n: r.number })} <span className="ml-1.5 text-[12px] font-semibold text-[#60758e]" data-testid={`text-wh-row-type-${r.id}`}>{r.requestType === "regular" ? tk("bot.req.kind", r.kind) : t(TYPE_LABEL[r.requestType])}</span></div>
        <div className="mt-0.5 truncate text-[12.5px] font-semibold">{senderName(r.sender)} · <span className="font-normal text-[#60758e]">{dash(r.material)} · {dash(r.destination)}</span></div>
        <div className="mt-0.5 text-[12px] text-[#60758e]">{fmtDT(r.createdAt)}{r.decidedAt ? ` → ${fmtDT(r.decidedAt)}` : ""}</div>
      </div>
      <div className="flex shrink-0 items-center gap-2"><Pill tone={r.status === "cancelled" ? "rejected" : r.status} testId={`pill-wh-status-${r.id}`}>{t(warehouseStatusKey(r))}</Pill><ChevronRight size={14} className="text-[#8a99aa]" /></div>
    </button>
  );
}
