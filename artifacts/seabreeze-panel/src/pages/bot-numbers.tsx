import { templateIndex } from "@/lib/registration-template-search";
import { writing } from "@/components/sb/writing-assist";
import { useBreakpoint } from "@/hooks/use-breakpoint";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleSlash, Pencil, Phone, Plus } from "lucide-react";
import {
  getGetBotStatusQueryKey,
  getListBotNumbersQueryKey,
  useCreateBotNumber,
  useGetBotStatus,
  useListBotNumbers,
  useUpdateBotNumber,
  type BotNumber,
  type BotNumberInput,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/format";
import { t, tk } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, Field, FormError, Input, Modal, ModalFooter, Page, Pill, SkeletonRows } from "@/components/sb/ui";

/** Standard requests grey, weighbridge receipts blue, the invoices of Mərkəzi Anbar green. */
const KIND_TONE: Record<BotNumberInput["kind"], string> = { request: "active", operator: "onsite", standard: "archive_import", receipt: "onsite", warehouse: "approved", tech_admin: "active", department_head: "approved", field_chief: "active", project_lead: "active", storekeeper: "active", material_coordinator: "approved", warehouse_inspector: "approved", work_executor: "approved", storekeeper_assistant: "approved", registration_operator: "onsite" };
/** Kinds with a supervisor: Sahə Rəisi / Anbardar → Layihə Rəhbəri (an Anbardar may also report to a Baş anbardar); the Mərkəzi anbar staff → Baş anbardar. */
const CENTRAL_KINDS = ["material_coordinator", "warehouse_inspector", "work_executor", "storekeeper_assistant"] as const;
const hasSupervisor = (k: BotNumberInput["kind"]) => k === "field_chief" || k === "storekeeper" || (CENTRAL_KINDS as readonly string[]).includes(k);
const EMPTY: BotNumberInput = { phone: "", firstName: "", lastName: "", position: "", company: "", kind: "request", isActive: true, supervisorId: null };

const toInput = (n: BotNumber): BotNumberInput => ({
  phone: n.phone, firstName: n.firstName, lastName: n.lastName, position: n.position, company: n.company, kind: n.kind, isActive: n.isActive, supervisorId: n.supervisorId ?? null, finalApproval: n.finalApproval ?? false, generalApproval: n.generalApproval ?? false, approvalInformation: n.approvalInformation ?? false,
});

export default function BotNumbers() {
  const wide = useBreakpoint("md");
  const qc = useQueryClient();
  const { toast } = useToast();
  const status = useGetBotStatus({ query: { queryKey: getGetBotStatusQueryKey(), refetchInterval: 30_000 } });
  const q = useListBotNumbers({ query: { queryKey: getListBotNumbersQueryKey(), refetchInterval: 30_000 } });
  const create = useCreateBotNumber();
  const update = useUpdateBotNumber();
  const [edit, setEdit] = useState<{ id: number | null; form: BotNumberInput } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const busy = create.isPending || update.isPending;

  const refresh = () => qc.invalidateQueries({ queryKey: getListBotNumbersQueryKey() });

  const save = () => {
    if (!edit || busy) return;
    const f = edit.form;
    const data: BotNumberInput = { ...f, phone: f.phone.trim() };
    if (![data.phone, data.firstName, data.lastName, data.position, data.company].every((v) => v.trim())) { setErr(t("bot.numbers.required")); return; }
    setErr(null);
    const opts = {
      onSuccess: () => { toast({ title: t("bot.numbers.saved") }); setEdit(null); refresh(); },
      onError: (e: unknown) => setErr(apiErrorMessage(e)),
    };
    if (edit.id === null) create.mutate({ data }, opts);
    else update.mutate({ id: edit.id, data }, opts);
  };

  const toggle = (n: BotNumber) => {
    update.mutate({ id: n.id, data: { ...toInput(n), isActive: !n.isActive } }, {
      onSuccess: () => { toast({ title: t(n.isActive ? "bot.numbers.paused" : "bot.numbers.resumed") }); refresh(); },
      onError: (e) => { toast({ title: apiErrorMessage(e), variant: "destructive" }); refresh(); },
    });
  };

  const set = (k: keyof BotNumberInput, v: string | boolean | null) => setEdit((e) => (e ? { ...e, form: { ...e.form, [k]: v } } : e));
  const items = q.data ?? [];
  const companies = useMemo(() => templateIndex((q.data ?? []).filter(n => n.isActive).map(n => n.company), [], "senders"), [q.data]);
  const bossKinds: string[] = edit?.form.kind === "field_chief" ? ["project_lead"] : edit?.form.kind === "storekeeper" ? ["warehouse"] : ["warehouse"];
  const leads = items.filter((n) => bossKinds.includes(n.kind) && n.isActive && n.id !== edit?.id);
  const names = useMemo(() => wide && q.data
    ? new Map(q.data.map(n => [n.id, [n.firstName, n.lastName].join(" ")]))
    : undefined, [q.data, wide]);
  const leadName = (id: number | null | undefined) => id == null ? undefined : names?.get(id);

  return (
    <Page
      title={t("nav.botNumbers")}
      sub={t("bot.numbers.sub")}
      actions={<Btn variant="primary" onClick={() => { setErr(null); setEdit({ id: null, form: EMPTY }); }} testId="button-add-number"><Plus size={13} />{t("bot.numbers.add")}</Btn>}
    >
      {status.data && (
        <div className="mb-3 flex flex-wrap gap-2" data-testid="bot-status">
          <StatusChip ok={status.data.connected} on={t("bot.status.connected")} off={t("bot.status.notConnected")} testId="status-bot-connected" />
          <StatusChip ok={status.data.storageReady} on={t("bot.status.storageReady")} off={t("bot.status.storageNotReady")} testId="status-bot-storage" />
        </div>
      )}
      <section className="sb-card overflow-hidden">
        {q.isLoading ? <SkeletonRows rows={5} /> : !q.data ? <ErrorState onRetry={() => q.refetch()} /> : !items.length ? (
          <EmptyState title={t("bot.numbers.empty")} text={t("bot.numbers.emptyText")} icon={<Phone size={20} />} />
        ) : (
          wide ? (
            <div className="overflow-x-auto">
              <table className="sb-table w-full">
                <thead><tr>
                  {(["bot.field.phone", "bot.field.firstName", "bot.field.position", "bot.field.company", "bot.field.kind", "bot.supervisor.col", "bot.field.status"] as const).map((k) => <th key={k} className="px-4 py-2">{t(k)}</th>)}
                  <th className="px-4 py-2" />
                </tr></thead>
                <tbody>
                  {items.map((n) => (
                    <tr key={n.id} data-testid={`row-number-${n.id}`} className={cn(!n.isActive && "text-[#7a8da4]")}>
                      <td className="px-4 py-2.5 font-mono font-semibold">{n.phone}</td>
                      <td className="px-4 py-2.5 font-semibold">{n.firstName} {n.lastName}</td>
                      <td className="px-4 py-2.5">{n.position}</td>
                      <td className="px-4 py-2.5">{n.company}</td>
                      <td className="px-4 py-2.5"><Pill tone={KIND_TONE[n.kind]}>{tk("bot.kind", n.kind)}</Pill></td>
                      <td className="px-4 py-2.5" data-testid={`text-supervisor-${n.id}`}>{leadName(n.supervisorId) ?? <span className="text-[#9aa9ba]">—</span>}</td>
                      <td className="px-4 py-2.5"><Pill tone={n.isActive ? "approved" : "rejected"}>{t(n.isActive ? "bot.numbers.active" : "bot.numbers.inactive")}</Pill></td>
                      <td className="px-4 py-2.5"><RowActions n={n} onEdit={() => { setErr(null); setEdit({ id: n.id, form: toInput(n) }); }} onToggle={() => toggle(n)} busy={busy} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="divide-y divide-[#e7edf4]">
              {items.map((n) => (
                <div key={n.id} className="space-y-2 p-3.5" data-testid={`card-number-${n.id}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-[14px] font-bold">{n.phone}</div>
                      <div className="text-[13px] font-semibold">{n.firstName} {n.lastName}</div>
                      <div className="text-[12px] text-[#60758e]">{n.position} · {n.company}</div>
                    </div>
                    <Pill tone={n.isActive ? "approved" : "rejected"}>{t(n.isActive ? "bot.numbers.active" : "bot.numbers.inactive")}</Pill>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <Pill tone={KIND_TONE[n.kind]}>{tk("bot.kind", n.kind)}</Pill>
                    <RowActions n={n} onEdit={() => { setErr(null); setEdit({ id: n.id, form: toInput(n) }); }} onToggle={() => toggle(n)} busy={busy} />
                  </div>
                </div>
              ))}
            </div>
          )
        )}
      </section>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id === null ? t("bot.numbers.add") : t("bot.numbers.edit")}>
        {edit && (
          <form onSubmit={(e) => { e.preventDefault(); save(); }}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("bot.field.phone")} required span="sm:col-span-2"><Input value={edit.form.phone} maxLength={40} inputMode="tel" onChange={(e) => set("phone", e.target.value)} data-testid="input-phone" /></Field>
              <Field label={t("bot.field.firstName")} required><Input value={edit.form.firstName} maxLength={120} onChange={(e) => set("firstName", e.target.value)} {...writing("person")} data-testid="input-first-name" /></Field>
              <Field label={t("bot.field.lastName")} required><Input value={edit.form.lastName} maxLength={120} onChange={(e) => set("lastName", e.target.value)} {...writing("person")} data-testid="input-last-name" /></Field>
              <Field label={t("bot.field.position")} required><Input value={edit.form.position} maxLength={200} onChange={(e) => set("position", e.target.value)} {...writing("text")} data-testid="input-position" /></Field>
              <Field label={t("bot.field.company")} required><Input value={edit.form.company} maxLength={300} onChange={(e) => set("company", e.target.value)} {...writing("company", companies)} data-testid="input-company" /></Field>
              <Field label={t("bot.field.kind")} required span="sm:col-span-2">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {(["operator", "request", "tech_admin", "department_head", "warehouse", "storekeeper", ...(["operator", "request", "tech_admin", "department_head", "warehouse", "storekeeper"].includes(edit.form.kind) ? [] : [edit.form.kind])] as BotNumberInput["kind"][]).map((k) => (
                    <button key={k} type="button" onClick={() => setEdit((e) => (e ? { ...e, form: { ...e.form, kind: k, supervisorId: hasSupervisor(k) ? e.form.supervisorId ?? null : null } } : e))} data-testid={`option-kind-${k}`}
                      className={cn("min-h-9 rounded-md border px-2 py-2 text-[13px] font-semibold transition-colors", edit.form.kind === k ? "border-[#1e6fd9] bg-[#e9f1fc] text-[#1e6fd9]" : "border-[#d7e1ed] bg-[#fcfdff] text-[#30465f] hover:bg-[#eaf2fc]")}>
                      {k === "warehouse" ? "Mərkəzi Anbar — Rəhbər" : k === "storekeeper" ? "Mərkəzi Anbar — Əməkdaş" : k === "request" ? "Digər — Əməkdaş" : k === "department_head" ? "Digər — Rəhbər" : tk("bot.kind", k)}
                    </button>
                  ))}
                </div>
              </Field>
              {hasSupervisor(edit.form.kind) && (
                <Field label={t(CENTRAL_KINDS.includes(edit.form.kind as never) ? "bot.field.supervisorCentral" : "bot.field.supervisor")} span="sm:col-span-2">
                  <select value={edit.form.supervisorId ?? ""} onChange={(e) => set("supervisorId", e.target.value ? Number(e.target.value) as never : null)} className="sb-input" data-testid="select-supervisor">
                    <option value="">{t("bot.supervisor.none")}</option>
                    {leads.map((l) => <option key={l.id} value={l.id}>{l.firstName} {l.lastName} · {l.position}</option>)}
                  </select>
                </Field>
              )}
              <Field label="Əlavə səlahiyyətlər" span="sm:col-span-2"><div className="space-y-2">{([["finalApproval","Rəhbərlik buraxılış aktı — yekun təsdiq"],["generalApproval","Digər müraciətlərin təsdiqi"],["approvalInformation","Yekun təsdiq barədə məlumatlandırma"]] as const).map(([key,label]) => <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={!!edit.form[key]} onChange={e=>set(key,e.target.checked)}/>{label}</label>)}</div></Field>
              <label className="flex items-center gap-2 text-[13px] font-semibold sm:col-span-2">
                <input type="checkbox" checked={edit.form.isActive} onChange={(e) => set("isActive", e.target.checked)} data-testid="checkbox-active" />
                {t("bot.numbers.active")}
              </label>
            </div>
            <FormError message={err} />
            <ModalFooter>
              <Btn onClick={() => setEdit(null)}>{t("common.cancel")}</Btn>
              <Btn type="submit" variant="primary" disabled={busy} testId="button-save-number">{t("common.save")}</Btn>
            </ModalFooter>
          </form>
        )}
      </Modal>
    </Page>
  );
}

function RowActions({ n, onEdit, onToggle, busy }: { n: BotNumber; onEdit: () => void; onToggle: () => void; busy: boolean }) {
  return (
    <div className="flex justify-end gap-1.5">
      <Btn className="h-7 px-2" onClick={onEdit} testId={`button-edit-number-${n.id}`}><Pencil size={12} /></Btn>
      <Btn className="h-7 px-2" variant={n.isActive ? "danger" : "default"} disabled={busy} onClick={onToggle} testId={`button-toggle-number-${n.id}`}>
        {t(n.isActive ? "bot.numbers.pause" : "bot.numbers.resume")}
      </Btn>
    </div>
  );
}

function StatusChip({ ok, on, off, testId }: { ok: boolean; on: string; off: string; testId: string }) {
  return (
    <span data-testid={testId} className={cn("inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12.5px] font-semibold", ok ? "border-[#cfe8dd] bg-[#eef8f3] text-[#26775e]" : "border-[#f0d6d3] bg-[#fdf3f2] text-[#b0463f]")}>
      {ok ? <CircleCheck size={13} /> : <CircleSlash size={13} />}
      {ok ? on : off}
    </span>
  );
}
