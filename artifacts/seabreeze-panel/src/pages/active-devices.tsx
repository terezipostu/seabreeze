import { AdminList } from "@/components/sb/admin-list";
import { bi } from "@/components/sb/admin-alerts";
import { fmtDT } from "@/lib/format";
type Row = {
  id: number;
  username: string;
  full_name: string;
  label: string;
  seen: string;
  signed_in: string;
  blocked: boolean;
  current_browser: boolean;
  can_manage: boolean;
};
export default function ActiveDevices() {
  return (
    <AdminList<Row>
      path="devices"
      title={bi("Aktiv cihazlar", "Активные устройства")}
      sub={bi(
        "Bloklama seçilmiş istifadəçinin həmin brauzerdəki sessiyalarını bağlayır. Cihaz brauzerin yadda saxladığı identifikatorla tanınır.",
        "Блокировка завершает сеансы пользователя в этом браузере. Идентификатор хранится в браузере.",
      )}
      labels={[
        bi("İstifadəçi", "Пользователь"),
        bi("Cihaz və brauzer", "Устройство и браузер"),
        bi("Giriş", "Вход"),
        bi("Son aktivlik", "Последняя активность"),
        bi("Vəziyyət", "Статус"),
      ]}
      cells={(r) => [
        r.full_name + " · " + r.username,
        `#${r.id} · ${r.label || "—"}`,
        fmtDT(r.signed_in),
        fmtDT(r.seen),
        r.blocked ? (
          <span className="text-red-700">
            {bi("Bloklanıb", "Заблокировано")}
          </span>
        ) : r.current_browser ? (
          bi("Bu cihaz", "Это устройство")
        ) : (
          bi("Açıq seans", "Активный сеанс")
        ),
      ]}
      action={(r) =>
        r.current_browser || !r.can_manage
          ? null
          : {
              label: r.blocked
                ? bi("İcazə ver", "Разрешить")
                : bi("Girişi dayandır", "Заблокировать"),
              question:
                `${r.full_name} · #${r.id}\n` +
                (r.blocked
                  ? bi("Yenidən girişə icazə verilsin?", "Разрешить вход?")
                  : bi(
                      "Bu brauzerdə giriş dayandırılsın?",
                      "Заблокировать вход в этом браузере?",
                    )),
              data: { id: r.id, block: !r.blocked },
            }
      }
    />
  );
}
