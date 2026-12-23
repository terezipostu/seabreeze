import { useViewState } from "@/lib/view-memory";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import {
  getGetDailyDigestQueryKey, getListHaulingMatchReviewsQueryKey, useDecideHaulingMatchReviews, useListHaulingMatchReviews,
  type HaulingMatchDecision, type HaulingMatchReview,
} from "@workspace/api-client-react";
import { Btn, EmptyState, ErrorState, FormError, Modal, ModalFooter, Page, Pager, SkeletonRows } from "@/components/sb/ui";
import { apiErrorMessage, fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { OperationDialog, SourceCard } from "../operations";
import { fmtD } from "../shared";

const PAGE_SIZE = 20;

/** A row that may repeat one of several operations: «same» has to say which one. */
const needsTarget = (r: HaulingMatchReview) => r.mode === "one_of" && r.candidates.length > 1;

/** The rows an answer is about, each with the comparison it was shown with. */
type Pending = { rows: { id: number; token: string }[]; decision: HaulingMatchDecision; targetOperationId?: number; sumOfAll: boolean };
const asRows = (list: HaulingMatchReview[]) => list.map((r) => ({ id: r.id, token: r.token }));

/**
 * «Yoxlama»: source rows that may show a haul already known from another
 * source. Until Admin decides, such a row is counted nowhere. Both sides are
 * shown as their sources wrote them; nothing is merged without a decision.
 */
export default function Reviews() {
  const qc = useQueryClient();
  const [page, setPage] = useViewState("page", 1);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [targets, setTargets] = useState<Record<number, number>>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const [opened, setOpened] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const params = { page, pageSize: PAGE_SIZE };
  const list = useListHaulingMatchReviews(params, { query: { queryKey: getListHaulingMatchReviewsQueryKey(params), placeholderData: (prev) => prev } });
  const decide = useDecideHaulingMatchReviews();
  const data = list.data;
  const items = data?.items ?? [];

  // A choice made for rows that are no longer on the screen is dropped.
  useEffect(() => {
    const shown = new Set(items.map((r) => r.id));
    setPicked((prev) => (([...prev].every((id) => shown.has(id))) ? prev : new Set([...prev].filter((id) => shown.has(id)))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  // The last page can empty out after a decision.
  useEffect(() => {
    if (data && data.items.length === 0 && data.total > 0 && page > 1) setPage(page - 1);
  }, [data, page]);

  const chosen = items.filter((r) => picked.has(r.id));
  const bulkSame = chosen.filter((r) => !needsTarget(r));
  const allPicked = items.length > 0 && chosen.length === items.length;
  const toggle = (id: number) => setPicked((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const confirm = () => {
    if (!pending) return;
    setErr(null);
    decide.mutate(
      { data: { rows: pending.rows, decision: pending.decision, targetOperationId: pending.targetOperationId } },
      {
        onSuccess: () => {
          setPending(null);
          setPicked(new Set());
          // A decision changes what the lists and the reports of the department count.
          void qc.invalidateQueries({ queryKey: getGetDailyDigestQueryKey({ scope: "hauling" }) });
          void qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === "string" && (q.queryKey[0].startsWith("/api/hauling/") || q.queryKey[0].startsWith("/api/import")) });
        },
        onError: (e) => {
          setErr(apiErrorMessage(e));
          setPending(null);
          void list.refetch();
        },
      },
    );
  };

  return (
    <Page title={t("hlv.title")} sub={t("hlv.sub")}>
      {list.isLoading ? (
        <SkeletonRows />
      ) : list.isError ? (
        <ErrorState onRetry={() => void list.refetch()} />
      ) : !data || data.total === 0 ? (
        <div className="sb-card"><EmptyState title={t("hlv.empty")} text={t("hlv.emptyText")} icon={<CheckCircle2 size={20} />} /></div>
      ) : (
        <>
          <div className="sb-card mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid="bar-review-bulk">
            <b className="text-[13.5px]" data-testid="text-review-total">{t("hlv.total", { n: fmtNum(data.total) })}</b>
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" className="accent-[#1e6fd9]" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(items.map((r) => r.id)))} data-testid="checkbox-review-all" />
              {t("hlv.selectPage")}
            </label>
            {chosen.length > 0 && <span className="text-[13px] text-[#5a6d83]" data-testid="text-review-selected">{t("hlv.selected", { n: chosen.length })}</span>}
            <span className="ml-auto flex flex-wrap gap-2">
              <Btn disabled={bulkSame.length === 0 || decide.isPending} onClick={() => setPending({ rows: asRows(bulkSame), decision: "same", sumOfAll: bulkSame.every((r) => r.mode === "all") })} testId="button-review-bulk-same">{t("hlv.bulkSame")}</Btn>
              <Btn disabled={chosen.length === 0 || decide.isPending} onClick={() => setPending({ rows: asRows(chosen), decision: "separate", sumOfAll: false })} testId="button-review-bulk-separate">{t("hlv.bulkSeparate")}</Btn>
            </span>
            {chosen.some(needsTarget) && <p className="basis-full text-[12px] text-[#8a5f12]">{t("hlv.bulkNote")}</p>}
          </div>
          <FormError message={err} />

          <div className="space-y-3">
            {items.map((r) => {
              const several = needsTarget(r);
              const target = targets[r.id];
              const targetValid = several && r.candidates.some((c) => c.operationId === target);
              return (
                <section key={r.id} className={cn("sb-card p-4", picked.has(r.id) && "ring-1 ring-[#1e6fd9]")} data-testid={`review-${r.id}`}>
                  <div className="mb-3 flex flex-wrap items-center gap-3">
                    <input type="checkbox" className="accent-[#1e6fd9]" checked={picked.has(r.id)} onChange={() => toggle(r.id)} aria-label={t("hlv.selectRow")} data-testid={`checkbox-review-${r.id}`} />
                    <b className="text-[13.5px]">{fmtD(r.day)}</b>
                    <span className="min-w-0 flex-1 text-[13px] text-[#8a5f12]" data-testid={`text-review-reason-${r.id}`}>{r.reason}</span>
                  </div>
                  <div className="grid gap-3 lg:grid-cols-2">
                    <div className="min-w-0">
                      <h3 className="mb-1.5 text-[12px] font-bold uppercase tracking-[.6px] text-[#7a8da4]">{t("hlv.source")}</h3>
                      <SourceCard row={r.source} testId={`review-source-${r.id}`} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="mb-1.5 text-[12px] font-bold uppercase tracking-[.6px] text-[#7a8da4]">{r.candidates.length > 1 ? t("hlv.candidates", { n: r.candidates.length }) : t("hlv.candidate")}</h3>
                      {r.mode === "all" && r.candidates.length > 1 && <p className="mb-1.5 text-[12px] text-[#5a6d83]">{t("hlv.modeAll")}</p>}
                      {several && <p className="mb-1.5 text-[12px] text-[#8a5f12]">{t("hlv.chooseHint")}</p>}
                      <div className="max-h-[420px] space-y-2 overflow-y-auto">
                        {r.candidates.map((c) => (
                          <SourceCard
                            key={`${c.kind}-${c.id}`}
                            row={c}
                            testId={`review-candidate-${r.id}-${c.kind}-${c.id}`}
                            action={
                              <span className="flex flex-wrap items-center gap-2">
                                {several && c.operationId !== null && (
                                  <label className="flex cursor-pointer items-center gap-1.5 text-[12px] font-semibold text-[#30465f]">
                                    <input type="radio" className="accent-[#1e6fd9]" name={`target-${r.id}`} checked={target === c.operationId} onChange={() => setTargets((prev) => ({ ...prev, [r.id]: c.operationId! }))} data-testid={`radio-review-target-${r.id}-${c.operationId}`} />
                                    {target === c.operationId ? t("hlv.chosen") : t("hlv.choose")}
                                  </label>
                                )}
                                {c.operationId !== null && <button type="button" className="text-[12px] font-semibold text-[#1e6fd9] hover:underline" onClick={() => setOpened(c.operationId)} data-testid={`button-review-open-${r.id}-${c.operationId}`}>{t("hlv.open")}</button>}
                              </span>
                            }
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap justify-end gap-2 border-t border-[#e7edf4] pt-3">
                    <Btn disabled={decide.isPending || (several && !targetValid)} onClick={() => setPending({ rows: asRows([r]), decision: "same", targetOperationId: several ? target : undefined, sumOfAll: r.mode === "all" && r.candidates.length > 1 })} testId={`button-review-same-${r.id}`}>{t("hlv.same")}</Btn>
                    <Btn disabled={decide.isPending} onClick={() => setPending({ rows: asRows([r]), decision: "separate", sumOfAll: false })} testId={`button-review-separate-${r.id}`}>{t("hlv.separate")}</Btn>
                  </div>
                </section>
              );
            })}
          </div>
          <div className="sb-card mt-3"><Pager page={data.page} pageSize={data.pageSize} total={data.total} shown={items.length} onPage={(p) => { setPicked(new Set()); setPage(p); }} /></div>
        </>
      )}

      <Modal
        open={!!pending}
        onClose={() => { if (!decide.isPending) setPending(null); }}
        title={pending?.decision === "same" ? t("hlv.same") : t("hlv.separate")}
        description={pending?.decision === "same" ? (pending.sumOfAll ? t("hlv.sameAllText") : t("hlv.sameText")) : t("hlv.separateText")}
      >
        {pending && <p className="text-[13.5px]" data-testid="text-review-confirm-rows">{t("hlv.rows", { n: pending.rows.length })}</p>}
        <ModalFooter>
          <Btn disabled={decide.isPending} onClick={() => setPending(null)}>{t("common.cancel")}</Btn>
          <Btn variant="primary" disabled={decide.isPending} onClick={confirm} testId="button-confirm-review-decision">{decide.isPending ? t("app.loading") : t("common.confirm")}</Btn>
        </ModalFooter>
      </Modal>
      <OperationDialog id={opened} onClose={() => setOpened(null)} />
    </Page>
  );
}
