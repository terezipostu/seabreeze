import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Megaphone } from "lucide-react";
import {
  getGetCurrentNoticeQueryKey,
  getListNoticesQueryKey,
  useCancelNotice,
  useCreateNotice,
  useFinishNotice,
  useListNotices,
  type Notice,
  type NoticePhase,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { apiErrorField, apiErrorMessage, fmtDT } from "@/lib/format";
import { readNoticeForm, type NoticeForm, type NoticeFormField, type NoticeFormProblem, type NoticeTimes } from "@/lib/notice";
import { t, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, Field, FormError, Input, Modal, ModalFooter, Page, Pill, Section, SkeletonRows } from "@/components/sb/ui";

const PHASE_TONE: Record<NoticePhase, string> = {
  scheduled: "archive_import",
  announced: "onsite",
  active: "pending",
  finished: "approved",
  cancelled: "rejected",
};

const PROBLEM_TEXT: Record<NoticeFormProblem["reason"], TKey> = {
  required: "common.required",
  endBeforeStart: "ntc.err.endBeforeStart",
  endPast: "ntc.err.endPast",
  publishRequired: "ntc.err.publishRequired",
  publishAfterEnd: "ntc.err.publishAfterEnd",
};

const EMPTY_FORM: NoticeForm = { startsAt: "", endsAt: "", publishMode: "now", publishAt: "" };

const isOpen = (n: Notice) => n.phase === "scheduled" || n.phase === "announced" || n.phase === "active";

/**
 * «Bildirişlər»: Admin tells everybody beforehand when improvement works
 * begin, and while they are under way every screen carries the apology strip.
 * Sign-in and all screens stay open throughout. One notice is open at a time:
 * it is withdrawn before the works begin («Ləğv et») or the works are ended
 * earlier than planned («İşləri bitir»); the earlier notices stay listed.
 */
export default function Notices() {
  const qc = useQueryClient();
  const { toast } = useToast();
  // The stage of a notice is worked out by the server at each answer, so the list is asked again as time passes.
  const q = useListNotices({ query: { queryKey: getListNoticesQueryKey(), refetchInterval: 30_000 } });
  const create = useCreateNotice();
  const cancel = useCancelNotice();
  const finish = useFinishNotice();

  const [form, setForm] = useState<NoticeForm>(EMPTY_FORM);
  const [fieldErr, setFieldErr] = useState<{ field: NoticeFormField; message: string } | null>(null);
  /** The times the confirmation window asks about; set when the form passed its checks. */
  const [confirmFor, setConfirmFor] = useState<NoticeTimes | null>(null);
  const [closing, setClosing] = useState<{ kind: "cancel" | "finish"; notice: Notice } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: getListNoticesQueryKey() });
    // The strip of this very screen follows at once; everybody else's at their next look.
    qc.invalidateQueries({ queryKey: getGetCurrentNoticeQueryKey() });
  };

  const set = (patch: Partial<NoticeForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setFieldErr(null);
  };
  const errorOf = (field: NoticeFormField) => (fieldErr?.field === field ? fieldErr.message : undefined);

  const review = () => {
    const read = readNoticeForm(form, Date.now());
    if (!read.ok) return setFieldErr({ field: read.problem.field, message: t(PROBLEM_TEXT[read.problem.reason]) });
    setFieldErr(null);
    setErr(null);
    setConfirmFor(read.times);
  };

  const doCreate = () => {
    if (!confirmFor || create.isPending) return;
    setErr(null);
    create.mutate({ data: confirmFor }, {
      onSuccess: () => {
        toast({ title: t("ntc.created") });
        setConfirmFor(null);
        setForm(EMPTY_FORM);
        refresh();
      },
      onError: (e) => {
        const field = apiErrorField(e);
        if (field === "endsAt" || field === "publishAt") {
          // The server's clock decides; the form shows its answer at the field it is about.
          setFieldErr({ field, message: apiErrorMessage(e) });
          setConfirmFor(null);
        } else {
          setErr(apiErrorMessage(e));
          refresh();
        }
      },
    });
  };

  const shut = () => { setClosing(null); setErr(null); };
  const doClose = () => {
    if (!closing || cancel.isPending || finish.isPending) return;
    setErr(null);
    const { kind, notice } = closing;
    (kind === "cancel" ? cancel : finish).mutate({ id: notice.id }, {
      onSuccess: () => { toast({ title: t(kind === "cancel" ? "ntc.cancelled" : "ntc.finished") }); shut(); refresh(); },
      // The stage has changed meanwhile (the works began, or ended): the card shows it after the refresh.
      onError: (e) => { setErr(apiErrorMessage(e)); refresh(); },
    });
  };

  const notices = q.data ?? [];
  const open = notices.find(isOpen) ?? null;
  const history = notices.filter((n) => !isOpen(n));
  const publishesNow = !confirmFor?.publishAt || Date.parse(confirmFor.publishAt) <= Date.now();

  return (
    <Page title={t("nav.notices")} sub={t("ntc.sub")}>
      {q.isLoading ? <section className="sb-card"><SkeletonRows rows={5} /></section> : !q.data ? <section className="sb-card"><ErrorState onRetry={() => q.refetch()} /></section> : (
        <div className="space-y-3">
          {open ? (
            <section className="sb-card p-4" data-testid="card-notice-open" data-phase={open.phase}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-[14.5px] font-bold tracking-[-.2px]">{t("ntc.open")}</h2>
                  <div className="mt-1.5"><Pill tone={PHASE_TONE[open.phase]} testId="pill-notice-phase">{t(`ntc.phase.${open.phase}`)}</Pill></div>
                </div>
                {open.phase === "active"
                  ? <Btn variant="primary" onClick={() => { setErr(null); setClosing({ kind: "finish", notice: open }); }} testId="button-notice-finish">{t("ntc.finish")}</Btn>
                  : <Btn variant="danger" onClick={() => { setErr(null); setClosing({ kind: "cancel", notice: open }); }} testId="button-notice-cancel">{t("ntc.cancel")}</Btn>}
              </div>
              <p className="mt-3 rounded-md border border-[#d6e3f3] bg-[#f1f6fd] px-3 py-2 text-[12.5px] leading-[1.5] text-[#2c4a70]" data-testid="text-notice-phase">
                {open.phase === "scheduled" ? t("ntc.phaseText.scheduled") : open.phase === "announced" ? t("ntc.phaseText.announced") : t("ntc.phaseText.active")}
              </p>
              <div className="mt-3.5 grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                <Fact label={t("ntc.startsAt")} value={fmtDT(open.startsAt)} testId="text-notice-starts" />
                <Fact label={t("ntc.endsAt")} value={fmtDT(open.endsAt)} testId="text-notice-ends" />
                <Fact label={t("ntc.publishAt")} value={fmtDT(open.publishAt)} testId="text-notice-publish" />
                <Fact label={t("ntc.col.createdBy")} value={open.createdByName ?? t("common.dash")} />
              </div>
              <p className="mt-3.5 text-[12px] leading-[1.5] text-[#7a8da4]">{t("ntc.openHint")}</p>
            </section>
          ) : (
            <Section title={t("ntc.new")} testId="card-notice-new">
              <form onSubmit={(e) => { e.preventDefault(); review(); }} className="border-t border-[#e7edf4] px-4 py-4" noValidate>
                <div className="grid max-w-[620px] grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                  <Field label={t("ntc.startsAt")} required error={errorOf("startsAt")} hint={t("ntc.bakuTime")}>
                    <Input type="datetime-local" value={form.startsAt} onChange={(e) => set({ startsAt: e.target.value })} aria-invalid={!!errorOf("startsAt")} data-testid="input-notice-starts" />
                  </Field>
                  <Field label={t("ntc.endsAt")} required error={errorOf("endsAt")} hint={t("ntc.bakuTime")}>
                    <Input type="datetime-local" value={form.endsAt} onChange={(e) => set({ endsAt: e.target.value })} aria-invalid={!!errorOf("endsAt")} data-testid="input-notice-ends" />
                  </Field>
                </div>

                <div className="mt-4">
                  <span className="sb-label mb-1.5 block">{t("ntc.publish")}</span>
                  <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("ntc.publish")}>
                    {(["now", "later"] as const).map((mode) => (
                      <label
                        key={mode}
                        className={cn(
                          "flex h-[33px] cursor-pointer items-center rounded-md border px-3 text-[13px] font-semibold transition-colors focus-within:ring-2 focus-within:ring-[#b4d2fa]",
                          form.publishMode === mode ? "border-[#1e6fd9] bg-[#e9f1fc] text-[#1763c5]" : "border-[#cedae7] bg-[#fcfdff] text-[#30465f] hover:bg-[#eaf2fc]",
                        )}
                      >
                        <input type="radio" name="notice-publish" className="sr-only" checked={form.publishMode === mode} onChange={() => set({ publishMode: mode })} data-testid={`radio-notice-publish-${mode}`} />
                        {t(mode === "now" ? "ntc.publishNow" : "ntc.publishLater")}
                      </label>
                    ))}
                  </div>
                  {form.publishMode === "later" && (
                    <div className="mt-3 max-w-[302px]">
                      <Field label={t("ntc.publishAt")} required error={errorOf("publishAt")} hint={t("ntc.bakuTime")}>
                        <Input type="datetime-local" value={form.publishAt} onChange={(e) => set({ publishAt: e.target.value })} aria-invalid={!!errorOf("publishAt")} data-testid="input-notice-publish" />
                      </Field>
                    </div>
                  )}
                </div>

                <p className="mt-4 max-w-[620px] text-[12px] leading-[1.6] text-[#60758e]">{t("ntc.what")}</p>
                <div className="mt-4">
                  <Btn type="submit" variant="primary" testId="button-notice-create"><Megaphone size={13} />{t("ntc.create")}</Btn>
                </div>
              </form>
            </Section>
          )}

          <Section title={t("ntc.history")} testId="card-notice-history">
            {!history.length ? <div className="border-t border-[#e7edf4]"><EmptyState title={t("ntc.historyEmpty")} icon={<Megaphone size={20} />} /></div> : (
              <div className="overflow-x-auto border-t border-[#e7edf4]">
                <table className="sb-table w-full">
                  <thead>
                    <tr>{[t("ntc.col.period"), t("ntc.col.publish"), t("ntc.col.createdBy"), t("ntc.col.outcome")].map((h) => <th key={h} className="px-4 py-2.5">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {history.map((n) => (
                      <tr key={n.id} data-testid={`row-notice-${n.id}`} data-phase={n.phase}>
                        <td className="px-4 py-2.5 font-semibold">{fmtDT(n.startsAt)} – {fmtDT(n.endsAt)}</td>
                        <td className="px-4 text-[#657990]">{fmtDT(n.publishAt)}</td>
                        <td className="px-4">{n.createdByName ?? t("common.dash")}</td>
                        <td className="px-4">
                          <span className="inline-flex items-center gap-2">
                            <Pill tone={PHASE_TONE[n.phase]}>{t(`ntc.phase.${n.phase}`)}</Pill>
                            <span className="text-[#657990]" data-testid="text-notice-outcome">{outcome(n)}</span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </div>
      )}

      <Modal open={!!confirmFor} onClose={() => { setConfirmFor(null); setErr(null); }} title={t("ntc.confirmTitle")}>
        {confirmFor && (
          <>
            <div className="grid grid-cols-2 gap-x-5 gap-y-3 rounded-md border border-[#dce5ef] bg-[#f7f9fc] px-3 py-2.5">
              <Fact label={t("ntc.startsAt")} value={fmtDT(confirmFor.startsAt)} testId="text-confirm-starts" />
              <Fact label={t("ntc.endsAt")} value={fmtDT(confirmFor.endsAt)} testId="text-confirm-ends" />
            </div>
            <p className="mt-3 text-[13px] font-semibold leading-relaxed text-[#16365f]" data-testid="text-confirm-publish">
              {publishesNow ? t("ntc.confirmNow") : t("ntc.confirmLater", { at: fmtDT(confirmFor.publishAt) })}
            </p>
            <p className="mt-2 text-[12.5px] leading-relaxed text-[#4a607a]">{t("ntc.what")}</p>
            <FormError message={err} />
            <ModalFooter>
              <Btn onClick={() => { setConfirmFor(null); setErr(null); }}>{t("common.cancel")}</Btn>
              <Btn variant="primary" onClick={doCreate} disabled={create.isPending} testId="button-notice-create-confirm">{t("ntc.create")}</Btn>
            </ModalFooter>
          </>
        )}
      </Modal>

      <Modal
        open={!!closing}
        onClose={shut}
        title={closing?.kind === "finish" ? t("ntc.finishTitle") : t("ntc.cancelTitle")}
        description={closing ? `${fmtDT(closing.notice.startsAt)} – ${fmtDT(closing.notice.endsAt)}` : undefined}
      >
        {closing && (
          <>
            <p className="text-[13px] leading-relaxed text-[#30465f]">{t(closing.kind === "finish" ? "ntc.finishText" : "ntc.cancelText")}</p>
            <FormError message={err} />
            <ModalFooter>
              <Btn onClick={shut}>{t("common.cancel")}</Btn>
              <Btn variant={closing.kind === "finish" ? "primary" : "danger"} onClick={doClose} disabled={cancel.isPending || finish.isPending} testId="button-notice-close-confirm">
                {t(closing.kind === "finish" ? "ntc.finish" : "ntc.cancel")}
              </Btn>
            </ModalFooter>
          </>
        )}
      </Modal>
    </Page>
  );
}

/** How a notice ended: withdrawn, ended by hand, or its end time simply came. */
function outcome(n: Notice): string {
  if (n.phase === "cancelled") {
    const at = fmtDT(n.cancelledAt);
    // The mark next to it already says «Ləğv edilib»; without a name only the moment is left to tell.
    return n.cancelledByName ? t("ntc.out.cancelledName", { name: n.cancelledByName, at }) : at;
  }
  if (n.endedAt) {
    const at = fmtDT(n.endedAt);
    return n.endedByName ? t("ntc.out.byHandName", { name: n.endedByName, at }) : t("ntc.out.byHand", { at });
  }
  return t("ntc.out.byTime");
}

function Fact({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="min-w-0">
      <div className="sb-label text-[11.5px]">{label}</div>
      <div className="mt-0.5 text-[13.5px] font-semibold" data-testid={testId}>{value}</div>
    </div>
  );
}
