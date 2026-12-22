import { useEffect, useState, type FormEvent } from "react";
import { ChevronDown, LogOut, RefreshCw, Truck, Files } from "lucide-react";
import { setLang, tk, useLang } from "@/i18n";
import logo from "@/assets/seabreeze-logo-alpha.png";
import {
  Btn,
  EmptyState,
  Field,
  Input,
  Page,
  Pill,
  Section,
} from "@/components/sb/ui";
import {
  BookingRows,
  L,
  Notice,
  PortalError,
  localTime,
  message,
  portal,
  useRead,
  type Booking,
  type List,
} from "@/components/sb/contractor-common";

type Me = {
  account: number;
  company: number;
  name: string;
  username: string;
  tomorrow: string;
};
type Ticket = {
  id: number;
  at: string;
  entryAt?: string;
  exitAt?: string;
  direction?: string;
  kind: string;
  plate?: string;
  doc?: string;
  receipt?: string;
  project?: string;
  gross?: number;
  tare?: number;
  net?: number;
  documentWeight?: number;
  status: string;
  sender: boolean;
  receiver: boolean;
  lines: { name: string; qty?: number; unit?: string; kg?: number }[];
};
function kg(v?: number) {
  return v == null
    ? "—"
    : Number(v).toLocaleString(L("az-AZ", "ru-RU")) + L(" kq", " кг");
}
function Pager({
  page,
  more,
  go,
}: {
  page: number;
  more?: boolean;
  go: (n: number) => void;
}) {
  if (page === 1 && !more) return null;
  return (
    <footer className="flex gap-3 border-t justify-end p-3 items-center">
      <Btn disabled={page === 1} onClick={() => go(page - 1)}>
        {L("Əvvəlki", "Назад")}
      </Btn>
      {page}
      <Btn disabled={!more} onClick={() => go(page + 1)}>
        {L("Növbəti", "Далее")}
      </Btn>
    </footer>
  );
}
function Documents({ account }: { account: number }) {
  const [page, go] = useState(1),
    [q, search] = useState(""),
    [direction, filter] = useState(""),
    [side, setSide] = useState("");
  const list = useRead<List<Ticket>>(
    `/records?page=${page}&side=${side}&direction=${direction}&q=${encodeURIComponent(q.trim())}`,
    account,
  );
  return (
    <Section
      title={L("Materiallar və sənədlər", "Материалы и документы")}
      extra={
        <Btn onClick={list.refresh}>
          <RefreshCw size={14} />
          {L("Yenilə", "Обновить")}
        </Btn>
      }
    >
      <div className="px-4 pb-3 grid gap-3 md:grid-cols-[1fr_200px_170px]">
        <Field
          label={L(
            "NV, qəbz və ya sənəd nömrəsi",
            "Номер ТС, квитанции или документа",
          )}
        >
          <Input
            type="search"
            maxLength={64}
            value={q}
            onChange={(e) => {
              search(e.target.value);
              go(1);
            }}
          />
        </Field>
        <Field label={L("Şirkətin materialları", "Материалы компании")}>
          <select
            className="sb-input"
            value={side}
            onChange={(e) => {
              setSide(e.target.value);
              go(1);
            }}
          >
            <option value="">{L("Hamısı", "Все")}</option>
            <option value="received">{L("Qəbul edilən", "Полученные")}</option>
            <option value="sent">{L("Göndərilən", "Отправленные")}</option>
          </select>
        </Field>
        <Field label={L("Postda istiqamət", "На посту")}>
          <select
            className="sb-input"
            value={direction}
            onChange={(e) => {
              filter(e.target.value);
              go(1);
            }}
          >
            <option value="">{L("Hamısı", "Все")}</option>
            {["in", "out", "internal"].map((x) => (
              <option key={x} value={x}>
                {tk("dir", x)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Notice {...list} />
      {list.data && list.data.rows.length === 0 && (
        <EmptyState title={L("Qeyd tapılmadı", "Записей нет")} />
      )}
      {list.data?.rows.map((t) => (
        <details key={t.id} className="group border-t border-slate-200">
          <summary className="list-none flex flex-wrap gap-x-4 gap-y-2 items-center cursor-pointer p-4 hover:bg-slate-50">
            <div className="min-w-36">
              <strong>{t.plate || "—"}</strong> · {tk("dir", t.direction)}
              <div className="text-xs text-slate-500">{localTime(t.at)}</div>
            </div>
            <div className="flex-1 min-w-40 break-words">
              <strong>
                {t.lines.map((v) => v.name).join(", ") || tk("op", t.kind)}
              </strong>
              <div className="text-slate-500 text-xs">
                {tk("op", t.kind)} · {t.receipt || t.doc || "—"}
              </div>
            </div>
            <span className="tabular-nums font-semibold">
              {kg(t.net ?? t.documentWeight)}
            </span>
            <ChevronDown className="group-open:rotate-180" size={16} />
          </summary>
          <div className="bg-slate-50 px-4 py-3">
            <div className="flex gap-2 flex-wrap mb-3">
              <Pill tone={t.status}>
                {t.status === "archive_import"
                  ? L("Arxiv", "Архив")
                  : L("Aktiv", "Активно")}
              </Pill>
              {t.sender && (
                <Pill tone="active">{L("Göndərən", "Отправитель")}</Pill>
              )}
              {t.receiver && (
                <Pill tone="active">{L("Qəbul edən", "Получатель")}</Pill>
              )}
            </div>
            <dl className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
              {[
                [L("Qəbz №", "Квитанция №"), t.receipt],
                [L("Sənəd №", "Документ №"), t.doc],
                [L("Layihə", "Проект"), t.project],
                [L("Brutto", "Брутто"), kg(t.gross)],
                [L("Tara", "Тара"), kg(t.tare)],
                [L("Netto", "Нетто"), kg(t.net)],
                ...(t.documentWeight != null
                  ? [
                      [
                        L("Sənəd çəkisi", "Вес по документу"),
                        kg(t.documentWeight),
                      ],
                    ]
                  : []),
                ...(t.entryAt
                  ? [[L("Giriş (Bakı)", "Въезд (Баку)"), localTime(t.entryAt)]]
                  : []),
                ...(t.exitAt
                  ? [[L("Çıxış (Bakı)", "Выезд (Баку)"), localTime(t.exitAt)]]
                  : []),
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-slate-500">{label}</dt>
                  <dd className="break-words">{value || "—"}</dd>
                </div>
              ))}
            </dl>
            {t.lines.map((line, n) => (
              <div key={n} className="flex gap-4 border-t mt-3 pt-2">
                <strong className="flex-1 break-words">{line.name}</strong>
                {line.qty != null && (
                  <span>
                    {line.qty} {line.unit}
                  </span>
                )}
                {line.kg != null && <span>{kg(line.kg)}</span>}
              </div>
            ))}
          </div>
        </details>
      ))}
      {list.data && <Pager page={page} more={list.data.more} go={go} />}
    </Section>
  );
}
function Bookings({ me }: { me: Me }) {
  const [page, go] = useState(1),
    [pending, busy] = useState(false),
    [error, fail] = useState(""),
    [success, ok] = useState("");
  const list = useRead<List<Booking>>("/bookings?page=" + page, me.account);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    fail("");
    ok("");
    busy(true);
    try {
      const result = await portal<{ id: number }>(
        "/bookings",
        me.account,
        values,
      );
      ok(L("Rezervasiya yaradıldı", "Бронь создана") + " · №" + result.id);
      form.reset();
      go(1);
      list.refresh();
    } catch (e) {
      fail(message(e));
    } finally {
      busy(false);
    }
  }
  return (
    <div className="grid gap-4">
      <Section title={L("Gəlişi əvvəlcədən bildir", "Запланировать прибытие")}>
        <form onSubmit={save} className="px-4 pb-4" data-writing-skip="true">
          <fieldset
            disabled={pending}
            className="grid gap-3 items-end sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1.5fr_auto]"
          >
            <Field label={L("Gəliş tarixi", "Дата прибытия")} required>
              <input
                type="date"
                name="day"
                className="sb-input"
                defaultValue={me.tomorrow}
                min={me.tomorrow}
                required
              />
            </Field>
            <Field label={L("Təxmini saat (Bakı)", "Время (Баку)")} required>
              <input type="time" name="time" className="sb-input" required />
            </Field>
            <Field label={L("NV nömrəsi", "Номер ТС")} required>
              <Input
                name="plate"
                autoComplete="off"
                placeholder="10AB123"
                maxLength={25}
                minLength={2}
                required
              />
            </Field>
            <Field label={L("Material", "Материал")} required>
              <Input name="material" maxLength={180} required />
            </Field>
            <Btn type="submit" variant="primary" disabled={pending}>
              {L("Rezerv et", "Забронировать")}
            </Btn>
          </fieldset>
        </form>
        <Notice error={error} success={success} />
      </Section>
      <Section
        title={L("Şirkətin rezervasiyaları", "Бронирования компании")}
        extra={
          <Btn onClick={list.refresh}>
            <RefreshCw size={14} />
            {L("Yenilə", "Обновить")}
          </Btn>
        }
      >
        <Notice {...list} />
        {list.data && (
          <>
            <BookingRows
              rows={list.data.rows}
              account={me.account}
              refresh={list.refresh}
            />
            <Pager page={page} more={list.data.more} go={go} />
          </>
        )}
      </Section>
    </div>
  );
}

function returnToPortal() {
  if (typeof BroadcastChannel === "function") {
    const channel = new BroadcastChannel("sb.contractor");
    channel.postMessage("changed");
    channel.close();
  }
  window.location.replace("/podratci");
}
export default function Contractors() {
  const lang = useLang();
  const [covered, cover] = useState(false);
  const [me, setMe] = useState<Me | null>(),
    [error, fail] = useState(""),
    [pending, busy] = useState(false),
    [records, show] = useState(false);
  useEffect(() => {
    let controller: AbortController | undefined;
    let account: number | null | undefined;
    const check = async () => {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      try {
        const current = await portal<Me>("/me", undefined, undefined, signal);
        if (signal.aborted) return;
        // Never submit a partially filled form under a replacement account.
        if (account && current.account !== account) show(false);
        account = current.account;
        setMe(current);
      } catch (e) {
        if (!signal.aborted) {
          if (!(e instanceof PortalError && e.status === 401)) fail(message(e));
          account = null;
          setMe(null);
        }
      } finally {
        if (!signal.aborted) cover(false);
      }
    };
    void check();
    const visibility = () => {
      if (!account) return;
      if (document.hidden) {
        controller?.abort();
        cover(true);
      } else void check();
    };
    const interval = setInterval(() => {
      if (account && !document.hidden) void check();
    }, 60000);
    const channel =
      typeof BroadcastChannel === "function"
        ? new BroadcastChannel("sb.contractor")
        : null;
    if (channel)
      channel.onmessage = () => {
        cover(true);
        void check();
      };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) {
        cover(true);
        void check();
      }
    };
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      controller?.abort();
      channel?.close();
      clearInterval(interval);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    fail("");
    busy(true);
    try {
      await portal("/login", undefined, values);
      returnToPortal();
    } catch (e) {
      fail(message(e));
      busy(false);
    }
  }
  async function signOut() {
    if (
      !me ||
      pending ||
      !window.confirm(
        L(
          "Bu hesabın bütün cihazlarında çıxış edilsin?",
          "Завершить все сеансы этой учётной записи?",
        ),
      )
    )
      return;
    fail("");
    busy(true);
    try {
      await portal("/logout", me.account, {});
      returnToPortal();
    } catch (e) {
      fail(message(e));
      busy(false);
    }
  }
  return (
    <div className="min-h-screen bg-[#f3f7fc] text-[13px] text-slate-800">
      <header className="bg-white border-b">
        <div className="max-w-6xl mx-auto px-4 py-3 flex gap-2 items-center">
          <img
            className="w-36 mr-auto"
            src={logo}
            alt="Sea Breeze Construction"
          />
          <Btn
            variant="ghost"
            onClick={() => void setLang(lang === "az" ? "ru" : "az")}
          >
            {lang === "az" ? "RU" : "AZ"}
          </Btn>
          {me && (
            <Btn disabled={pending} onClick={() => void signOut()}>
              <LogOut size={16} />
              {L("Çıxış", "Выйти")}
            </Btn>
          )}
        </div>
      </header>
      {covered && <Notice loading />}
      <main className="max-w-6xl mx-auto p-4 sm:py-8" hidden={covered}>
        {me === undefined ? (
          <Notice loading />
        ) : !me ? (
          <form
            className="sb-card max-w-sm mx-auto mt-12 p-6 grid gap-4"
            onSubmit={signIn}
            data-writing-skip="true"
          >
            <h1 className="text-2xl font-bold">
              {L("Podratçı kabineti", "Кабинет подрядчика")}
            </h1>
            <p className="text-slate-500">
              {L(
                "Şirkətiniz üçün verilmiş hesabla daxil olun.",
                "Войдите с учётной записью своей компании.",
              )}
            </p>
            <Field label={L("İstifadəçi adı", "Логин")}>
              <Input
                name="username"
                maxLength={48}
                autoCapitalize="none"
                autoComplete="username"
                required
              />
            </Field>
            <Field label={L("Şifrə", "Пароль")}>
              <Input
                type="password"
                name="password"
                autoComplete="current-password"
                required
              />
            </Field>
            <Notice error={error} />
            <Btn type="submit" disabled={pending} variant="primary">
              {L("Daxil ol", "Войти")}
            </Btn>
            <a href="/" className="text-blue-700 text-center font-medium">
              {L("Əməkdaş girişi", "Вход для сотрудников")}
            </a>
          </form>
        ) : (
          <Page
            key={me.account}
            title={me.name}
            sub={
              L("Podratçı kabineti", "Кабинет подрядчика") + " · " + me.username
            }
          >
            <Notice error={error} />
            <div className="flex flex-wrap gap-2 mb-4">
              <Btn
                variant={!records ? "primary" : "default"}
                onClick={() => show(false)}
              >
                <Truck size={16} />
                {L("Yük rezervasiyası", "Бронирование грузов")}
              </Btn>
              <Btn
                variant={records ? "primary" : "default"}
                onClick={() => show(true)}
              >
                <Files size={16} />
                {L("Materiallar və sənədlər", "Материалы и документы")}
              </Btn>
            </div>
            {records ? (
              <Documents account={me.account} />
            ) : (
              <Bookings me={me} />
            )}
          </Page>
        )}
      </main>
    </div>
  );
}
