import { useBreakpoint } from "@/hooks/use-breakpoint";
import { removePendingRequest } from "@/lib/scale-navigation";
import { useViewState } from "@/lib/view-memory";
import { liveInterval } from "@/lib/live-updates";
import { useState, type ReactNode } from "react";
import { useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight, MessageSquareText } from "lucide-react";
import {
  getCountBotRequestsQueryKey,
  getListBotRequestsQueryKey,
  useCountBotRequests,
  useDecideBotRequest,
  useListBotRequests,
  type BotRequest,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { apiErrorMessage, fmtDT } from "@/lib/format";
import { usePagedFilter } from "@/lib/debounced-filter";
import { t, tk, type TKey } from "@/i18n";
import { CargoBoard, invalidateCargo } from "@/components/sb/cargo";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, FormError, LinkBtn, Modal, ModalFooter, Page, Pager, Pill, SkeletonRows, Tabs } from "@/components/sb/ui";
import { DocumentDetail } from "@/components/sb/bot-document";
import { registrationLink } from "@/lib/record-dispatch";
import { DOCUMENT_SHORT_NAME, isDocumentType } from "@/lib/bot-document";
import { FilterBar, Info, MediaTile, dash, filterParams, requestStatusKey, senderName, type DateFilter } from "@/components/sb/bot";

/** A decision made in WhatsApp (or in the other department) shows here within this time, without a refresh. */
const LIVE_MS = liveInterval(5_000);
type Status = "pending" | "approved" | "cancelled";
type Decision = "approved" | "cancelled";

/** Direction filters include every document type for that direction. Cargo remains accessible by direct link. */
type TypeKey = "entry" | "exit" | "cargo";
const TYPE_KEYS: TypeKey[] = ["entry", "exit"];
const TYPE_LABEL: Record<TypeKey, TKey> = {
  entry: "bot.req.kind.entry", exit: "bot.req.kind.exit", cargo: "bot.req.type.cargo",
};
function typeParams(type: TypeKey) {
  if (type === "entry" || type === "exit") return { kind: type };
  return {};
}

export default function BotRequests() {
  const wide = useBreakpoint("md");
  const qc = useQueryClient();
  const { toast } = useToast();
  const { can, canAny, session } = useAuth();
  const mergeActs = session?.user.role === "manager" || session?.user.role === "top_manager";
  const canDecide = can("bot.requests.decide");
  const canRequests = canAny("bot.requests.view", "bot.requests.decide");
  const canCargo = can("cargo.view");
  const search = useSearch();
  // A record card of Tərəzi links here with `?cargo=ID`: the cargo list opens with that card.
  const linkedCargo = canCargo && !!new URLSearchParams(search).get("cargo");
  const [type, setType] = useViewState<TypeKey>("type", linkedCargo || !canRequests ? "cargo" : "entry", !linkedCargo);
  const [status, setStatus] = useViewState<Status>("status", "pending");
  const { page, setPage, filter, applyFilter } = usePagedFilter<DateFilter>({ search: "", dateFrom: "", dateTo: "" });
  const params = { status, ...typeParams(type), ...filterParams(filter, filter.search, page) };
  const q = useListBotRequests(params, { query: { queryKey: getListBotRequestsQueryKey(params), refetchInterval: LIVE_MS, enabled: type !== "cargo" && canRequests } });
  const count = useCountBotRequests({ query: { queryKey: getCountBotRequestsQueryKey(), refetchInterval: LIVE_MS } });
  const decide = useDecideBotRequest();
  const [openId, setOpenId] = useState<number | null>(null);
  const [ask, setAsk] = useState<{ req: BotRequest; decision: Decision } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: [getListBotRequestsQueryKey()[0]] });
    void invalidateCargo(qc);
    qc.invalidateQueries({ queryKey: getCountBotRequestsQueryKey() });
  };

  /**
   * The decision is saved: the request leaves every «pending» list and the counters at once, before the lists are
   * read again. It is only called after the server has answered successfully; a failed decision leaves all of it as it was.
   */
  const dropFromPending = (id: number) => {
    const key = getListBotRequestsQueryKey()[0];
    qc.setQueriesData<{ items: BotRequest[]; total: number } | undefined>(
      { predicate: (query) => query.queryKey[0] === key && (query.queryKey[1] as { status?: string } | undefined)?.status === "pending" },
      (data) => (data && data.items.some((r) => r.id === id) ? { ...data, items: data.items.filter((r) => r.id !== id), total: Math.max(0, data.total - 1) } : data),
    );
    removePendingRequest(qc, session.user.id);
    qc.setQueryData<{ pending: number } | undefined>(getCountBotRequestsQueryKey(), (data) => (data ? { ...data, pending: Math.max(0, data.pending - 1) } : data));
  };

  const confirm = () => {
    if (!ask || decide.isPending) return;
    setErr(null);
    const { req, decision } = ask;
    decide.mutate({ id: req.id, data: { status: decision } }, {
      onSuccess: () => {
        toast({ title: t(decision === "approved" ? "bot.req.approved" : "bot.req.cancelled") });
        dropFromPending(req.id);
        setAsk(null); setOpenId(null); refresh();
      },
      onError: (e) => {
        const conflict = (e as { status?: number })?.status === 409;
        setErr(conflict ? t("bot.req.conflict") : apiErrorMessage(e));
        refresh();
      },
    });
  };

  const items = q.data?.items ?? [];
  const current = items.find((r) => r.id === openId) ?? null;
  const registration = current && canCargo && can("bot.requests.view")
    ? registrationLink(current, can("records.create.other"), can("records.create.scale")) : null;
  const pending = count.data?.pending ?? 0;
  const tabs: { key: Status; label: ReactNode }[] = [
    { key: "pending", label: <>{t("bot.req.tab.pending")}{pending > 0 && <span className="rounded bg-[#fff0cf] px-1.5 py-0.5 text-[11.5px] font-semibold leading-none text-[#9b6b14]" data-testid="badge-tab-pending">{pending}</span>}</> },
    { key: "approved", label: t("bot.req.tab.approved") },
    { key: "cancelled", label: t("bot.req.tab.cancelled") },
  ];

  const typeKeys = TYPE_KEYS.filter(() => canRequests);
  const typeBar = canRequests ? (
    <div className="sb-card mb-3 flex flex-col gap-1.5 p-3" data-testid="filter-request-type">
      <span className="sb-label">{t("bot.req.type")}</span>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("bot.req.type")}>
        {typeKeys.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={type === k}
            onClick={() => { setType(k); setPage(1); setOpenId(null); }}
            data-testid={`filter-type-${k}`}
            className={cn(
              "h-[33px] whitespace-nowrap rounded-md border px-3 text-[13px] font-semibold transition-colors",
              type === k ? "border-[#1e6fd9] bg-[#e9f1fc] text-[#1e6fd9]" : "border-[#d7e1ed] bg-[#fcfdff] text-[#30465f] hover:bg-[#eaf2fc]",
            )}
          >
            {t(TYPE_LABEL[k])}
          </button>
        ))}
      </div>
    </div>
  ) : null;

  if (type === "cargo") {
    return (
      <Page title={t("nav.botRequests")} sub={t("bot.req.sub")}>
        {typeBar}
        <CargoBoard variant="scale" embedded title={t("bot.req.type.cargo")} sub={t("wh.req.sub")} canDecide={can("cargo.decide")} />
      </Page>
    );
  }

  return (
    <Page title={t("nav.botRequests")} sub={t("bot.req.sub")}>
      {typeBar}
      <Tabs value={status} onChange={(s) => { setStatus(s); setPage(1); setOpenId(null); }} items={tabs} />
      <FilterBar items={q.data?.items} initial={filter} onApply={applyFilter} placeholder={t("bot.req.searchPh")} />
      <section className="sb-card overflow-hidden">
        {q.isLoading ? <SkeletonRows rows={6} /> : !q.data ? <ErrorState onRetry={() => q.refetch()} /> : !items.length ? (
          <EmptyState title={t("bot.req.empty")} text={t("bot.req.emptyText")} icon={<MessageSquareText size={20} />} />
        ) : (
          <>
            {wide ? (
              <div className="overflow-x-auto">
                <table className="sb-table w-full">
                  <thead><tr>
                    <th className="px-4 py-2">{t("bot.req.number")}</th>
                    <th className="px-4 py-2">{t("bot.req.kind")}</th>
                    <th className="px-4 py-2">{t("bot.req.statusCol")}</th>
                    <th className="px-4 py-2">{t("bot.req.createdAt")}</th>
                    <th className="px-4 py-2">{t("bot.req.sender")}</th>
                    <th className="px-4 py-2">{t("bot.req.plate")}</th>
                    <th className="px-4 py-2">{t("bot.req.project")}</th>
                    <th className="px-4 py-2">{t("bot.req.material")}</th>
                    <th className="px-4 py-2">{t("bot.req.destination")}</th>
                    <th className="px-4 py-2" />
                  </tr></thead>
                  <tbody>
                    {items.map((r) => (
                      <tr key={r.id} className="sb-click" onClick={() => setOpenId(r.id)} data-testid={`row-request-${r.id}`}>
                        <td className="px-4 py-2.5 font-bold">{r.number}{isDocumentType(r.requestType) && r.documentNumber != null && <div className="text-[11px] font-semibold text-[#788da7]" data-testid={`text-document-no-${r.id}`}>{DOCUMENT_SHORT_NAME[r.requestType]} № {r.documentNumber}</div>}</td>
                        <td className="px-4 py-2.5"><KindPill kind={r.kind} /><TypePill type={r.requestType} /><SourcePill source={r.sourceKind} />{r.status === "pending" && r.managerNotice?.state === "waiting" && <span className="ml-1.5 rounded bg-[#fff0cf] px-1.5 py-0.5 text-[11px] font-semibold text-[#9b6b14]" data-testid={`badge-waiting-${r.id}`}>{t("bot.req.waitingBadge")}</span>}</td>
                        <td className="px-4 py-2.5"><Pill tone={r.status === "cancelled" ? "rejected" : r.status} testId={`pill-status-${r.id}`}>{tk("bot.req.status", requestStatusKey(r))}</Pill></td>
                        <td className="px-4 py-2.5">{fmtDT(r.createdAt)}</td>
                        <td className="px-4 py-2.5"><div className="font-semibold">{senderName(r.sender)}</div><div className="text-[11.5px] text-[#788da7]">{r.sender.company}</div></td>
                        <td className="px-4 py-2.5 font-mono font-semibold">{dash(r.plate)}</td>
                        <td className="max-w-[180px] truncate px-4 py-2.5">{dash(r.project)}</td>
                        <td className="max-w-[160px] truncate px-4 py-2.5">{dash(r.material)}</td>
                        <td className="max-w-[160px] truncate px-4 py-2.5">{dash(r.destination)}</td>
                        <td className="px-4 py-2.5 text-[#8a99aa]"><ChevronRight size={14} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="divide-y divide-[#e7edf4]">
                {items.map((r) => (
                  <button key={r.id} type="button" onClick={() => setOpenId(r.id)} className="block w-full p-3.5 text-left hover:bg-[#edf4fe]" data-testid={`card-request-${r.id}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[14.5px] font-bold">{t("bot.req.title", { n: r.number })}</span>
                      <span><KindPill kind={r.kind} /><TypePill type={r.requestType} /><SourcePill source={r.sourceKind} /></span>
                    </div>
                    <div className="mt-1"><Pill tone={r.status === "cancelled" ? "rejected" : r.status}>{tk("bot.req.status", requestStatusKey(r))}</Pill></div>
                    <div className="mt-1 text-[12.5px] font-semibold">{senderName(r.sender)} · <span className="font-normal text-[#60758e]">{r.sender.company}</span></div>
                    <div className="mt-1 flex flex-wrap gap-x-3 text-[12px] text-[#60758e]">
                      <span className="font-mono font-semibold text-[#0b1f3a]">{dash(r.plate)}</span>
                      <span>{fmtDT(r.createdAt)}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
            <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} shown={items.length} onPage={setPage} />
          </>
        )}
      </section>

      <Modal open={!!current} onClose={() => setOpenId(null)} title={current ? t("bot.req.title", { n: current.number }) : ""} wide>
        {current && (
          <div className="max-h-[75dvh] overflow-y-auto pr-1">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span><KindPill kind={current.kind} /><TypePill type={current.requestType} /><SourcePill source={current.sourceKind} /></span>
              <Pill tone={current.status === "cancelled" ? "rejected" : current.status} testId="pill-request-status">{tk("bot.req.status", requestStatusKey(current))}</Pill>
            </div>
            <div className="grid grid-cols-1 gap-x-5 gap-y-2 sm:grid-cols-2">
              <Info label={t("bot.req.sender")} testId="text-sender-name">{senderName(current.sender)}</Info>
              <Info label={t("bot.req.senderPhone")} testId="text-sender-phone"><span className="font-mono">{current.sender.phone}</span></Info>
              <Info label={t("bot.field.position")}>{dash(current.sender.position)}</Info>
              <Info label={t("bot.field.company")}>{dash(current.sender.company)}</Info>
            </div>
            {current.document ? <div className="mt-2 border-t border-[#e7edf4] pt-2"><DocumentDetail request={current} /></div> : (
              <div className="mt-2 grid grid-cols-1 gap-x-5 gap-y-2 border-t border-[#e7edf4] pt-2 sm:grid-cols-2">
                <Info label={t("bot.req.plate")} testId="text-request-plate"><span className="font-mono">{dash(current.plate)}</span></Info>
                <Info label={t("bot.req.project")} testId="text-request-project">{dash(current.project)}</Info>
                <Info label={t("bot.req.material")} testId="text-request-material">{dash(current.material)}</Info>
                <Info label={t("bot.req.destination")} testId="text-request-destination">{dash(current.destination)}</Info>
                <Info label={t("bot.req.purpose")} testId="text-request-purpose" className="sm:col-span-2">{dash(current.purpose)}</Info>
              </div>
            )}
            <div className="mt-2 border-t border-[#e7edf4] pt-2">
              <div className="sb-label mb-1.5 text-[11.5px]">{t("bot.req.media")}</div>
              {current.media.length ? (
                <div className="flex flex-wrap gap-2">{current.media.map((m) => <MediaTile key={m.id} media={m} />)}</div>
              ) : <div className="text-[12.5px] text-[#8a99aa]">{t("bot.req.noMedia")}</div>}
            </div>
            {registration && (
              <ModalFooter>
                <LinkBtn variant="primary" href={registration} testId={current.dispatchCargoId != null ? "create-dispatch-record" : "create-request-record"}>
                  {t("wh.dispatch.create")}
                </LinkBtn>
              </ModalFooter>
            )}
            {canDecide && current.status === "pending" && (
              <ModalFooter>
                <Btn variant="danger" onClick={() => { setErr(null); setAsk({ req: current, decision: "cancelled" }); }} testId="button-request-cancel">{t("bot.req.cancel")}</Btn>
                <Btn variant="primary" onClick={() => { setErr(null); setAsk({ req: current, decision: "approved" }); }} testId="button-request-approve">{t("bot.req.approve")}</Btn>
              </ModalFooter>
            )}
          </div>
        )}
      </Modal>

      <Modal open={!!ask} onClose={() => setAsk(null)} title={ask ? t(ask.decision === "approved" ? "bot.req.approveTitle" : "bot.req.cancelTitle") : ""}>
        {ask && (
          <>
            <p className="text-[13px] leading-relaxed text-[#30465f]" data-testid="text-request-confirm">
              {t(ask.decision === "approved" ? "bot.req.approveText" : "bot.req.cancelText", { n: ask.req.number })}
            </p>
            <FormError message={err} />
            <ModalFooter>
              <Btn onClick={() => setAsk(null)}>{t("common.cancel")}</Btn>
              <Btn variant={ask.decision === "approved" ? "primary" : "danger"} disabled={decide.isPending} onClick={confirm} testId="button-request-confirm">
                {t(ask.decision === "approved" ? "bot.req.approve" : "bot.req.cancel")}
              </Btn>
            </ModalFooter>
          </>
        )}
      </Modal>
    </Page>
  );
}

function KindPill({ kind }: { kind: BotRequest["kind"] }) {
  return <Pill tone={kind === "entry" ? "onsite" : "pending_check"}>{tk("bot.req.kind", kind)}</Pill>;
}
/** Only the two document types get their own pill: an ordinary request is already named by its direction. */
export function TypePill({ type }: { type: BotRequest["requestType"] }) {
  return type === "regular" ? null : <span className="ml-1.5"><Pill tone="draft" testId={`pill-request-type-${type}`}>{tk("bot.req.type", type)}</Pill></span>;
}

/** A request sent from an Anbar müdiri number says so; an ordinary one needs no mark. */
function SourcePill({ source }: { source: BotRequest["sourceKind"] }) {
  return source === "warehouse" ? <span className="ml-1.5"><Pill tone="archive_import" testId="pill-request-warehouse">{t("bot.req.type.warehouse")}</Pill></span> : null;
}
