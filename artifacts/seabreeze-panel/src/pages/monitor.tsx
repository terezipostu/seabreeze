import {
  Activity,
  Database,
  Cpu,
  HardDrive,
  MemoryStick,
  MessageCircle,
  RefreshCw,
  Truck,
  Archive,
  ShieldCheck,
} from "lucide-react";
import { Btn, Page } from "@/components/sb/ui";
import { bi, useHealth } from "@/components/sb/admin-alerts";
import { fmtDT } from "@/lib/format";

const gb = (v: number) => (v / 1073741824).toFixed(1) + " GB";
const date = (v: number | null) => (v ? fmtDT(new Date(v).toISOString()) : "—");
export default function Monitor() {
  const q = useHealth(),
    m = q.data?.health;
  const ok = bi("İşləyir", "Работает"),
    check = bi("Yoxlayın", "Проверьте"),
    disabled = bi("Sınaqda söndürülüb", "Отключено на тесте");
  const cards = m
    ? [
        {
          icon: Cpu,
          title: bi("Prosessor", "Процессор"),
          value: m.cpu == null ? "—" : m.cpu + "%",
          bar: m.cpu,
        },
        {
          icon: MemoryStick,
          title: bi("RAM istifadəsi", "Занято ОЗУ"),
          value: gb(m.ram) + " / " + gb(m.total),
          bar: (m.ram * 100) / m.total,
        },
        {
          icon: HardDrive,
          title: bi("Diskdə boş yer", "Свободно на диске"),
          value:
            m.free == null || !m.size ? "—" : gb(m.free) + " / " + gb(m.size),
          bar: m.free != null && m.size ? (100 * m.free) / m.size : null,
        },
        {
          icon: Database,
          title: bi("Məlumat bazası", "База данных"),
          value: ok,
          info: "PostgreSQL · " + m.dbMs + " ms",
          state: true,
        },
        {
          icon: MessageCircle,
          title: "WhatsApp",
          value: m.bot == null ? disabled : m.bot ? ok : check,
          info: bi("Meta API ilə bağlantı", "Соединение с Meta API"),
          state: m.bot,
        },
        {
          icon: Truck,
          title: bi("Daşınma sinxronizasiyası", "Синхронизация перевозок"),
          value: m.sync == null ? disabled : m.sync ? ok : check,
          info: date(m.syncAt),
          state: m.sync,
        },
        {
          icon: Archive,
          title: bi("Son uğurlu ehtiyat nüsxə", "Последняя успешная копия"),
          value: !m.live ? disabled : date(m.backup),
          state: m.live ? !!m.backup && m.at - m.backup <= 36 * 3600000 : null,
        },
        {
          icon: ShieldCheck,
          title: bi(
            "SSL sertifikatının bitməsi",
            "Сертификат SSL действителен до",
          ),
          value: !m.live
            ? disabled
            : m.ssl
              ? date(m.ssl)
              : bi("Məlumat yoxdur", "Нет данных"),
          state: m.ssl ? m.ssl - m.at > 7 * 86400000 : null,
        },
        {
          icon: Activity,
          title: bi("API cavab sürəti", "Отклик API"),
          value: q.data?.api == null ? check : q.data.api + " ms",
          state: q.data?.api != null,
        },
      ]
    : [];
  return (
    <Page
      title={bi("Serverin vəziyyəti", "Состояние сервера")}
      sub={
        bi(
          "Panel açıq olanda hər 30 saniyədən bir yoxlanılır.",
          "Проверка каждые 30 секунд при открытой панели.",
        ) +
        " · " +
        date(q.dataUpdatedAt)
      }
      actions={
        <Btn disabled={q.isFetching} onClick={() => void q.refetch()}>
          <RefreshCw size={14} />
          {bi("Yenilə", "Обновить")}
        </Btn>
      }
    >
      {!!q.data?.problems.length && (
        <div className="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          {q.data.problems.join(" · ")}
        </div>
      )}
      {!m ? (
        <div className="sb-card p-5">
          {q.isFetching
            ? bi("Yoxlanılır…", "Проверка…")
            : bi("Məlumat alınmadı", "Нет данных")}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map(({ icon: Icon, title, value, info, bar, state }) => (
            <div key={title} className="sb-card p-5">
              <div className="flex items-center gap-2 text-sm text-slate-600">
                <Icon className="text-blue-600" size={17} />
                {title}
              </div>
              <div
                className={
                  "my-3 text-xl font-semibold tabular-nums " +
                  (state == null
                    ? "text-slate-900"
                    : state
                      ? "text-emerald-700"
                      : "text-red-700")
                }
              >
                {value}
              </div>
              {bar != null && (
                <div className="h-1.5 rounded bg-slate-100">
                  <div
                    className="h-full rounded bg-blue-600"
                    style={{ width: bar + "%" }}
                  />
                </div>
              )}
              {info && <div className="text-xs text-slate-500">{info}</div>}
            </div>
          ))}
        </div>
      )}
    </Page>
  );
}
