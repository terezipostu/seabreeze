import { useViewState } from "@/lib/view-memory";
import { WindowedRows } from "@/components/sb/windowed-body";
import { DateTimeField } from "@/components/sb/date-time-field";
import { Fragment, useState } from "react";
import { SearchField } from "@/components/sb/search-field";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Eye, EyeOff, Lock, ScrollText, Trash2, X } from "lucide-react";
import {
  getGetMeQueryKey, getGetSettingsQueryKey, getListActivityQueryKey, getListUsersQueryKey, useGetSettings, useHideActivityEntry, useUnhideActivityEntry, useListActivity,
  useListUsers, usePurgeActivity, useUpdateSettings, type ListActivityParams,
} from "@workspace/api-client-react";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { apiErrorMessage, apiStatus, fmtDT } from "@/lib/format";
import { t } from "@/i18n";
import { Btn, EmptyState, ErrorState, Field, FormError, Input, Modal, ModalFooter, Page, Pager, SkeletonRows } from "@/components/sb/ui";

const ACTIONS = ["auth.login", "auth.logout", "record.create", "record.update", "record.exit", "record.weight_select", "record.print", "record.cancel", "record.restore", "correction.create", "correction.approve", "correction.reject", "catalog.", "vehicle.", "driver.", "user.", "import.", "export.records", "settings.update", "scale.connection.", "hauling.", "hauling.sync.degraded", "device.bind", "device.request", "device.approve", "device.reject", "device.unblock", "notice.create", "notice.cancel", "notice.finish", "cargo.", "export.cargo"];
const ENTITIES = ["record", "correction_request", "company", "project", "product", "vehicle", "driver", "user", "import", "export", "settings", "device", "notice", "cargo"];

/** Super Admin still sees a row hidden from Admin; the server marks it in `details.hidden`. */
const rowHidden = (a: { details: Record<string, unknown> }) => a.details["hidden"] === true;

export default function Journal() {
  const { can, session } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const manage = can("journal.manage");
  const [actor, setActor] = useViewState("actor", "");
  const [action, setAction] = useViewState("action", "");
  const [entity, setEntity] = useViewState("entity", "");
  const [record, setRecord] = useViewState("record", "");
  const [from, setFrom] = useViewState("from", "");
  const [to, setTo] = useViewState("to", "");
  const [page, setPage] = useViewState("page", 1);
  const [open, setOpen] = useState<number | null>(null);
  const [purge, setPurge] = useState(false);

  const params: ListActivityParams = { page, pageSize: 50 };
  if (actor) params.actorId = Number(actor);
  if (action) params.action = action;
  if (entity) params.entityType = entity;
  if (record && Number(record)) params.recordId = Number(record);
  if (from) params.dateFrom = from;
  if (to) params.dateTo = to;

  const hiddenForMe = !session.journalVisible && !manage;
  const q = useListActivity(params, { query: { enabled: !hiddenForMe, queryKey: getListActivityQueryKey(params), retry: false } });
  const users = useListUsers({ query: { enabled: can("users.manage"), queryKey: getListUsersQueryKey() } });
  const hide = useHideActivityEntry();
  const unhide = useUnhideActivityEntry();
  const canToggle = manage && can("settings.manage");
  const settings = useGetSettings({ query: { enabled: canToggle, queryKey: getGetSettingsQueryKey() } });
  const updateSettings = useUpdateSettings();
  const setJournalHidden = (v: boolean) =>
    updateSettings.mutate({ data: { journalHidden: v } }, {
      onSuccess: (s) => { qc.setQueryData(getGetSettingsQueryKey(), s); qc.invalidateQueries({ queryKey: getGetMeQueryKey() }); toast({ title: t("common.saved") }); },
      onError: (e) => toast({ title: apiErrorMessage(e), variant: "destructive" }),
    });

  const closed = hiddenForMe || apiStatus(q.error) === 403;
  if (closed) {
    return (
      <Page title={t("jr.title")}>
        <div className="sb-card flex flex-col items-center px-6 py-20 text-center" data-testid="state-journal-closed">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#d7e5f7] bg-[#eef4fd] text-[#5c7fae]"><Lock size={22} strokeWidth={1.6} /></div>
          <b className="text-[17px]">{t("jr.closedTitle")}</b>
          <p className="mt-2 max-w-[380px] text-[12.5px] text-[#788da7]">{t("jr.closedText")}</p>
        </div>
      </Page>
    );
  }

  const reset = () => { setActor(""); setAction(""); setEntity(""); setRecord(""); setFrom(""); setTo(""); setPage(1); };
  const d = q.data;

  return (
    <Page title={t("jr.title")} sub={t("jr.sub")} actions={manage && <Btn variant="danger" onClick={() => setPurge(true)} testId="button-purge"><Trash2 size={13} />{t("jr.purge")}</Btn>}>
      {canToggle && settings.data && (
        <div className="sb-card mb-3 flex items-start justify-between gap-4 px-4 py-3" data-testid="card-journal-mode">
          <div>
            <div className="text-[13.5px] font-semibold">{t("jr.hiddenToggle")}</div>
            <p className="mt-1 text-[12px] text-[#6f8298]">{t("jr.hiddenToggleHint")}</p>
          </div>
          <Switch checked={settings.data.journalHidden} onCheckedChange={setJournalHidden} disabled={updateSettings.isPending} data-testid="switch-journal-hidden" />
        </div>
      )}
      <section className="sb-card overflow-hidden">
        <div className="flex flex-wrap gap-2 border-b border-[#e1e9f3] p-3">
          {users.data ? (
            <select value={actor} onChange={(e) => { setActor(e.target.value); setPage(1); }} className="sb-input !h-8 !w-[180px]" data-testid="select-actor">
              <option value="">{t("jr.actor")}</option>
              {users.data.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
            </select>
          ) : null}
          <select value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} className="sb-input !h-8 !w-[170px]" data-testid="select-action">
            <option value="">{t("jr.action")}</option>
            {ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <select value={entity} onChange={(e) => { setEntity(e.target.value); setPage(1); }} className="sb-input !h-8 !w-[140px]" data-testid="select-entity">
            <option value="">{t("jr.entity")}</option>
            {ENTITIES.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <SearchField compact className="w-[122px]" value={record} inputMode="numeric" placeholder={t("jr.record")}
            onChange={text => { setRecord(text.replace(/\D/g, "")); setPage(1); }} testId="input-record-filter" />
          <DateTimeField type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className="sb-input !h-8 !w-[140px]" data-testid="input-jr-from" />
          <DateTimeField type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className="sb-input !h-8 !w-[140px]" data-testid="input-jr-to" />
          <Btn variant="ghost" onClick={reset} testId="button-jr-clear"><X size={13} />{t("common.clear")}</Btn>
        </div>
        {q.isLoading ? <SkeletonRows rows={10} /> : q.isError || !d ? <ErrorState onRetry={() => q.refetch()} /> : !d.items.length ? <EmptyState title={t("jr.empty")} icon={<ScrollText size={20} />} /> : (
          <div className="overflow-x-auto">
            <table className="sb-table w-full">
              <thead><tr><th className="w-6 px-3 py-2.5" /><th className="px-3">{t("jr.time")}</th><th className="px-3">{t("jr.actor")}</th><th className="px-3">{t("jr.action")}</th><th className="px-3">{t("jr.summary")}</th><th className="px-3">{t("jr.record")}</th>{manage && <th className="px-3" />}</tr></thead>
              <WindowedRows columns={6 + Number(manage)} items={d.items}>
                {(a) => (
                  <Fragment key={a.id}>
                    <tr className="sb-click" onClick={() => setOpen(open === a.id ? null : a.id)} data-testid={`row-activity-${a.id}`}>
                      <td className="px-3 py-2 text-[#8396ac]">{open === a.id ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</td>
                      <td className="px-3 text-[#657990]">{fmtDT(a.createdAt)}</td>
                      <td className="px-3 font-semibold">{a.actorName}</td>
                      <td className="px-3"><code className="rounded bg-[#eef3f9] px-1.5 py-0.5 text-[11.5px] text-[#30465f]">{a.action}</code></td>
                      <td className="max-w-[420px] truncate px-3 !whitespace-normal">
                        {a.summary}
                        {rowHidden(a) && <span className="ml-2 rounded bg-[#eef3f9] px-1.5 py-0.5 text-[11px] font-semibold text-[#60758e]" data-testid={`badge-hidden-${a.id}`}>{t("jr.hiddenRow")}</span>}
                      </td>
                      <td className="px-3" onClick={(e) => e.stopPropagation()}>{a.recordId ? <Link href={`/records/${a.recordId}`} className="text-[#1e6fd9]">#{a.recordId}</Link> : "—"}</td>
                      {manage && (
                        <td className="px-3 text-right" onClick={(e) => e.stopPropagation()}>
                          {rowHidden(a) ? (
                            <Btn variant="ghost" className="h-7 px-2" title={t("jr.show")} testId={`button-show-${a.id}`} disabled={unhide.isPending}
                              onClick={() => unhide.mutate({ id: a.id }, { onSuccess: () => { qc.invalidateQueries({ queryKey: [getListActivityQueryKey()[0]] }); toast({ title: t("jr.shown") }); }, onError: (e) => toast({ title: apiErrorMessage(e), variant: "destructive" }) })}>
                              <Eye size={12} />
                            </Btn>
                          ) : (
                            <Btn variant="ghost" className="h-7 px-2" title={t("jr.hide")} testId={`button-hide-${a.id}`} disabled={hide.isPending}
                              onClick={() => hide.mutate({ id: a.id }, { onSuccess: () => { qc.invalidateQueries({ queryKey: [getListActivityQueryKey()[0]] }); toast({ title: t("jr.hidden") }); }, onError: (e) => toast({ title: apiErrorMessage(e), variant: "destructive" }) })}>
                              <EyeOff size={12} />
                            </Btn>
                          )}
                        </td>
                      )}
                    </tr>
                    {open === a.id && (
                      <tr>
                        <td />
                        <td colSpan={manage ? 6 : 5} className="px-3 pb-3">
                          <div className="rounded-md bg-[#f4f7fb] p-3 text-[12px]">
                            <div className="mb-1 text-[#5a6d83]">{t("jr.entity")}: {a.entityType}{a.entityId ? ` #${a.entityId}` : ""}{a.actorRole ? ` · ${a.actorRole}` : ""}</div>
                            <pre className="max-h-[220px] overflow-auto whitespace-pre-wrap font-mono text-[11.5px] text-[#30465f]">{JSON.stringify(a.details, null, 2)}</pre>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )}
              </WindowedRows>
            </table>
          </div>
        )}
        {d && d.total > 0 && <Pager page={d.page} pageSize={d.pageSize} total={d.total} shown={d.items.length} onPage={setPage} />}
      </section>
      {purge && <PurgeDialog onClose={() => setPurge(false)} />}
    </Page>
  );
}

function PurgeDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const m = usePurgeActivity();
  return (
    <Modal open onClose={onClose} title={t("jr.purgeTitle")} description={t("jr.purgeText")}>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("common.dateFrom")}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="input-purge-from" /></Field>
        <Field label={t("common.dateTo")}><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} data-testid="input-purge-to" /></Field>
      </div>
      <FormError message={err} />
      <ModalFooter>
        <Btn onClick={onClose}>{t("common.cancel")}</Btn>
        <Btn variant="danger" disabled={m.isPending} testId="button-confirm-purge"
          onClick={() => m.mutate({ data: { ...(from ? { dateFrom: from } : {}), ...(to ? { dateTo: to } : {}) } }, {
            onSuccess: (r) => { qc.invalidateQueries({ queryKey: [getListActivityQueryKey()[0]] }); toast({ title: t("jr.purgeDone", { n: r.deleted }) }); onClose(); },
            onError: (e) => setErr(apiErrorMessage(e)),
          })}>
          <Trash2 size={13} />{t("jr.purge")}
        </Btn>
      </ModalFooter>
    </Modal>
  );
}
