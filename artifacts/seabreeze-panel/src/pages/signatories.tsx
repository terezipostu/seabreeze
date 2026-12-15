import { templateIndex } from "@/lib/registration-template-search";
import { writing } from "@/components/sb/writing-assist";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PenLine, Pencil, Plus, Trash2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { apiBase } from "@/lib/format";
import { t, getLang } from "@/i18n";
import { Btn, EmptyState, ErrorState, Field, FormError, Input, Modal, ModalFooter, Page, Pill, SkeletonRows } from "@/components/sb/ui";

type Signatory = { id: number; name: string; organization: string; phone: string; hasSignature: boolean; updatedAt: string };
type Form = { name: string; organization: string; phone: string };
const EMPTY: Form = { name: "", organization: "", phone: "" };
const KEY = ["bot", "signatories"] as const;

async function request(url: string, init: RequestInit): Promise<Response> {
  const response = await fetch(`${apiBase}${url}`, { ...init, credentials: "include", headers: { "X-Language": getLang(), ...(init.headers ?? {}) } });
  if (!response.ok) {
    const json = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(json?.error ?? t("sig.failed"));
  }
  return response;
}

/** 26.11.2026: the people who sign the electronic acts, each with a signature picture. Their names are offered by the signature rows of the release act. */
export default function Signatories() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const file = useRef<HTMLInputElement>(null);
  const q = useQuery({ queryKey: KEY, queryFn: async () => (await request("/bot/signatories", {})).json() as Promise<Signatory[]> });
  const numbers = useQuery({queryKey:["bot","signatory-numbers"],queryFn:async()=> (await request("/bot/numbers",{})).json() as Promise<{id:number;firstName:string;lastName:string;company:string;phone:string;position:string}[]>});
  const [edit, setEdit] = useState<{ id: number | null; form: Form } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: async () => {
      const body = new FormData();
      body.append("name", edit!.form.name); body.append("organization", edit!.form.organization); body.append("phone", edit!.form.phone);
      const picture = file.current?.files?.[0];
      if (picture) body.append("file", picture);
      await request(edit!.id === null ? "/bot/signatories" : `/bot/signatories/${edit!.id}`, { method: edit!.id === null ? "POST" : "PUT", body });
    },
    onSuccess: () => { toast({ title: t("sig.saved") }); setEdit(null); qc.invalidateQueries({ queryKey: KEY }); },
    onError: (e: unknown) => setErr(e instanceof Error ? e.message : t("sig.failed")),
  });
  const remove = useMutation({
    mutationFn: async (id: number) => { await request(`/bot/signatories/${id}`, { method: "DELETE" }); },
    onSuccess: () => { toast({ title: t("sig.deleted") }); qc.invalidateQueries({ queryKey: KEY }); },
    onError: (e: unknown) => toast({ title: e instanceof Error ? e.message : t("sig.failed"), variant: "destructive" }),
  });

  const open = (s: Signatory | null) => { setErr(null); setEdit({ id: s?.id ?? null, form: s ? { name: s.name, organization: s.organization, phone: s.phone } : EMPTY }); };
  const set = (k: keyof Form, v: string) => setEdit((e) => (e ? { ...e, form: { ...e.form, [k]: v } } : e));
  const submit = () => {
    if (!edit || save.isPending) return;
    if (!edit.form.name.trim()) { setErr(t("sig.required")); return; }
    setErr(null); save.mutate();
  };
  const items = q.data ?? [];
  const companies = useMemo(() => templateIndex((q.data ?? []).map(s => s.organization),
    (numbers.data ?? []).map(n => n.company), "senders"), [q.data, numbers.data]);
  const current = edit?.id != null ? items.find((s) => s.id === edit.id) : undefined;

  return (
    <Page title={t("nav.signatories")} sub={t("sig.sub")} actions={<Btn variant="primary" onClick={() => open(null)} testId="button-add-signatory"><Plus size={13} />{t("sig.add")}</Btn>}>
      <section className="sb-card overflow-hidden">
        {q.isLoading ? <SkeletonRows rows={4} /> : !q.data ? <ErrorState onRetry={() => q.refetch()} /> : !items.length ? (
          <EmptyState title={t("sig.empty")} text={t("sig.emptyText")} icon={<PenLine size={20} />} />
        ) : (
          <div className="divide-y divide-[#e7edf4]">
            {items.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center gap-3 p-3.5" data-testid={`row-signatory-${s.id}`}>
                <div className="flex h-14 w-28 shrink-0 items-center justify-center rounded-md border border-[#dbe5f0] bg-white">
                  {s.hasSignature
                    ? <span className="text-xs">İmza saxlanılıb</span>
                    : <span className="text-[11px] text-[#9aa9ba]">—</span>}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-semibold">{s.name}</div>
                  <div className="text-[12px] text-[#60758e]">{[s.organization, s.phone].filter(Boolean).join(" · ") || "—"}</div>
                </div>
                <Pill tone={s.hasSignature ? "approved" : "rejected"}>{t(s.hasSignature ? "sig.has" : "sig.missing")}</Pill>
                <div className="flex gap-1.5">
                  <Btn className="h-7 px-2" onClick={() => open(s)} testId={`button-edit-signatory-${s.id}`}><Pencil size={12} /></Btn>
                  <Btn className="h-7 px-2" variant="danger" disabled={remove.isPending} testId={`button-delete-signatory-${s.id}`}
                    onClick={() => { if (window.confirm(t("sig.confirmDelete"))) remove.mutate(s.id); }}><Trash2 size={12} /></Btn>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id === null ? t("sig.add") : t("sig.edit")}>
        {edit && (
          <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Bot nömrələrindən əməkdaş seçin" span="sm:col-span-2"><select className="sb-input" value="" onChange={e=>{const n=numbers.data?.find(n=>n.id===Number(e.target.value));if(n) {const name=`${n.firstName} ${n.lastName}`;const old=items.find(s=>s.name.toLocaleLowerCase("az")===name.toLocaleLowerCase("az"));setEdit({id:old?.id??null,form:{name,organization:n.company,phone:n.phone}});}}}><option value="">Əməkdaş seçin</option>{numbers.data?.map(n=><option key={n.id} value={n.id}>{n.firstName} {n.lastName} — {n.position}</option>)}</select></Field>
              <Field label={t("sig.name")} required span="sm:col-span-2"><Input value={edit.form.name} maxLength={120} onChange={(e) => set("name", e.target.value)} {...writing("person")} data-testid="input-signatory-name" /></Field>
              <Field label={t("sig.organization")}><Input value={edit.form.organization} maxLength={200} onChange={(e) => set("organization", e.target.value)} {...writing("company", companies)} data-testid="input-signatory-organization" /></Field>
              <Field label={t("sig.phone")}><Input value={edit.form.phone} maxLength={30} inputMode="tel" onChange={(e) => set("phone", e.target.value)} data-testid="input-signatory-phone" /></Field>
              <Field label={t("sig.picture")} span="sm:col-span-2">
                <input ref={file} type="file" accept="image/png,image/jpeg" className="block w-full text-[13px]" data-testid="input-signatory-file" />
                <p className="mt-1 text-[12px] text-[#657990]">{t("sig.pictureHint")}{current?.hasSignature ? ` ${t("sig.pictureKeep")}` : ""}</p>
              </Field>
            </div>
            <FormError message={err} />
            <ModalFooter>
              <Btn onClick={() => setEdit(null)}>{t("common.cancel")}</Btn>
              <Btn type="submit" variant="primary" disabled={save.isPending} testId="button-save-signatory">{t("common.save")}</Btn>
            </ModalFooter>
          </form>
        )}
      </Modal>
    </Page>
  );
}
