import { visibleClock } from "@/lib/visible-clock";
import { useViewState } from "@/lib/view-memory";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Check, Plus, RefreshCw, Settings2 } from "lucide-react";
import { Btn, Modal, ModalFooter, Page, Pager, SkeletonRows } from "@/components/sb/ui";
import { getLang } from "@/i18n";
import { localShare } from "@/lib/writing/metrics";

const kinds = ["project", "company", "material", "make", "unit", "place", "option"] as const;
type Kind = (typeof kinds)[number];
type Source = "local" | "learned" | "external" | "admin";
type Rule = { kind: Kind; original: string; replacement: string; approved: boolean; id?: number };
type Entry = Rule & { id: number; confidence: number; source: Source; uses: number; lastUsed: string | null };
const outcomes = ["suggested", "noMatch", "unavailable", "invalid", "limited", "unknown"] as const;
type Metrics = Record<"total" | "local" | "learned" | "external" | "undo" | "requests", number> & {
  outcomes: Record<(typeof outcomes)[number], number>;
};
type Snapshot = {
  configured: boolean;
  enabled: boolean;
  external: boolean;
  dailyLimit: number;
  used: number;
  estimated: number;
  unconfirmed: number;
  remaining: number;
  model: string;
  status: string;
  cost: number;
  resetAt: string;
  pausedUntil: string | null;
  reservationSize: number;
  approved: number;
  pending: number;
  today: Metrics;
  month: Metrics;
  entries: Entry[];
  history: { kind: string; original: string; replacement: string; at: string; source: Source; action: string }[];
};
const field = "h-9 rounded-md border border-[#ccd9e9] px-2.5 bg-white text-[13px] text-[#152e50] w-full";
const card = "rounded-xl border border-[#dae4ef] bg-white px-4 py-3";
const table =
  "w-full text-left text-[12.5px] text-[#334c65] [&_th]:bg-[#f4f8fc] [&_th]:text-[#536a82] [&_th]:font-medium [&_th]:whitespace-nowrap [&_td]:border-t [&_td]:border-[#e7edf4] [&_td]:px-3 [&_th]:px-3 [&_td]:py-2.5 [&_th]:py-2.5";
const blank: Rule = { kind: "project", original: "", replacement: "", approved: false };
const root = "/api/writing/";
const size = 20;
function ResetTime({ at }: { at: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => visibleClock(() => setNow(Date.now()), 15000), []);
  const minutes = Math.max(0, Math.ceil((Date.parse(at) - now) / 60000));
  return (
    <strong>
      {Math.floor(minutes / 60)}h {minutes % 60}m
    </strong>
  );
}

export default function WritingAdmin() {
  const ru = getLang() === "ru";
  const L = (az: string, rus: string) => (ru ? rus : az);
  const labels: Record<string, string> = {
    project: L("Layihə", "Проект"),
    company: L("Şirkət", "Компания"),
    material: L("Mal", "Материал"),
    make: L("Marka", "Марка"),
    place: L("Məntəqə", "Пункт"),
    unit: L("Vahid", "Единица"),
    option: L("Digər", "Другое"),
    person: L("Ad və soyad", "Имя и фамилия"),
    query: L("Axtarış", "Поиск"),
    text: L("Mətn", "Текст"),
    local: L("Lokal", "Локально"),
    learned: L("Lüğət", "Словарь"),
    external: L("Xarici AI", "Внешний ИИ"),
    admin: L("Admin", "Администратор"),
    apply: L("Avtomatik", "Автоматически"),
    accept: L("Seçilib", "Принято"),
    undo: L("Geri qaytarılıb", "Отменено"),
    total: L("Cəmi düzəliş", "Всего исправлений"),
    requests: L("API sorğuları", "Запросы API"),
    suggested: L("Təklifli cavablar", "Ответы с подсказками"),
    noMatch: L("Uyğunluq tapılmadı", "Совпадений нет"),
    unavailable: L("Əlaqə xətası və ya gecikmə", "Ошибка связи или тайм-аут"),
    invalid: L("Cavab formatı uyğun deyil", "Неверный формат ответа"),
    limited: L("Limitə görə rədd edildi", "Отклонено из-за лимита"),
    unknown: L("Nəticəsi məlum deyil", "Результат неизвестен"),
  };
  const status: Record<string, string> = {
    available: L("Xarici AI aktivdir", "Внешний ИИ активен"),
    local: L("Lokal rejim", "Локальный режим"),
    limited: L("Limit məhdudiyyəti · Lokal rejim", "Ограничение по лимиту · Локально"),
    off: L("AI söndürülüb", "ИИ отключён"),
    unavailable: L("Xidmət əlçatan deyil · Lokal rejim", "Сервис недоступен · Локально"),
  };
  const fmt = (v: number) => v.toLocaleString(ru ? "ru-RU" : "az-AZ", { maximumFractionDigits: 3 });
  const date = (v: string | null) =>
    v
      ? new Date(v).toLocaleString(ru ? "ru-RU" : "az-AZ", {
          dateStyle: "short",
          timeStyle: "short",
          timeZone: "Asia/Baku",
        })
      : "—";
  const result = useQuery({
    queryKey: [root + "admin"],
    queryFn: ({ signal }) => customFetch<Snapshot>(root + "admin", { signal, responseType: "json" }),
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
    gcTime: 0,
    retry: false,
  });
  const d = result.data;
  const [rule, edit] = useState<Rule | null>(null);
  const [settings, configure] = useState<Pick<Snapshot, "enabled" | "external" | "dailyLimit"> | null>(null);
  const [filter, setFilter] = useViewState("filter", "all");
  const [q, search] = useViewState("q", "");
  const [page, select] = useViewState("page", 1);
  const [msg, report] = useState("");
  const [saving, busy] = useState(false);
  const [log, history] = useViewState("log", false);
  const rows = useMemo(() => {
    const key = q.trim().toLocaleLowerCase("az");
    return (
      d?.entries.filter(
        (r) =>
          (filter === "all" || r.approved === (filter === "approved")) &&
          (!key || (r.original + " " + r.replacement).toLocaleLowerCase("az").includes(key)),
      ) ?? []
    );
  }, [q, filter, d?.entries]);
  const pos = Math.max(1, Math.min(page, Math.ceil(rows.length / size)));
  const visible = rows.slice((pos - 1) * size, pos * size);
  const close = () => {
    edit(null);
    configure(null);
    report("");
  };
  async function write(path: string, method: string, body?: object) {
    if (saving) return;
    busy(true);
    report("");
    try {
      await customFetch(root + path, {
        method,
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
        responseType: "json",
      });
      close();
      window.dispatchEvent(new Event("sb-writing-refresh"));
      await result.refetch();
    } catch {
      report(
        L(
          "Yadda saxlanılmadı. Yazılışı, təkrarları və bağlantını yoxlayın.",
          "Не сохранено. Проверьте написание, дубликаты и подключение.",
        ),
      );
    } finally {
      busy(false);
    }
  }
  const title = L("Süni intellekt", "Искусственный интеллект");
  const refresh = (
    <Btn onClick={() => void result.refetch()} disabled={result.isFetching}>
      <RefreshCw size={14} />
      {L("Yenilə", "Обновить")}
    </Btn>
  );
  const error = (
    <p role="alert" className="my-2 text-sm text-red-700">
      {msg || L("Yeni məlumatları almaq mümkün olmadı.", "Не удалось обновить данные.")}
    </p>
  );
  if (!d)
    return (
      <Page title={title} actions={refresh}>
        {result.isError ? error : <SkeletonRows />}
      </Page>
    );
  const share = (m: Metrics) => {
    const data = localShare(m);
    if (!data) return <span className="text-xs font-normal">{L("Məlumat yoxdur", "Нет данных")}</span>;
    return (
      <div className="tabular-nums">
        <span>{fmt(data.percent)}%</span>
        <span className="block whitespace-nowrap text-xs font-normal text-slate-600">{fmt(data.count)} / {fmt(data.total)}</span>
        {data.smallSample && (
          <span className="block text-xs font-normal text-amber-800">{L("100-dən az düzəliş", "Меньше 100 исправлений")}</span>
        )}
      </div>
    );
  };
  const cancel = L("İmtina", "Отмена");
  const approved = L("Təsdiqlənib", "Подтверждено");
  const pending = L("Təsdiq gözləyir", "На проверке");
  const actions = (
    <ModalFooter>
      <Btn onClick={close} disabled={saving}>
        {cancel}
      </Btn>
      <Btn type="submit" variant="primary" disabled={saving}>
        {L("Yadda saxla", "Сохранить")}
      </Btn>
    </ModalFooter>
  );
  return (
    <Page
      title={title}
      sub={L("Tərəzi və Qeydiyyat operatorları · Sınaq", "Операторы весов и регистрации · Тест")}
      actions={
        <div className="flex flex-wrap gap-2">
          {refresh}
          <Btn
            variant="primary"
            onClick={() => {
              report("");
              configure({ enabled: d.enabled, external: d.external, dailyLimit: d.dailyLimit });
            }}
          >
            <Settings2 size={15} />
            {L("Ayarlar", "Настройки")}
          </Btn>
        </div>
      }
    >
      <div data-writing-skip className="space-y-4 text-[13px] text-[#284260]">
        {(result.isError || msg) && !settings && !rule && error}
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {[
            [L("Bu gün tətbiq edilən düzəlişlər", "Исправления за сегодня"), fmt(d.today.total)],
            [L("Bu ay tətbiq edilən düzəlişlər", "Исправления за месяц"), fmt(d.month.total)],
            [L("Təsdiqlənmiş yazılışlar", "Записи словаря"), fmt(d.approved)],
            [pending, fmt(d.pending)],
          ].map(([k, v]) => (
            <div className={card} key={k}>
              <p className="text-xs text-[#566e87]">{k}</p>
              <b className="mt-1 block text-2xl tabular-nums text-[#153659]">{v}</b>
            </div>
          ))}
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          <div className={card + " space-y-3"}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">Cloudflare Workers AI</h2>
              <span
                className={
                  "rounded-full px-3 py-1 text-xs font-semibold " +
                  (d.status === "available" ? "bg-emerald-50 text-emerald-800" : "bg-[#edf4fe] text-[#215ca1]")
                }
              >
                {status[d.status] || status.unavailable}
              </span>
            </div>
            <div className="break-all text-xs text-slate-600">{d.model}</div>
            {!d.configured && (
              <p>
                {L(
                  "Xarici xidmət qoşulmayıb. Əsas yazı yoxlaması lokal işləyir.",
                  "Внешний сервис не подключён. Базовая проверка работает локально.",
                )}
              </p>
            )}
            <div className="flex justify-between gap-3">
              <span>{L("Günlük limitdən ayrılıb", "Выделено из суточного лимита")}</span>
              <strong>
                {fmt(d.used)} / {fmt(d.dailyLimit)} Neurons
              </strong>
            </div>
            <progress
              className="h-2 w-full accent-[#196cca]"
              max={d.dailyLimit}
              value={Math.min(d.used, d.dailyLimit)}
            />
            <div className="flex justify-between gap-3">
              <span>{L("Tokenlər üzrə təxmini sərfiyyat", "Оценка по числу токенов")}</span>
              <b>{d.estimated > 0 || d.used === 0 ? fmt(d.estimated ?? 0) + " Neurons" : "—"}</b>
            </div>
            {d.unconfirmed > 0 && (
              <div className="flex justify-between gap-3">
                <span>{L("Ehtiyat və dəqiqləşdirilməmiş sərfiyyat", "Резерв и неуточнённый расход")}</span>
                <b>{fmt(d.unconfirmed)} Neurons</b>
              </div>
            )}
            <div className="flex justify-between">
              <span>{L("Qalıq", "Остаток")}</span>
              <b>{fmt(d.remaining)} Neurons</b>
            </div>
            <div className="flex justify-between">
              <span>{L("Yenilənməyə qalıb", "До сброса")}</span>
              <ResetTime at={d.resetAt} />
            </div>
            {(d.status === "limited" || d.status === "unavailable") && (
              <p className="text-xs text-amber-800">
                {d.remaining < d.reservationSize
                  ? L(
                    `Yeni sorğu üçün ən azı ${fmt(d.reservationSize)} Neurons qalmalıdır.`,
                    `Для нового запроса нужно не менее ${fmt(d.reservationSize)} Neurons.`,
                  )
                  : d.pausedUntil && L(
                    `Xarici sorğulara fasilə Bakı vaxtı ilə ${date(d.pausedUntil)} tarixində başa çatır.`,
                    `Внешние запросы приостановлены до ${date(d.pausedUntil)} по времени Баку.`,
                  )}
              </p>
            )}
            <div className="flex justify-between">
              <span>{L("API xərci · Pulsuz plan", "Расходы API · Бесплатный план")}</span>
              <b>{fmt(d.cost)} USD</b>
            </div>
            <p className="text-xs text-[#566e87]">
              {L(
                "Yalnız bu panelin sorğuları nəzərə alınır. Token sayı məlum olmayanda limitdən ehtiyat ayrılır.",
                "Учитываются только запросы панели. Если число токенов неизвестно, часть лимита резервируется.",
              )}
            </p>
          </div>
          <div className={card + " overflow-x-auto !p-0"}>
            <table className={table}>
              <thead>
                <tr>
                  <th>{L("Göstərici", "Показатель")}</th>
                  <th>{L("Bu gün", "Сегодня")}</th>
                  <th>{L("Bu ay", "За месяц")}</th>
                </tr>
              </thead>
              <tbody>
                {(["local", "learned", "external", "undo", "requests"] as const).map((k) => (
                  <tr key={k}>
                    <td>{k === "external" ? L("Xarici AI ilə tətbiq edilən düzəlişlər", "Применённые исправления внешнего ИИ")
                      : k === "learned" ? L("Təsdiqlənmiş lüğətlə", "По утверждённому словарю")
                      : k === "local" ? L("Lokal qaydalarla", "По локальным правилам") : labels[k]}</td>
                    <td>{fmt(d.today[k])}</td>
                    <td>{fmt(d.month[k])}</td>
                  </tr>
                ))}
                {d.today.outcomes && d.month.outcomes && outcomes.map((k) =>
                  (k === "suggested" || k === "noMatch" || d.month.outcomes[k] > 0) && (
                  <tr key={k} className="bg-slate-50 text-xs text-slate-600 [&_td]:!py-1.5">
                    <td><span className="pl-3">{labels[k]}</span></td>
                    <td>{fmt(d.today.outcomes[k])}</td>
                    <td>{fmt(d.month.outcomes[k])}</td>
                  </tr>
                ))}
                <tr className="font-semibold text-[#115f9f]">
                  <td>
                    {L("Lokal qaydaların və lüğətin payı", "Доля локальных правил и словаря")}
                    <span className="block text-xs font-normal">{L("Hədəf 95–99%", "Цель 95–99%")}</span>
                  </td>
                  <td>{share(d.today)}</td>
                  <td>{share(d.month)}</td>
                </tr>
              </tbody>
            </table>
            <p className="border-t border-slate-200 px-3 py-2 text-xs text-slate-600">
              {L(
                "Pay bütün tətbiq edilmiş düzəlişlər üzrə hesablanır. Dəqiqlik ayrıca yoxlanmalıdır. Geri qaytarılan düzəlişlər də cəmə daxildir.",
                "Доля рассчитана по всем применённым исправлениям, включая отменённые. Точность нужно проверять отдельно.",
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Btn variant={log ? "default" : "primary"} onClick={() => history(false)}>
            {L("Öyrənmə lüğəti", "Словарь")}
          </Btn>
          <Btn variant={log ? "primary" : "default"} onClick={() => history(true)}>
            {L("Düzəliş tarixçəsi", "История")}
          </Btn>
          {!log && (
            <Btn
              className="ml-auto"
              onClick={() => {
                report("");
                edit(blank);
              }}
            >
              <Plus size={14} />
              {L("Yazılış əlavə et", "Добавить запись")}
            </Btn>
          )}
        </div>
        {!log && (
          <div className="flex flex-wrap gap-2">
            <input
              className={field + " max-w-sm"}
              type="search"
              placeholder={L("Yazılış üzrə axtar", "Поиск по написанию")}
              aria-label={L("Axtar", "Поиск")}
              value={q}
              onChange={(e) => {
                search(e.target.value);
                select(1);
              }}
            />
            <select
              className={field + " max-w-xs"}
              aria-label={L("Təsdiq", "Подтверждение")}
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                select(1);
              }}
            >
              <option value="all">{L("Hamısı", "Все")}</option>
              <option value="pending">{pending}</option>
              <option value="approved">{approved}</option>
            </select>
          </div>
        )}
        <div className={card + " overflow-x-auto !p-0"}>
          <table className={table}>
            <thead>
              <tr>
                {[
                  L("Kateqoriya", "Категория"),
                  L("İlkin yazılış", "Исходное"),
                  L("Düzəliş", "Исправление"),
                  L("Mənbə", "Источник"),
                  ...(log
                    ? [L("Əməliyyat", "Действие"), L("Vaxt", "Время")]
                    : [
                        L("İstifadə", "Применения"),
                        L("Etibarlılıq", "Надёжность"),
                        L("Son istifadə", "Последнее"),
                        L("Vəziyyət", "Статус"),
                        "",
                      ]),
                ].map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {log
                ? d.history.map((r, i) => (
                    <tr key={i}>
                      <td>{labels[r.kind]}</td>
                      <td>{r.original || "—"}</td>
                      <td>{r.replacement || "—"}</td>
                      <td>{labels[r.source]}</td>
                      <td>{labels[r.action]}</td>
                      <td>{date(r.at)}</td>
                    </tr>
                  ))
                : visible.map((r) => (
                    <tr key={r.id}>
                      <td>{labels[r.kind]}</td>
                      <td>{r.original}</td>
                      <td className="font-medium">{r.replacement}</td>
                      <td>{labels[r.source]}</td>
                      <td>{r.uses}</td>
                      <td>{r.confidence}%</td>
                      <td>{date(r.lastUsed)}</td>
                      <td>{r.approved ? approved : pending}</td>
                      <td>
                        <div className="flex gap-1">
                          {!r.approved && (
                            <Btn
                              disabled={saving}
                              onClick={() => void write("entries/" + r.id, "PATCH", { approved: true })}
                            >
                              <Check size={14} />
                              {L("Təsdiqlə", "Подтвердить")}
                            </Btn>
                          )}
                          <Btn
                            disabled={saving}
                            onClick={() => {
                              report("");
                              edit(r);
                            }}
                          >
                            {L("Dəyiş", "Изменить")}
                          </Btn>
                          <Btn
                            variant="danger"
                            disabled={saving}
                            onClick={() => {
                              if (
                                window.confirm(
                                  L("Bu yazılış lüğətdən silinsin?", "Удалить эту запись из словаря?"),
                                )
                              )
                                void write("entries/" + r.id, "DELETE");
                            }}
                          >
                            {L("Sil", "Удалить")}
                          </Btn>
                        </div>
                      </td>
                    </tr>
                  ))}
            </tbody>
          </table>
          {!(log ? d.history : visible).length && (
            <p className="p-6 text-center text-slate-600">{L("Məlumat yoxdur", "Нет данных")}</p>
          )}
          {log ? (
            <p className="px-4 py-3 text-xs">
              {L("Son 100 hadisə · Şəxsi mətnlər göstərilmir", "Последние 100 событий · Личные данные скрыты")}
            </p>
          ) : (
            <Pager page={pos} pageSize={size} total={rows.length} shown={visible.length} onPage={select} />
          )}
        </div>
        <Modal
          open={!!rule || !!settings}
          onClose={() => {
            if (!saving) close();
          }}
          title={settings ? L("Yazı ayarları", "Настройки") : L("Lüğət yazılışı", "Запись словаря")}
        >
          <form
            data-writing-skip
            className="space-y-4 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              if (settings) void write("settings", "PATCH", settings);
              if (rule) {
                const { kind, original, replacement, approved } = rule;
                void write(rule.id ? "entries/" + rule.id : "entries", rule.id ? "PATCH" : "POST", {
                  kind,
                  original,
                  replacement,
                  approved,
                });
              }
            }}
          >
            {settings && (
              <>
                <label className="block">
                  <input
                    type="checkbox"
                    checked={settings.enabled}
                    onChange={(e) => configure({ ...settings, enabled: e.target.checked })}
                  />{" "}
                  {L("Öyrənmə və AI köməyi", "Словарь и помощь ИИ")}
                </label>
                <label className="block">
                  <input
                    type="checkbox"
                    disabled={!settings.enabled || (!d.configured && !settings.external)}
                    checked={settings.external}
                    onChange={(e) => configure({ ...settings, external: e.target.checked })}
                  />{" "}
                  {L("Cloudflare Free ilə təkliflər", "Подсказки Cloudflare Free")}
                </label>
                <p className="text-xs text-slate-600">
                  {L(
                    "Əsas lokal yoxlama qalır. Xarici xidmət yalnız əvvəlcədən seçilmiş açıq sözlərlə işləyir.",
                    "Базовая проверка остаётся локальной. Внешний сервис работает только со списком открытых слов.",
                  )}
                </p>
                <label className="block">
                  {L("Günlük limit (Neurons)", "Лимит в сутки (Neurons)")}
                  <input
                    className={field}
                    type="number"
                    min="1"
                    max="10000"
                    required
                    value={settings.dailyLimit || ""}
                    onChange={(e) => configure({ ...settings, dailyLimit: Number(e.target.value) })}
                  />
                </label>
              </>
            )}
            {rule && (
              <>
                <label className="block">
                  {L("Kateqoriya", "Категория")}
                  <select
                    className={field}
                    value={rule.kind}
                    onChange={(e) => edit({ ...rule, kind: e.target.value as Kind })}
                  >
                    {kinds.map((k) => (
                      <option key={k} value={k}>
                        {labels[k]}
                      </option>
                    ))}
                  </select>
                </label>
                {(["original", "replacement"] as const).map((k) => (
                  <label key={k} className="block">
                    {k === "original"
                      ? L("İlkin yazılış", "Исходное написание")
                      : L("Düzgün yazılış", "Верное написание")}
                    <input
                      className={field}
                      value={rule[k]}
                      maxLength={160}
                      required
                      onChange={(e) => edit({ ...rule, [k]: e.target.value })}
                    />
                  </label>
                ))}
                <label className="block">
                  <input
                    type="checkbox"
                    checked={rule.approved}
                    onChange={(e) => edit({ ...rule, approved: e.target.checked })}
                  />{" "}
                  {L("Təsdiqlə və operatorlar üçün tətbiq et", "Подтвердить и применять для операторов")}
                </label>
              </>
            )}
            {msg && error}
            {actions}
          </form>
        </Modal>
      </div>
    </Page>
  );
}
