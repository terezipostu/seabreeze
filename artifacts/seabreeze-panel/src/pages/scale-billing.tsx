import { useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, BookOpen, Check, ChevronRight, ClipboardCheck, Clock3, Plus, RefreshCw, Wallet, X } from "lucide-react";
import { Link } from "wouter";
import { customFetch } from "@workspace/api-client-react";
import { Btn, EmptyState, ErrorState, Page, Pager, Pill, SkeletonRows, Tabs } from "@/components/sb/ui";
import { useAuth } from "@/lib/auth";
import { useViewState } from "@/lib/view-memory";
import { fmtD, fmtDT, fmtNum } from "@/lib/format";
import { MovementForm, RuleForm } from "./scale-billing-forms";
import {
  L, root, matches, money, picks, payer, tariff, entryTitle, aggregate,
  type Balance, type BillingDialog, type Entry, type Ledger, type Pair, type Rule, type Snapshot,
} from "./scale-billing-data";
import "./scale-billing.css";

type Tab = "accounts" | "rules" | "entries";
type Show = (dialog: BillingDialog) => void;
const pageSize = 20;
const readPolicy = {
  staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: true,
  refetchInterval: 30_000, refetchIntervalInBackground: false,
};

function Summary({ balances }: { balances: Balance[] }) {
  const total = aggregate(balances);
  const cards = [
    { key: "due", label: L("Qalıq borc", "Остаток долга"), value: total.due, icon: Wallet,
      info: total.credit > 0 ? L("Avans", "Аванс") + " · " + money(total.credit) : "" },
    { key: "opening", label: L("Əvvəlki borc", "Прежний долг"), value: total.opening, icon: Clock3 },
    { key: "charged", label: L("Xidmət haqqı", "Начислено"), value: total.charged, icon: ClipboardCheck,
      info: fmtNum(total.count) + L(" xidmət", " начисл.") },
    { key: "paid", label: L("Ödənişlər", "Получено"), value: total.paid, icon: Banknote },
  ];
  return <div className="sb-billing-overview">
    {cards.map(c => <div key={c.key} className="sb-card sb-billing-stat">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]">
        <c.icon size={15} aria-hidden="true"/>{c.label}
        {c.info && <span className="ml-auto text-xs">{c.info}</span>}
      </div>
      <strong data-testid={"billing-total-" + c.key}>{money(c.value)}</strong>
    </div>)}
  </div>;
}

function Table({ heading, columns, children }: { heading: string; columns: string[]; children: ReactNode }) {
  return <div className="overflow-x-auto">
    <table className="sb-billing-table" aria-label={heading}>
      <thead><tr>{columns.map(c =>
        <th key={c} className={c.startsWith("$") ? "money" : ""} scope="col">{c.replace(/^\$/, "")}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}
const pairKey = (p: Pair) => p.companyId + "-" + p.projectId;

function AccountTable({ rows, show, view }: { rows: Balance[]; show: Show; view: (row: Pair) => void }) {
  return <Table heading={L("Hesablar", "Счета")} columns={[
    L("Şirkət", "Компания"), L("Layihə", "Проект"), L("$Əvvəlki borc", "$Прежний долг"),
    L("$Xidmət haqqı", "$Начислено"), L("$Ödəniş", "$Получено"), L("$Qalıq", "$Остаток"), L("Əməliyyat", "Действие"),
  ]}>
    {rows.map(row => <tr key={pairKey(row)}>
      <td className="name">
        <button type="button" onClick={() => view(row)} className="text-left font-semibold text-[#175eaf] hover:underline"
          title={L("Əməliyyatlara bax", "История операций")} data-testid={"billing-history-" + pairKey(row)}>
          {row.companyName} <ChevronRight size={13} className="inline" aria-hidden="true"/>
        </button>
      </td>
      <td className="name">{row.projectName}</td>
      <td className="money">{money(row.opening)}</td>
      <td className="money">{money(row.charged)}
        <div className="secondary">{fmtNum(row.count)}{L(" xidmət", " начисл.")}</div></td>
      <td className="money">{money(row.paid)}</td>
      <td className="money">
        <b className={row.balance > 0 ? "text-amber-800" : "text-emerald-700"}>{money(Math.abs(row.balance))}</b>
        <div className="secondary">{row.balance > 0 ? L("Borc", "Долг") : row.balance < 0 ? L("Avans", "Аванс") : L("Bağlanıb", "Закрыт")}</div>
      </td>
      <td className="actions">
        <Btn onClick={() => show({kind:"payment",...picks(row)})} testId={"billing-pay-" + pairKey(row)}>
          <Plus size={14}/>{L("Ödəniş", "Платёж")}
        </Btn>
      </td>
    </tr>)}
  </Table>;
}

function RuleTable({ rows, show, active }: { rows: Rule[]; show: Show; active: Set<string> }) {
  return <Table heading={L("Tariflər", "Тарифы")} columns={[
    L("Şirkət", "Компания"), L("Layihə", "Проект"), L("Ödəyici", "Плательщик"), L("$Tarif", "$Тариф"),
    L("Qüvvədə olduğu müddət", "Срок действия"), L("Vəziyyət", "Статус"), L("Əməliyyat", "Действие"),
  ]}>
    {rows.map(rule => <tr key={rule.id}>
      <td className="name font-semibold">{rule.companyName}</td>
      <td className="name">{rule.projectName}</td>
      <td>{payer(rule.side)}</td>
      <td className="money font-semibold">{tariff(rule)}</td>
      <td className="whitespace-nowrap">{fmtDT(rule.startsAt)}
        {rule.endsAt && <div className="secondary">– {fmtDT(rule.endsAt)}</div>}</td>
      <td>{rule.endsAt ? <Pill tone="archive_import">{L("Dayandırılıb", "Закрыт")}</Pill>
        : <Pill tone="active">{L("Aktiv", "Активен")}</Pill>}</td>
      <td className="actions">{rule.endsAt ?
        !active.has(pairKey(rule)) &&
          <Btn onClick={() => show({kind:"restart",rule})} testId={"billing-restart-" + rule.id}>{L("Aktiv et", "Включить")}</Btn> :
        <div className="flex gap-1.5">
          <Btn onClick={() => show({kind:"new",company:picks(rule).company,project:null,side:rule.side})}
            testId={"billing-add-project-" + rule.id} title={L("Bu şirkət üçün başqa layihəyə tarif əlavə et", "Задать тариф для другого проекта этой компании")}>
            <Plus size={13}/>{L("Layihə","Проект")}
          </Btn>
          <Btn onClick={() => show({kind:"edit",rule})} testId={"billing-edit-" + rule.id}>{L("Dəyiş", "Изменить")}</Btn>
          <Btn onClick={() => show({kind:"close",rule})} testId={"billing-close-" + rule.id}>{L("Dayandır", "Остановить")}</Btn>
        </div>}</td>
    </tr>)}
  </Table>;
}

function EntryTable({ rows, show }: { rows: Entry[]; show: Show }) {
  return <Table heading={L("Əməliyyatlar", "Операции")} columns={[
    L("Tarix", "Дата"), L("Şirkət / Layihə", "Компания / Проект"), L("Əməliyyat", "Операция"),
    L("$Məbləğ", "$Сумма"), L("Əsas", "Основание"), L("İstifadəçi", "Пользователь"), L("Vəziyyət", "Статус"),
  ]}>
    {rows.map(row => <tr key={row.id}>
      <td>{fmtD(row.day)}<div className="secondary">#{row.id}</div></td>
      <td className="name"><b>{row.companyName}</b><div className="secondary">{row.projectName}</div></td>
      <td>{entryTitle(row.kind)}</td>
      <td className={"money font-semibold " + (row.voided ? "line-through text-slate-500" :
        row.kind === "payment" ? "text-emerald-700" : "")}>{row.kind === "payment" ? "−" : "+"}{money(row.amount)}</td>
      <td className="name">
        {row.recordId && <Link className="font-semibold text-[#175eaf] hover:underline" href={"/records/" + row.recordId}>
          #{row.recordId} · {row.plateNumber}
        </Link>}
        {row.receiptNo && <div className="secondary">{L("Qəbz", "Квитанция")} № {row.receiptNo}</div>}
        {row.note || (!row.recordId && "—")}
        {row.voided && row.reason && <div className="mt-1 text-xs text-red-800">{row.reason}</div>}
      </td>
      <td className="name">{row.actorName || "—"}</td>
      <td>{row.voided ? <Pill tone="cancelled">{L("Ləğv edilib", "Отменено")}</Pill> :
        row.kind === "charge" ? <Pill tone="onsite">{L("Avtomatik", "Автоматически")}</Pill> :
        <Btn onClick={() => show({kind:"void",entry:row})} testId={"billing-void-" + row.id}>{L("Ləğv et","Отменить")}</Btn>}</td>
    </tr>)}
  </Table>;
}

function nameList(entries: [number,string][]) {
  return Array.from(new Map(entries), ([id, label]) => ({id, label})).sort((a,b) => a.label.localeCompare(b.label,"az"));
}

function Ledgers({ company, project, page, turn, show, user }: {
  company: number; project: number; page: number; turn: (n: number) => void; show: Show; user: number;
}) {
  const query = new URLSearchParams({page:String(page)});
  if (company) query.set("companyId",String(company));
  if (project) query.set("projectId",String(project));
  const entries = useQuery({
    ...readPolicy, queryKey: [root, user, "entries", company, project, page],
    queryFn: ({signal}) => customFetch<Ledger>(root + "/entries?" + query, {signal,cache:"no-store",responseType:"json"}),
  });
  if (entries.isError) return <ErrorState onRetry={() => void entries.refetch()} />;
  if (!entries.data) return <SkeletonRows/>;
  const {items, total, pageSize: size} = entries.data;
  return <>
    {items.length ? <EntryTable rows={items} show={show}/> :
      <EmptyState title={L("Əməliyyat tapılmadı", "Операции не найдены")} />}
    <Pager page={page} pageSize={size} total={total} shown={items.length} onPage={turn}/>
  </>;
}

export default function ScaleBilling() {
  const {session:{user}} = useAuth();
  if (user.role !== "admin" && user.role !== "super_admin") return <EmptyState title={L("İcazə yoxdur", "Нет доступа")} />;
  return <Accounts key={user.id} user={user.id}/>;
}

function Accounts({ user }: {user: number}) {
  const qc = useQueryClient();
  const [tab, selectTab] = useViewState<Tab>("tab","accounts");
  const [company, chooseCompany] = useViewState("company",0);
  const [project, chooseProject] = useViewState("project",0);
  const [page, turn] = useViewState("page",1);
  const [ruleStatus, filterRules] = useViewState("ruleStatus","active");
  const [dialog, setDialog] = useState<BillingDialog | null>(null);
  const [notice, setNotice] = useState("");
  const data = useQuery({
    ...readPolicy, queryKey:[root,user],
    queryFn:({signal}) => customFetch<Snapshot>(root, {signal,cache:"no-store",responseType:"json"}),
  });
  const refresh = () => void qc.invalidateQueries({queryKey:[root,user]});
  const all = data.data;
  const lists = useMemo(() => {
    const rows = all ? [...all.balances, ...all.rules, ...(all.historyPairs ?? [])] : [];
    const companies = nameList(rows.map(r => [r.companyId,r.companyName]));
    const projects = nameList(rows.filter(r => !company || r.companyId === company).map(r => [r.projectId,r.projectName]));
    const accept = (row: Pair) => matches(row,company,project);
    const balances = all?.balances.filter(accept) ?? [];
    const rules = all?.rules.filter(accept) ?? [];
    const active = new Set(rules.filter(r => !r.endsAt).map(pairKey));
    return { companies, projects, balances, rules, active };
  },[all,company,project]);
  const {companies,projects,balances,rules,active} = lists;
  const selected = {
    company: companies.find(c => c.id === company) ?? null,
    project: projects.find(p => p.id === project) ?? null,
  };
  const changeTab = (next: Tab) => { selectTab(next); turn(1); setNotice(""); };
  const show: Show = d => { setDialog(d); setNotice(""); };
  function resetFilters() { chooseCompany(0); chooseProject(0); turn(1); }
  function view(row: Pair) {
    chooseCompany(row.companyId); chooseProject(row.projectId); changeTab("entries");
  }
  function saved(message: string) {
    if (!dialog) return;
    if (dialog.kind === "new" || dialog.kind === "edit" || dialog.kind === "close" || dialog.kind === "restart") {
      changeTab("rules");
      filterRules(dialog.kind === "close" ? "closed" : "active");
      if (dialog.kind === "new") resetFilters();
    } else if (dialog.kind !== "void") {
      changeTab("entries");
      resetFilters();
    }
    setDialog(null); setNotice(message); refresh();
  }
  const actions = {close: () => setDialog(null),saved};
  const title = L("Ödənişli tərəzi xidməti", "Платное взвешивание");
  if (!all) return <Page title={title}>
    {data.isError ? <ErrorState onRetry={refresh}/> : <SkeletonRows/>}
  </Page>;
  const visibleRules = rules.filter(r => ruleStatus === "all" || (ruleStatus === "active" ? !r.endsAt : !!r.endsAt));
  const total = tab === "accounts" ? balances.length : visibleRules.length;
  const current = Math.max(1,Math.min(page,Math.ceil(total / pageSize)));
  const start = (current - 1) * pageSize;
  const help = tab === "accounts" ? L("Şirkətin adına klikləyərək həmin layihə üzrə əməliyyatlara baxın.",
    "Нажмите на компанию, чтобы открыть историю по этому проекту.") :
    tab === "rules" ? L("Çıxışda hər uyğun layihənin haqqı ayrıca hesablanır. Məsələn, bir qeyddə iki layihə üçün 5 ₼ + 7 ₼ = 12 ₼.",
      "При выезде плата за каждый подходящий проект начисляется отдельно. Например, два проекта в одной записи дают 5 ₼ + 7 ₼ = 12 ₼.") :
    L("Eyni qeyd üzrə hər ödənişli layihə ayrıca sətirdədir. Ödənişlər borcu azaldır. Ləğv edilən məbləğlər qalığa daxil deyil.",
      "Каждый платный проект одной записи показан отдельно. Платежи уменьшают долг. Отменённые операции исключены.");
  return <Page title={title} sub={L("Şirkət və layihə üzrə tariflər, ödənişlər və borclar",
    "Тарифы, платежи и задолженности по компаниям и проектам")}
    actions={<>
      <Btn title={L("Yenilə", "Обновить")} disabled={data.isFetching} onClick={refresh}>
        <RefreshCw size={14} className={data.isFetching ? "motion-safe:animate-spin" : ""}/>
        <span className="sr-only">{L("Yenilə", "Обновить")}</span>
      </Btn>
      <Btn onClick={() => show({kind:"opening",...selected})} testId="billing-add-opening">
        <BookOpen size={15}/>{L("Əvvəlki borc", "Прежний долг")}
      </Btn>
      <Btn onClick={() => show({kind:"payment",...selected})} testId="billing-add-payment">
        <Banknote size={15}/>{L("Ödəniş qeyd et", "Внести платёж")}
      </Btn>
      <Btn variant="primary" onClick={() => show({kind:"new",...selected})} testId="billing-add-rule">
        <Plus size={15}/>{L("Yeni tarif", "Новый тариф")}
      </Btn>
    </>}>
    <div className="space-y-4" data-writing-skip="true">
      <div className="flex flex-wrap items-center gap-2">
        <select className="sb-input max-w-full sm:max-w-72" aria-label={L("Şirkət üzrə süzgəc", "Фильтр по компании")}
          value={company} data-testid="billing-filter-company"
          onChange={e => { chooseCompany(+e.target.value); chooseProject(0); turn(1); }}>
          <option value={0}>{L("Bütün şirkətlər", "Все компании")}</option>
          {companies.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        <select className="sb-input max-w-full sm:max-w-72" aria-label={L("Layihə üzrə süzgəc", "Фильтр по проекту")}
          value={project} data-testid="billing-filter-project"
          onChange={e => { chooseProject(+e.target.value); turn(1); }}>
          <option value={0}>{L("Bütün layihələr", "Все проекты")}</option>
          {projects.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        {!!(company || project) && <Btn variant="ghost" onClick={resetFilters}><X size={14}/>{L("Sıfırla","Сбросить")}</Btn>}
        <span className="ml-auto text-xs text-slate-600">{L("Aktiv tariflər", "Активные тарифы")} · <b>{active.size}</b></span>
      </div>
      {data.isError && <p className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
        {L("Son məlumatları almaq mümkün olmadı. Əvvəlki qalıqlar göstərilir.", "Не удалось обновить данные. Показаны предыдущие остатки.")}
        <Btn onClick={refresh}>{L("Yenilə", "Обновить")}</Btn>
      </p>}
      <Summary balances={balances} />
      {notice && <p role="status" className="flex items-center gap-2 text-[13px] font-medium text-emerald-800">
        <Check size={15}/>{notice}</p>}
      <section className="sb-card min-w-0 pt-3.5">
        <div className="px-4">
          <Tabs<Tab> value={tab} onChange={changeTab} items={[
            {key:"accounts",label:L("Hesablar", "Счета")},
            {key:"rules",label:L("Tariflər", "Тарифы")},
            {key:"entries",label:L("Əməliyyatlar", "Операции")},
          ]}/>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 flex-1 text-[12.5px] text-slate-600">{help}</p>
            {tab === "rules" && <select className="sb-input max-w-48" value={ruleStatus}
              aria-label={L("Tarifin vəziyyəti","Статус тарифа")} data-testid="billing-rule-filter"
              onChange={e => { filterRules(e.target.value); turn(1); }}>
              <option value="active">{L("Aktiv tariflər", "Активные")}</option>
              <option value="closed">{L("Dayandırılan tariflər", "Закрытые")}</option>
              <option value="all">{L("Bütün tariflər", "Все тарифы")}</option>
            </select>}
          </div>
        </div>
        {tab === "entries" ? <Ledgers {...{company,project,page,turn,show,user}}/> : total === 0 ?
          <EmptyState icon={<BookOpen size={20}/>} title={
            tab === "rules" ? L("Tarif tapılmadı", "Тарифы не найдены") :
            L("Hesab tapılmadı", "Счета не найдены")}
            text={tab === "accounts" ? L("Ödənişli şirkət və layihə üçün tarif təyin edin və ya əvvəlki borcu əlavə edin.",
              "Задайте тариф для компании и проекта или внесите прежний долг.") : undefined}
            action={tab === "accounts" && <Btn onClick={() => show({kind:"new",...selected})}>
              <Plus size={15}/>{L("Tarif əlavə et", "Добавить тариф")}</Btn>}/> :
          <>
            {tab === "accounts" ? <AccountTable rows={balances.slice(start,start+pageSize)} show={show} view={view}/> :
              <RuleTable rows={visibleRules.slice(start,start+pageSize)} show={show} active={active}/>}
            <Pager page={current} total={total} shown={Math.min(pageSize,total - start)} pageSize={pageSize} onPage={turn}/>
          </>}
      </section>
    </div>
    {dialog && (dialog.kind === "opening" || dialog.kind === "payment" || dialog.kind === "void" ?
        <MovementForm edit={dialog} balances={all.balances} {...actions}/> :
        <RuleForm edit={dialog} rules={all.rules} {...actions}/>)}
  </Page>;
}
