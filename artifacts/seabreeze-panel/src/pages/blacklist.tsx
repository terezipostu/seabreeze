import { useViewState } from "@/lib/view-memory";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, CarFront, Plus, RotateCcw, ShieldBan, UserRound } from "lucide-react";
import { customFetch } from "@workspace/api-client-react";
import { getLang, t } from "@/i18n";
import { apiErrorMessage, fmtDT } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import {
  Btn, EmptyState, ErrorState, Field, FormError, Input, Modal, ModalFooter, Page, Pager, Section, SkeletonRows,
} from "@/components/sb/ui";

type Kind = "plate" | "driver" | "company";
type Restriction = { id:number; kind:Kind; label:string; reason:string; addedAt:string };
const icons = { plate:CarFront, driver:UserRound, company:Building2 };
const endpoint = "/api/checks/blacklist";
const pageSize = 25;
const lookup = (s: string) => s.toLocaleLowerCase("az").replace(/ı/g, "i").replace(/[\s_.-]+/gu, "");

export default function Blacklist() {
  const ru = getLang() === "ru";
  const { session } = useAuth();
  const allowed = session.user.role === "admin" || session.user.role === "super_admin";
  const [kind, setKind] = useState<Kind>("plate");
  const [label, setLabel] = useState("");
  const [reason, setReason] = useState("");
  const [search, setSearch] = useViewState("search", "");
  const [page, setPage] = useViewState("page", 1);
  const [release, setRelease] = useState<Restriction | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const list = useQuery({
    queryKey:[endpoint, session.user.id], enabled:allowed, staleTime:0, gcTime:0, retry:false,
    queryFn: ({signal}) => customFetch<Restriction[]>(endpoint, { signal, cache:"no-store", responseType:"json" }),
  });
  if (!allowed) return <EmptyState title={ru ? "Нет доступа" : "İcazə yoxdur"} />;
  const labels = ru ? {plate:"Номер автомобиля", driver:"Водитель", company:"Компания"} :
    {plate:"Maşın nömrəsi", driver:"Sürücü", company:"Şirkət"};
  const addTitle = ru ? "Добавить в список" : "Siyahıya əlavə et";
  const removeTitle = ru ? "Снять ограничение" : "Siyahıdan çıxar";
  const searchKey = lookup(search);
  const filtered = (list.data ?? []).filter(item => lookup(item.label).includes(searchKey));
  const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const rows = filtered.slice((current - 1) * pageSize, current * pageSize);

  async function change(row?: Restriction) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setProblem("");
    try {
      await customFetch(endpoint + (row ? "/" + row.id + "/release" : ""), {
        method:"POST", responseType:"json", headers:{ "Content-Type":"application/json" },
        body: JSON.stringify(row ? {} : { kind, label:label.trim(), reason:reason.trim() }),
      });
      setNotice(row ? (ru ? "Ограничение снято." : "Məhdudiyyət götürüldü.") :
        (ru ? "Регистрация заблокирована." : "Qeydiyyat məhdudiyyəti tətbiq edildi."));
      if (!row) {
        setLabel(""); setReason(""); setPage(1); setSearch("");
      }
      setRelease(null);
      await list.refetch();
    } catch (e) { setProblem(apiErrorMessage(e)); }
    finally { setBusy(false); }
  }

  return <Page title={ru ? "Чёрный список" : "Qara siyahı"}
    sub={ru ? "По решению руководства. Ограничения действуют для новых записей и изменений." :
      "Rəhbərliyin qərarı ilə tətbiq edilir. Məhdudiyyət yeni qeydlərə və dəyişikliklərə aiddir."}>
    <div className="space-y-4" data-writing-skip="true">
      <Section title={<span className="flex items-center gap-2"><ShieldBan size={16} />{addTitle}</span>}>
        <form className="grid items-end gap-3 p-4 md:grid-cols-2 xl:grid-cols-[180px_1fr_1.5fr_auto]"
          onSubmit={e => { e.preventDefault(); void change(); }}>
          <Field label={ru ? "Категория" : "Kateqoriya"}>
            <select className="sb-input" value={kind} disabled={busy} data-testid="restriction-kind"
              onChange={e => { setKind(e.target.value as Kind); setLabel(""); setProblem(""); setNotice(""); }}>
              {(Object.keys(labels) as Kind[]).map(k => <option key={k} value={k}>{labels[k]}</option>)}
            </select>
          </Field>
          <Field label={labels[kind]} required>
            <Input value={label} onChange={e => setLabel(e.target.value)} required minLength={2} maxLength={200}
              data-testid="restriction-label" autoComplete="off" disabled={busy}
              placeholder={kind === "plate" ? "10-AB-123" : ru ? "Полное название или имя" : "Tam adı yazın"} />
          </Field>
          <Field label={ru ? "Основание" : "Səbəb"} required>
            <Input value={reason} onChange={e => setReason(e.target.value)} required minLength={3} maxLength={500}
              data-testid="restriction-reason" autoComplete="off" disabled={busy}
              placeholder={ru ? "Решение руководства" : "Rəhbərliyin qərarını qeyd edin"} />
          </Field>
          <Btn type="submit" variant="primary" disabled={busy || label.trim().length < 2 || reason.trim().length < 3}
            testId="restriction-add"><Plus size={15}/>{addTitle}</Btn>
        </form>
        <p className="px-4 pb-3 text-xs text-slate-600">
          {ru ? "Регистр, пробелы и пунктуация не учитываются. Совпадение полного имени затрагивает всех тёзок." :
            "Böyük-kiçik hərf, boşluq və durğu işarələri nəzərə alınmır. Tam adı eyni olan bütün sürücülərə şamil edilir."}
        </p>
        {!release && problem && <FormError message={problem} />}
        {notice && <p role="status" className="px-4 pb-3 text-sm font-medium text-emerald-800">{notice}</p>}
      </Section>
      <Section title={(ru ? "Активные ограничения" : "Aktiv məhdudiyyətlər") + " · " + filtered.length}
        extra={<Input type="search" value={search} className="w-44 sm:w-60" aria-label={ru ? "Поиск" : "Axtarış"}
          placeholder={ru ? "Имя или номер" : "Ad və ya nömrə"} onChange={e => { setSearch(e.target.value); setPage(1); }} />}>
        {list.isPending ? <SkeletonRows /> : list.isError ? <ErrorState onRetry={() => void list.refetch()} /> :
          !rows.length ? <EmptyState title={ru ? "Ограничений не найдено" : "Məhdudiyyət tapılmadı"} /> :
          <><div className="overflow-x-auto">
            <table className="w-full min-w-[670px] text-left text-[12.5px] text-slate-700">
              <thead className="bg-slate-50 text-slate-600"><tr>
                {(ru ? ["Категория","Имя / номер","Основание","Добавлено","Действие"] :
                  ["Kateqoriya","Ad / nömrə","Səbəb","Əlavə edilib","Əməliyyat"]).map(h =>
                    <th key={h} className="px-4 py-2 font-medium">{h}</th>)}
              </tr></thead>
              <tbody>{rows.map(row => {
                const Icon = icons[row.kind];
                return <tr key={row.id} className="border-t border-slate-100">
                  <td className="whitespace-nowrap px-4 py-3"><Icon className="mr-2 inline" size={15}/>{labels[row.kind]}</td>
                  <td className="max-w-64 break-words px-4 py-3 font-semibold">{row.label}</td>
                  <td className="max-w-80 break-words px-4 py-3">{row.reason}</td>
                  <td className="whitespace-nowrap px-4 py-3">{fmtDT(row.addedAt)}</td>
                  <td className="w-px px-4 py-3"><Btn disabled={busy}
                    onClick={() => { setRelease(row); setProblem(""); setNotice(""); }}>
                    <RotateCcw size={13} />{removeTitle}</Btn></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          <Pager page={current} pageSize={pageSize} total={filtered.length} shown={rows.length} onPage={setPage} /></>}
      </Section>
    </div>
    {release && <Modal open onClose={() => { if (!busy) { setRelease(null); setProblem(""); } }}
      title={removeTitle} description={ru ? "Регистрация снова будет разрешена по этому значению." :
        "Bu məlumat üzrə qeydiyyata yenidən icazə veriləcək."}>
      <p className="break-words text-sm font-semibold">{labels[release.kind]} · {release.label}</p>
      {problem && <FormError message={problem} />}
      <ModalFooter>
        <Btn onClick={() => { setRelease(null); setProblem(""); }} disabled={busy}>{t("common.cancel")}</Btn>
        <Btn onClick={() => void change(release)} disabled={busy} variant="primary">{removeTitle}</Btn>
      </ModalFooter>
    </Modal>}
  </Page>;
}
