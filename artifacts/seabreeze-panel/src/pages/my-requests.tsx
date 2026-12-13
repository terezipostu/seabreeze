import { liveInterval } from "@/lib/live-updates";
import { useState } from "react";
import { ChevronRight, FileText } from "lucide-react";
import { getListMyRequestsQueryKey, useListMyRequests, type BotRequest } from "@workspace/api-client-react";
import { fmtDT, apiErrorMessage } from "@/lib/format";
import { t, tk } from "@/i18n";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, Field, Input, Modal, Page, Pager, Pill, SkeletonRows } from "@/components/sb/ui";
import { DocumentDetail } from "@/components/sb/bot-document";
import { isDocumentType } from "@/lib/bot-document";
import { Info, MediaTile, dash, requestStatusKey } from "@/components/sb/bot";

/**
 * «Mənim müraciətlərim» — the one screen of a Layihə Rəhbəri, Sahə Rəisi and Sahə Anbardarı. It lists ONLY the requests made from the
 * account's own bot number (the server decides that from the session, nothing here names a person), with the figures of the chosen period.
 */
type TypeKey = "all" | "entry" | "exit" | "declaration" | "release_act";
const TYPE_KEYS: TypeKey[] = ["all", "entry", "exit", "declaration", "release_act"];
const TYPE_LABEL = { all: "common.all", entry: "bot.req.kind.entry", exit: "bot.req.kind.exit", declaration: "bot.req.type.declaration", release_act: "bot.req.type.release_act" } as const;
type PeriodKey = "all" | "day" | "month" | "year" | "range";
const PERIOD_KEYS: PeriodKey[] = ["day", "month", "year", "range", "all"];
const LIVE_MS = liveInterval(10_000);

/** Today in Baku as YYYY-MM-DD (the server counts days in Baku time too). */
const bakuToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baku", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

function rangeOf(period: PeriodKey, from: string, to: string): { dateFrom?: string; dateTo?: string } {
  const today = bakuToday();
  if (period === "day") return { dateFrom: today, dateTo: today };
  if (period === "month") return { dateFrom: `${today.slice(0, 7)}-01`, dateTo: today };
  if (period === "year") return { dateFrom: `${today.slice(0, 4)}-01-01`, dateTo: today };
  if (period === "range") return { ...(from ? { dateFrom: from } : {}), ...(to ? { dateTo: to } : {}) };
  return {};
}
const typeName = (r: BotRequest) => (isDocumentType(r.requestType) ? t(r.requestType === "release_act" ? "bot.req.type.release_act" : r.requestType === "leadership_act" ? "bot.req.type.leadership_act" : "bot.req.type.declaration") : t(r.kind === "exit" ? "bot.req.kind.exit" : "bot.req.kind.entry"));
const stageKey = (r: BotRequest) => (r.status !== "pending" ? null : r.approvalStage === "preliminary" ? "my.stage.preliminary" as const : "my.stage.final" as const);

function Stat({ label, value, testId, tone }: { label: string; value: number; testId: string; tone?: string }) {
  return (
    <div className="sb-card px-3.5 py-3" data-testid={testId}>
      <div className="text-[11.5px] font-semibold uppercase tracking-wide text-[#687d97]">{label}</div>
      <div className={cn("mt-1 text-[24px] font-bold leading-none", tone)} data-testid={`${testId}-value`}>{value}</div>
    </div>
  );
}

export default function MyRequests() {
  const [type, setType] = useState<TypeKey>("all");
  const [period, setPeriod] = useState<PeriodKey>("month");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<number | null>(null);
  const params = { ...(type === "all" ? {} : { type }), ...rangeOf(period, from, to), page };
  const q = useListMyRequests(params, { query: { queryKey: getListMyRequestsQueryKey(params), refetchInterval: LIVE_MS, retry: false } });
  const items = q.data?.items ?? [];
  const current = items.find((r) => r.id === openId) ?? null;
  const s = q.data?.stats;
  const reset = (fn: () => void) => { fn(); setPage(1); setOpenId(null); };

  return (
    <Page title={t("my.title")} sub={t("my.sub")}>
      <div className="mb-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4" data-testid="my-stats">
        <Stat label={t("my.stat.total")} value={s?.total ?? 0} testId="stat-total" />
        <Stat label={t("my.stat.pending")} value={s?.pending ?? 0} testId="stat-pending" tone="text-[#9b6b14]" />
        <Stat label={t("my.stat.approved")} value={s?.approved ?? 0} testId="stat-approved" tone="text-[#26775e]" />
        <Stat label={t("my.stat.cancelled")} value={s?.cancelled ?? 0} testId="stat-cancelled" tone="text-[#b0463f]" />
      </div>
      <div className="mb-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4" data-testid="my-stats-types">
        <Stat label={t("bot.req.kind.entry")} value={s?.entry ?? 0} testId="stat-entry" />
        <Stat label={t("bot.req.kind.exit")} value={s?.exit ?? 0} testId="stat-exit" />
        <Stat label={t("bot.req.type.declaration")} value={s?.declaration ?? 0} testId="stat-declaration" />
        <Stat label={t("bot.req.type.release_act")} value={s?.releaseAct ?? 0} testId="stat-release-act" />
      </div>

      <div className="sb-card mb-3 space-y-3 p-3" data-testid="my-filters">
        <div className="flex flex-col gap-1.5">
          <span className="sb-label">{t("my.period")}</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("my.period")}>
            {PERIOD_KEYS.map((k) => (
              <button key={k} type="button" aria-pressed={period === k} data-testid={`filter-period-${k}`} onClick={() => reset(() => setPeriod(k))}
                className={cn("h-[33px] whitespace-nowrap rounded-md border px-3 text-[13px] font-semibold transition-colors", period === k ? "border-[#1e6fd9] bg-[#e9f1fc] text-[#1e6fd9]" : "border-[#d7e1ed] bg-[#fcfdff] text-[#30465f] hover:bg-[#eaf2fc]")}>
                {t(`my.period.${k}` as const)}
              </button>
            ))}
          </div>
        </div>
        {period === "range" && (
          <div className="grid grid-cols-2 gap-3 sm:max-w-[340px]">
            <Field label={t("bot.req.dateFrom")}><Input type="date" value={from} onChange={(e) => reset(() => setFrom(e.target.value))} data-testid="input-date-from" /></Field>
            <Field label={t("bot.req.dateTo")}><Input type="date" value={to} onChange={(e) => reset(() => setTo(e.target.value))} data-testid="input-date-to" /></Field>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <span className="sb-label">{t("bot.req.type")}</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("bot.req.type")}>
            {TYPE_KEYS.map((k) => (
              <button key={k} type="button" aria-pressed={type === k} data-testid={`filter-type-${k}`} onClick={() => reset(() => setType(k))}
                className={cn("h-[33px] whitespace-nowrap rounded-md border px-3 text-[13px] font-semibold transition-colors", type === k ? "border-[#1e6fd9] bg-[#e9f1fc] text-[#1e6fd9]" : "border-[#d7e1ed] bg-[#fcfdff] text-[#30465f] hover:bg-[#eaf2fc]")}>
                {t(TYPE_LABEL[k])}
              </button>
            ))}
          </div>
        </div>
      </div>

      <section className="sb-card overflow-hidden">
        {q.isLoading ? <SkeletonRows rows={5} /> : q.isError ? (
          <div data-testid="my-error"><ErrorState onRetry={() => q.refetch()} text={apiErrorMessage(q.error)} /></div>
        ) : !items.length ? (
          <EmptyState title={t("my.empty")} text={t("my.emptyText")} icon={<FileText size={20} />} />
        ) : (
          <>
            <div className="divide-y divide-[#e7edf4]">
              {items.map((r) => (
                <button key={r.id} type="button" onClick={() => setOpenId(r.id)} className="flex w-full items-center justify-between gap-3 p-3.5 text-left hover:bg-[#edf4fe]" data-testid={`row-my-request-${r.id}`}>
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <b className="text-[14.5px]">{t("bot.req.title", { n: r.number })}</b>
                      <span className="text-[13px] font-semibold text-[#30465f]" data-testid={`text-my-type-${r.id}`}>{typeName(r)}</span>
                      <Pill tone={r.status === "cancelled" ? "rejected" : r.status} testId={`pill-my-status-${r.id}`}>{tk("bot.req.status", requestStatusKey(r))}</Pill>
                    </span>
                    <span className="mt-1 block text-[12.5px] text-[#60758e]">
                      {fmtDT(r.createdAt)}
                      {stageKey(r) && <> · <span data-testid={`text-my-stage-${r.id}`}>{t(stageKey(r)!)}</span></>}
                    </span>
                  </span>
                  <ChevronRight size={15} className="shrink-0 text-[#8a99aa]" />
                </button>
              ))}
            </div>
            <Pager page={q.data!.page} pageSize={q.data!.pageSize} total={q.data!.total} shown={items.length} onPage={(p) => { setPage(p); setOpenId(null); }} />
          </>
        )}
      </section>

      <Modal open={!!current} onClose={() => setOpenId(null)} title={current ? t("bot.req.title", { n: current.number }) : ""} wide>
        {current && (
          <div className="max-h-[75dvh] overflow-y-auto pr-1" data-testid="my-request-detail">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <b className="text-[13.5px]" data-testid="text-my-detail-type">{typeName(current)}</b>
              <Pill tone={current.status === "cancelled" ? "rejected" : current.status} testId="pill-my-detail-status">{tk("bot.req.status", requestStatusKey(current))}</Pill>
              {stageKey(current) && <span className="text-[12.5px] text-[#60758e]" data-testid="text-my-detail-stage">{t(stageKey(current)!)}</span>}
            </div>
            {current.document ? <DocumentDetail request={current} /> : (
              <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
                <Info label={t("bot.req.plate")}><span className="font-mono">{dash(current.plate)}</span></Info>
                <Info label={t("bot.req.project")}>{dash(current.project)}</Info>
                <Info label={t("bot.req.material")}>{dash(current.material)}</Info>
                <Info label={t("bot.req.destination")}>{dash(current.destination)}</Info>
                <Info label={t("bot.req.purpose")} className="sm:col-span-2">{dash(current.purpose)}</Info>
              </div>
            )}
            <div className="mt-3 grid grid-cols-1 gap-x-5 gap-y-3 border-t border-[#e7edf4] pt-3 sm:grid-cols-2">
              <Info label={t("bot.req.createdAt")} testId="text-my-created">{fmtDT(current.createdAt)}</Info>
              <Info label={t("my.finalDecision")} testId="text-my-final">
                {current.status === "pending" ? t("my.noDecision") : `${tk("bot.req.status", current.status)} · ${fmtDT(current.decidedAt)}`}
              </Info>
            </div>
            <div className="mt-3 border-t border-[#e7edf4] pt-3">
              <div className="sb-label mb-2 text-[11.5px]">{t("bot.req.media")}</div>
              {current.media.length ? <div className="flex flex-wrap gap-2.5">{current.media.map((m) => <MediaTile key={m.id} media={m} />)}</div>
                : <div className="text-[12.5px] text-[#8a99aa]">{t("bot.req.noMedia")}</div>}
            </div>
          </div>
        )}
      </Modal>
    </Page>
  );
}
