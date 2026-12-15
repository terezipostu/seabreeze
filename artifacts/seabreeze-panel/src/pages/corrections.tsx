import { writing } from "@/components/sb/writing-assist";
import { refreshNavigation } from "@/lib/scale-navigation";
import { liveInterval } from "@/lib/live-updates";
import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ClipboardCheck, X } from "lucide-react";
import {
  getGetRecordQueryKey, getListCorrectionRequestsQueryKey, useApproveCorrectionRequest, useListCorrectionRequests, useRejectCorrectionRequest,
  type CorrectionRequest, type CorrectionStatus, type ListCorrectionRequestsParams,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { useLabels } from "@/lib/meta";
import { apiErrorMessage, fmtDT } from "@/lib/format";
import { t } from "@/i18n";
import { Btn, EmptyState, ErrorState, Field, FormError, Modal, ModalFooter, Page, Pager, Pill, SkeletonRows, Tabs } from "@/components/sb/ui";

export default function Corrections() {
  const { can } = useAuth();
  const L = useLabels();
  const [tab, setTab] = useState<CorrectionStatus>("pending");
  const [page, setPage] = useState(1);
  const [review, setReview] = useState<{ req: CorrectionRequest; mode: "approve" | "reject" } | null>(null);
  const params: ListCorrectionRequestsParams = { status: tab, page, pageSize: 30 };
  const q = useListCorrectionRequests(params, { query: { queryKey: getListCorrectionRequestsQueryKey(params), refetchInterval: liveInterval(30_000) } });
  const d = q.data;
  const reviewer = can("corrections.review");

  return (
    <Page title={t("corr.title")} sub={t("corr.sub")}>
      <Tabs
        value={tab}
        onChange={(v) => { setTab(v); setPage(1); }}
        items={[
          { key: "pending", label: <>{t("corr.pending")}{!!d?.pendingCount && <span className="rounded bg-[#fff0cf] px-1.5 text-[11.5px] text-[#9b6b14]">{d.pendingCount}</span>}</> },
          { key: "approved", label: t("corr.approved") },
          { key: "rejected", label: t("corr.rejected") },
        ]}
      />
      <section className="sb-card overflow-hidden">
        {q.isLoading ? <SkeletonRows /> : q.isError || !d ? <ErrorState onRetry={() => q.refetch()} /> : !d.items.length ? (
          <EmptyState title={t("corr.empty")} icon={<ClipboardCheck size={20} />} />
        ) : (
          <div className="divide-y divide-[#e7edf4]">
            {d.items.map((c) => (
              <div key={c.id} className="flex flex-col gap-3 px-4 py-3 md:flex-row md:items-center" data-testid={`row-correction-${c.id}`}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                    <Link href={`/records/${c.recordId}`} className="font-semibold text-[#1e6fd9]" data-testid={`link-correction-record-${c.id}`}>#{c.recordId} · {c.recordPlateNumber}</Link>
                    <span className="text-[11.5px] text-[#7a8da4]">{L.op(c.recordOperationType)}</span>
                    <Pill tone={c.status}>{t(`corr.${c.status}` as "corr.pending")}</Pill>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12.5px]">
                    <b>{c.fieldLabel}:</b>
                    <span className="rounded bg-[#fbeceb] px-1.5 py-0.5 text-[#9b4c46]">{c.beforeValue ?? "—"}</span>
                    <span className="text-[#8396ac]">→</span>
                    <span className="rounded bg-[#e5f4ee] px-1.5 py-0.5 text-[#26775e]">{c.afterValue ?? "—"}</span>
                  </div>
                  <p className="mt-1 text-[12px] text-[#5a6d83]">{t("common.reason")}: {c.reason}</p>
                  <p className="mt-0.5 text-[11.5px] text-[#8a9bb0]">
                    {t("corr.by", { who: c.requestedByName })} · {fmtDT(c.createdAt)}
                    {c.reviewedByName && <> · {t("corr.reviewed", { who: c.reviewedByName })} · {fmtDT(c.reviewedAt)}</>}
                  </p>
                  {c.reviewComment && <p className="mt-0.5 text-[11.5px] italic text-[#5a6d83]">{c.reviewComment}</p>}
                </div>
                {reviewer && c.status === "pending" && (
                  <div className="flex shrink-0 gap-2">
                    <Btn variant="danger" onClick={() => setReview({ req: c, mode: "reject" })} testId={`button-reject-${c.id}`}><X size={13} />{t("corr.reject")}</Btn>
                    <Btn variant="primary" onClick={() => setReview({ req: c, mode: "approve" })} testId={`button-approve-${c.id}`}><Check size={13} />{t("corr.approve")}</Btn>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {d && d.total > 0 && <Pager page={d.page} pageSize={d.pageSize} total={d.total} shown={d.items.length} onPage={setPage} />}
      </section>
      {review && <ReviewDialog req={review.req} mode={review.mode} onClose={() => setReview(null)} />}
    </Page>
  );
}

function ReviewDialog({ req, mode, onClose }: { req: CorrectionRequest; mode: "approve" | "reject"; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [comment, setComment] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const approve = useApproveCorrectionRequest();
  const reject = useRejectCorrectionRequest();
  const pending = approve.isPending || reject.isPending;
  const done = () => {
    refreshNavigation(qc);
    qc.invalidateQueries({ queryKey: [getListCorrectionRequestsQueryKey()[0]] });
    qc.invalidateQueries({ queryKey: getGetRecordQueryKey(req.recordId) });
    toast({ title: mode === "approve" ? t("corr.approveDone") : t("corr.rejectDone") });
    onClose();
  };
  const submit = () => {
    const data = { comment: comment.trim() || undefined };
    if (mode === "approve") approve.mutate({ id: req.id, data }, { onSuccess: done, onError: (e) => setErr(apiErrorMessage(e)) });
    else reject.mutate({ id: req.id, data }, { onSuccess: done, onError: (e) => setErr(apiErrorMessage(e)) });
  };
  return (
    <Modal open onClose={onClose} title={t("corr.reviewTitle")} description={`#${req.recordId} · ${req.fieldLabel}: ${req.beforeValue ?? "—"} → ${req.afterValue ?? "—"}`}>
      <Field label={t("common.comment")}>
        <textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} className="sb-input" {...writing("text")} data-testid="input-review-comment" autoFocus />
      </Field>
      <FormError message={err} />
      <ModalFooter>
        <Btn onClick={onClose}>{t("common.cancel")}</Btn>
        <Btn variant={mode === "approve" ? "primary" : "danger"} onClick={submit} disabled={pending} testId="button-confirm-review">
          {mode === "approve" ? t("corr.approve") : t("corr.reject")}
        </Btn>
      </ModalFooter>
    </Modal>
  );
}
