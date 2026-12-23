import { useViewState } from "@/lib/view-memory";
import { useState, type FormEvent } from "react";
import {
  CalendarClock,
  ExternalLink,
  KeyRound,
  RefreshCw,
  Users,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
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
  bakuDay,
  localTime,
  message,
  portal,
  useRead,
  type Booking,
  type List,
} from "@/components/sb/contractor-common";

type Company = { id: number; name: string };
type Account = {
  id: number;
  username: string;
  companyId?: number;
  company?: string;
  active: boolean;
  enabled: boolean;
  lastLogin?: string;
};
function Password() {
  return (
    <Field
      label={L("Yeni şifrə", "Новый пароль")}
      required
      hint={L("Ən az 12 simvol, ən çox 72 bayt", "От 12 символов до 72 байт")}
    >
      <Input
        type="password"
        name="password"
        required
        autoComplete="new-password"
        minLength={12}
        maxLength={72}
      />
    </Field>
  );
}
function Accounts() {
  const [needle, search] = useState(""),
    [companyId, choose] = useState("");
  const companyList = useRead<List<Company>>(
    "/staff/companies?q=" + encodeURIComponent(needle.trim()),
  );
  const accounts = useRead<List<Account>>("/staff/accounts");
  const [editing, edit] = useState<number>(),
    [pending, busy] = useState(false),
    [error, fail] = useState(""),
    [success, ok] = useState("");
  async function change(
    data:
      | { id: number; password: string }
      | { id: number; enabled: boolean }
      | { companyId: number; username: string; password: string },
    reset?: () => void,
  ) {
    if (pending) return;
    busy(true);
    fail("");
    ok("");
    try {
      await portal(
        "id" in data ? "/staff/access" : "/staff/accounts",
        undefined,
        data,
      );
      reset?.();
      edit(undefined);
      accounts.refresh();
      ok(
        "id" in data
          ? L("Hesab yeniləndi", "Учётная запись обновлена")
          : L("Podratçı hesabı yaradıldı", "Учётная запись создана"),
      );
    } catch (e) {
      fail(message(e));
    } finally {
      busy(false);
    }
  }
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const selected = companyList.data?.rows.find(
      (v) => String(v.id) === companyId,
    );
    if (!selected) return;
    const fields = new FormData(form);
    const username = String(fields.get("username")).trim().toLowerCase();
    if (
      !window.confirm(
        selected.name +
          " · №" +
          companyId +
          "\n" +
          username +
          "\n" +
          L(
            "Bu şirkətin bütün əlaqəli qeydlərinə baxış icazəsi verilsin?",
            "Разрешить просмотр всех связанных записей компании?",
          ),
      )
    )
      return;
    void change(
      {
        companyId: selected.id,
        username,
        password: String(fields.get("password")),
      },
      () => {
        form.reset();
        search("");
        choose("");
      },
    );
  }
  function newPassword(event: FormEvent<HTMLFormElement>, id: number) {
    event.preventDefault();
    const form = event.currentTarget;
    void change(
      { id, password: String(new FormData(form).get("password")) },
      () => form.reset(),
    );
  }
  return (
    <div className="grid gap-4">
      <Section title={L("Şirkətə giriş ver", "Настроить доступ компании")}>
        <p className="px-4 pb-4 text-[13px] text-slate-600">
          {L(
            "Şirkət yalnız göndərən və ya qəbul edən kimi öz ID-si ilə bağlı qeydləri görəcək. Seçimi təsdiqdən əvvəl yoxlayın.",
            "Компании доступны только записи, где её ID указан для отправителя или получателя. Проверьте выбор.",
          )}
        </p>
        <form onSubmit={create} className="px-4 pb-4" data-writing-skip="true">
          <fieldset disabled={pending} className="grid sm:grid-cols-2 gap-3">
            <Field label={L("Şirkət üzrə axtarış", "Поиск компании")}>
              <Input
                type="search"
                autoComplete="off"
                value={needle}
                maxLength={140}
                onChange={(e) => {
                  search(e.target.value);
                  choose("");
                }}
              />
            </Field>
            <Field label={L("Şirkət", "Компания")} required>
              <select
                className="sb-input"
                value={companyId}
                required
                onChange={(e) => choose(e.target.value)}
              >
                <option value="">
                  {companyList.loading
                    ? L("Yüklənir…", "Загрузка…")
                    : companyList.data?.rows.length
                      ? L("Siyahıdan seçin", "Выберите из списка")
                      : L("Tapılmadı", "Не найдено")}
                </option>
                {companyList.data?.rows.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · №{c.id}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label={L("İstifadəçi adı", "Логин")}
              required
              hint={L(
                "3–48 simvol. Latın hərfləri, rəqəm, nöqtə, alt xətt və defis",
                "3–48 символов. Латиница, цифры, точка, подчёркивание и дефис",
              )}
            >
              <Input
                name="username"
                autoComplete="off"
                minLength={3}
                maxLength={48}
                required
              />
            </Field>
            <Password />
            <Btn
              variant="primary"
              className="justify-self-start"
              type="submit"
              disabled={pending || !companyId || !companyList.data}
            >
              {L("Hesab yarat", "Создать аккаунт")}
            </Btn>
          </fieldset>
        </form>
        <Notice error={companyList.error} />
      </Section>
      <Notice error={error} success={success} />
      <Section
        title={L("Podratçı hesabları", "Учётные записи")}
        extra={
          <Btn onClick={accounts.refresh}>
            <RefreshCw size={14} />
            {L("Yenilə", "Обновить")}
          </Btn>
        }
      >
        <Notice {...accounts} />
        {accounts.data?.rows.length === 0 && (
          <EmptyState title={L("Hesab yoxdur", "Учётных записей нет")} />
        )}
        {accounts.data?.rows.map((a) => (
          <div key={a.id} className="px-4 py-3 border-t text-[13px]">
            <div className="flex flex-wrap gap-3 items-center">
              <div className="flex-1 min-w-44 break-words">
                <strong>{a.company || "—"}</strong>{" "}
                {a.companyId && "· №" + a.companyId}
                <div className="text-slate-600">
                  {a.username} · {L("Son giriş", "Последний вход")}{" "}
                  {a.lastLogin ? localTime(a.lastLogin) : "—"}
                </div>
              </div>
              <Pill tone={a.enabled && a.active ? "active" : "cancelled"}>
                {!a.active
                  ? L("Şirkət deaktivdir", "Компания неактивна")
                  : a.enabled
                    ? L("Aktiv", "Активен")
                    : L("Dayandırılıb", "Отключён")}
              </Pill>
              <Btn
                disabled={pending || !a.active}
                onClick={() => edit(editing === a.id ? undefined : a.id)}
              >
                <KeyRound size={14} />
                {L("Şifrə", "Пароль")}
              </Btn>
              <Btn
                variant={a.enabled ? "danger" : "default"}
                disabled={pending || (!a.enabled && !a.active)}
                onClick={() => {
                  if (
                    window.confirm(
                      a.username +
                        "\n" +
                        (a.enabled
                          ? L(
                              "Bütün girişləri dayandıraq?",
                              "Отключить все сеансы?",
                            )
                          : L("Girişə icazə verilsin?", "Разрешить вход?")),
                    )
                  )
                    void change({ id: a.id, enabled: !a.enabled });
                }}
              >
                {a.enabled
                  ? L("Dayandır", "Отключить")
                  : L("Aktiv et", "Включить")}
              </Btn>
            </div>
            {editing === a.id && (
              <form
                onSubmit={(e) => newPassword(e, a.id)}
                data-writing-skip="true"
                className="mt-3 flex flex-wrap gap-3 items-center bg-slate-50 p-3 rounded-md"
              >
                <Password />
                <Btn variant="primary" disabled={pending} type="submit">
                  {L(
                    "Şifrəni dəyiş və açıq girişləri bitir",
                    "Изменить пароль и завершить сеансы",
                  )}
                </Btn>
                <Btn disabled={pending} onClick={() => edit(undefined)}>
                  {L("İmtina", "Отмена")}
                </Btn>
              </form>
            )}
          </div>
        ))}
      </Section>
    </div>
  );
}
function Schedule() {
  const [day, setDay] = useViewState("day", () => bakuDay(1));
  const list = useRead<List<Booking>>(day ? "/staff/bookings?day=" + day : "");
  return (
    <Section
      title={L("Gözlənilən yüklər", "Ожидаемые грузы")}
      extra={
        <Btn onClick={list.refresh}>
          <RefreshCw size={14} />
          {L("Yenilə", "Обновить")}
        </Btn>
      }
    >
      <div className="flex flex-wrap items-center gap-2 px-4 pb-4">
        <input
          aria-label={L("Gəliş tarixi", "Дата прибытия")}
          type="date"
          className="sb-input max-w-44"
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
        {[0, 1].map((n) => (
          <Btn
            key={n}
            variant={day === bakuDay(n) ? "primary" : "default"}
            onClick={() => setDay(bakuDay(n))}
          >
            {n ? L("Sabah", "Завтра") : L("Bu gün", "Сегодня")}
          </Btn>
        ))}
        <span className="text-[12px] text-slate-500">
          {L("Bakı vaxtı", "Время Баку")}
        </span>
      </div>
      <Notice {...list} />
      {list.data && (
        <BookingRows rows={list.data.rows} refresh={list.refresh} />
      )}
    </Section>
  );
}
export default function Reservations() {
  const { session } = useAuth();
  const admin = ["admin", "super_admin"].includes(session.user.role);
  const [accounts, manage] = useState(false);
  return (
    <Page
      title={L("Yük rezervasiyaları", "Бронирование грузов")}
      sub={L(
        "Gəlişi təsdiqlədikdən sonra tərəzi qeydini ayrıca yaradın.",
        "После подтверждения прибытия оформите взвешивание отдельно.",
      )}
      actions={
        <a
          href="/podratci"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-blue-700 text-[13px] font-semibold"
        >
          {L("Podratçı kabineti", "Кабинет подрядчика")}
          <ExternalLink size={15} />
        </a>
      }
    >
      {admin && (
        <div className="flex gap-2 flex-wrap mb-4">
          <Btn
            variant={accounts ? "default" : "primary"}
            onClick={() => manage(false)}
          >
            <CalendarClock size={15} />
            {L("Gəliş cədvəli", "Расписание")}
          </Btn>
          <Btn
            variant={accounts ? "primary" : "default"}
            onClick={() => manage(true)}
          >
            <Users size={15} />
            {L("Podratçı hesabları", "Учётные записи")}
          </Btn>
        </div>
      )}
      {admin && accounts ? <Accounts /> : <Schedule />}
    </Page>
  );
}
