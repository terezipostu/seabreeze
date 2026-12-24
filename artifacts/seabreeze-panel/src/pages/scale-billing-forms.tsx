import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { customFetch } from "@workspace/api-client-react";
import { CatalogPicker, type Picked } from "@/components/sb/catalog-picker";
import { Btn, Field, FormError, Input, Modal, ModalFooter } from "@/components/sb/ui";
import { apiErrorMessage, fmtD } from "@/lib/format";
import { bakuYmd } from "@/lib/baku-time";
import {
  L, root, amountInput, picks, tariff, payer, type Rule, type RuleDialog, money, balanceTitle, entryTitle, parseAmount, matches, type Balance, type MovementDialog,
} from "./scale-billing-data";

type DialogActions = { close: () => void; saved: (message: string) => void };

function WriteDialog({
  title, description, action, dangerous, request, children, close, saved, notice,
}: DialogActions & {
  title: string;
  description: string;
  action: string;
  dangerous?: boolean;
  request: { path: string; body: object } | null;
  children: ReactNode;
  notice: string;
}) {
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || !request) return;
    locked.current = true;
    setPending(true);
    setError("");
    try {
      await customFetch(root + request.path, {
        method: "POST", headers: { "Content-Type": "application/json" }, responseType: "json",
        body: JSON.stringify(request.body), signal: AbortSignal.timeout(20_000),
      });
      saved(notice);
    } catch (e) {
      setError(apiErrorMessage(e));
      locked.current = false;
      setPending(false);
    }
  }
  return <Modal open title={title} description={description} onClose={() => { if (!locked.current) close(); }}>
    <form onSubmit={submit} data-writing-skip="true" autoComplete="off">
      <fieldset disabled={pending} className="min-w-0 space-y-3">
        {children}
      </fieldset>
      {error && <div role="alert"><FormError message={error} /></div>}
      <ModalFooter>
        <Btn onClick={close} disabled={pending}>{L("İmtina", "Отмена")}</Btn>
        <Btn type="submit" variant={dangerous ? "danger" : "primary"} disabled={pending || !request}
          testId="billing-confirm">{pending ? L("Saxlanılır…", "Сохранение…") : action}</Btn>
      </ModalFooter>
    </form>
  </Modal>;
}

function PairFields({ company, project, setCompany, setProject }: {
  company: Picked | null;
  project: Picked | null;
  setCompany: (v: Picked | null) => void;
  setProject: (v: Picked | null) => void;
}) {
  return <>
    <Field label={L("Şirkət", "Компания")} required>
      <CatalogPicker kind="company" value={company} onChange={setCompany} testId="billing-company"
        placeholder={L("Şirkəti axtarıb seçin", "Найдите и выберите компанию")} />
    </Field>
    <Field label={L("Layihə", "Проект")} required>
      <CatalogPicker kind="project" value={project} onChange={setProject} testId="billing-project"
        placeholder={L("Layihəni axtarıb seçin", "Найдите и выберите проект")} />
    </Field>
  </>;
}

function AmountField({ label, value, set }: {
  label: string; value: string; set: (v: string) => void;
}) {
  return <Field required label={label + " (AZN)"}
    error={value && parseAmount(value) === null ? L("0,01–9 999 999,99 AZN", "0,01–9 999 999,99 AZN") : undefined}>
    <Input value={value} required placeholder="0,00" maxLength={15} inputMode="decimal" autoComplete="off"
      data-testid="billing-amount" onChange={e => set(e.target.value)} />
  </Field>;
}

export function MovementForm({ edit, balances, ...actions }: DialogActions & {
  edit: MovementDialog; balances: Balance[];
}) {
  const [company, setCompany] = useState(edit.kind === "void" ? null : edit.company);
  const [project, setProject] = useState(edit.kind === "void" ? null : edit.project);
  const [input, setInput] = useState("");
  const [day, setDay] = useState(() => bakuYmd());
  const [note, setNote] = useState("");
  // A retry in the same dialog must not post a second payment on an uncertain network.
  const [requestId] = useState(() => crypto.randomUUID());
  if (edit.kind === "void") {
    const row = edit.entry;
    return <WriteDialog {...actions} title={L("Əməliyyatı ləğv et", "Отменить операцию")}
      action={L("Ləğvi təsdiqlə", "Подтвердить")} dangerous
      description={L("Qalıq yenidən hesablanacaq. Əməliyyat tarixçədə qalacaq.",
        "Баланс будет пересчитан. Операция останется в истории.")}
      request={note.trim().length < 3 ? null : {path: "/entries/" + row.id + "/void", body: {reason: note.trim()}}}
      notice={L("Əməliyyat ləğv edildi.", "Операция отменена.")}>
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm break-words">
        <b>{row.companyName}</b> · {row.projectName}
        <div className="mt-1">{fmtD(row.day)} · {entryTitle(row.kind)} · <b>{money(row.amount)}</b></div>
        {row.note && <p className="mt-1 text-xs text-slate-600">{row.note}</p>}
      </div>
      <Field required label={L("Ləğv səbəbi", "Причина отмены")}>
        <Input value={note} onChange={e => setNote(e.target.value)} minLength={3} maxLength={300}
          required data-testid="billing-reason" />
      </Field>
    </WriteDialog>;
  }
  const payment = edit.kind === "payment";
  const amount = parseAmount(input);
  const balance = company && project ? balances.find(r => matches(r,company.id,project.id))?.balance ?? 0 : null;
  const after = balance === null || !amount ? null : balance + (payment ? -amount : amount);
  const valid = amount && company && project && day && day <= bakuYmd();
  return <WriteDialog {...actions}
    title={payment ? L("Ödəniş qeyd et", "Внести платёж") : L("Əvvəlki borcu əlavə et", "Добавить прежний долг")}
    action={payment ? L("Ödənişi qeyd et", "Внести платёж") : L("Borcu əlavə et", "Добавить долг")}
    description={payment ? L("Şirkətdən alınmış məbləği seçilmiş layihə üzrə qeyd edin.",
      "Укажите сумму, полученную от компании по выбранному проекту.") :
      L("Yalnız sistemdə indiyə qədər nəzərə alınmamış borcu daxil edin.",
        "Укажите только долг, который ещё не учитывался в системе.")}
    request={valid ? { path: "/entries", body: { kind: edit.kind, companyId: company.id, projectId: project.id,
      amount, day, note: note.trim(), requestId } } : null}
    notice={payment ? L("Ödəniş qeydə alındı.", "Платёж внесён.") : L("Əvvəlki borc əlavə edildi.", "Прежний долг добавлен.")}>
    <PairFields {...{company,project,setCompany,setProject}} />
    <div className="grid grid-cols-2 gap-3">
      <AmountField label={L("Məbləğ", "Сумма")} value={input} set={setInput}/>
      <Field label={L("Tarix", "Дата")} required>
        <Input type="date" required max={bakuYmd()} value={day} onChange={e => setDay(e.target.value)}
          data-testid="billing-day" />
      </Field>
    </div>
    <Field label={L("Qeyd", "Примечание")}>
      <Input maxLength={300} value={note} onChange={e => setNote(e.target.value)}
        placeholder={L("Sənəd nömrəsi və ya izah", "Номер документа или пояснение")} data-testid="billing-note" />
    </Field>
    {balance !== null && <div className="rounded-lg bg-[#eff6ff] p-3 text-[13px]" aria-live="polite">
      <div className="flex justify-between gap-3 text-slate-600">
        <span>{balanceTitle(balance)}</span><b>{money(Math.abs(balance))}</b>
      </div>
      {after !== null && <div className="mt-1 flex justify-between gap-3 text-[#165cad]">
        <span>{L("Sonra", "После")} · {balanceTitle(after)}</span><b>{money(Math.abs(after))}</b>
      </div>}
    </div>}
  </WriteDialog>;
}

export function RuleForm({ edit, rules, ...actions }: DialogActions & {edit: RuleDialog; rules: Rule[]}) {
  const initial = edit.kind === "new" ? edit : picks(edit.rule);
  const [company, setCompany] = useState(initial.company);
  const [project, setProject] = useState(initial.project);
  const [side, setSide] = useState<Rule["side"]>(edit.kind === "new" ? edit.side ?? "sender" : edit.rule.side);
  const [input, setInput] = useState(edit.kind === "new" ? "" : amountInput(edit.rule.rate));
  const rate = parseAmount(input);
  const stop = edit.kind === "close";
  const duplicate = (edit.kind === "new" || edit.kind === "restart") && company && project &&
    rules.some(r => !r.endsAt && matches(r,company.id,project.id));
  const changed = edit.kind !== "edit" || rate !== edit.rule.rate;
  const request = edit.kind === "close" ? {path: "/rules/" + edit.rule.id + "/close", body: {}}
    : duplicate || !company || !project || !rate || !changed ? null
    : edit.kind === "edit" ? {path: "/rules/" + edit.rule.id, body: {rate}}
    : {path: "/rules", body: {companyId: company.id, projectId: project.id, side, rate}};
  const title = edit.kind === "new" ? L("Yeni tarif", "Новый тариф") :
    stop ? L("Tarifi dayandır", "Остановить тариф") :
    edit.kind === "edit" ? L("Tarifi dəyiş", "Изменить тариф") : L("Tarifi yenidən aktiv et", "Возобновить тариф");
  return <WriteDialog {...actions} title={title} action={stop ? L("Dayandır", "Остановить") : L("Yadda saxla", "Сохранить")}
    description={L("Dəyişiklik yalnız bundan sonra yaradılan qeydlərə aiddir. Haqq çıxış təsdiqlənəndə hesablanır.",
      "Изменения касаются только новых записей. Сумма начисляется при подтверждении выезда.")}
    request={request} dangerous={stop}
    notice={stop ? L("Tarif dayandırıldı.", "Тариф остановлен.") : L("Tarif saxlanıldı.", "Тариф сохранён.")}>
    {edit.kind === "new" ? <>
      <PairFields {...{company,project,setCompany,setProject}} />
      <Field label={L("Ödəyici şirkətin qeyddəki rolu", "Роль плательщика в записи")} required>
        <select className="sb-input" value={side} onChange={e => setSide(e.target.value as Rule["side"])}
          data-testid="billing-side">
          <option value="sender">{payer("sender")}</option>
          <option value="receiver">{payer("receiver")}</option>
        </select>
      </Field>
    </> : <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm break-words">
      <b>{edit.rule.companyName}</b> · {edit.rule.projectName}
      <div className="mt-1">{payer(side)} · {tariff(edit.rule)}</div>
    </div>}
    {duplicate && <FormError message={L(
      "Bu şirkət və layihə üçün aktiv tarif var. Məbləği dəyişmək üçün mövcud tarifi redaktə edin. Ödəyici tərəfi dəyişmək üçün həmin tarifi dayandırıb yenisini yaradın.",
      "Для этой компании и проекта уже есть тариф. Измените сумму или остановите старый тариф и создайте новый с другой ролью плательщика.")}/>}
    {!stop && <AmountField label={L("Bir qeyd üçün tarif", "За запись")} value={input} set={setInput}/>}
  </WriteDialog>;
}
