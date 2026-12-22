import { AdminList } from "@/components/sb/admin-list";
import { bi } from "@/components/sb/admin-alerts";
import { fmtDT } from "@/lib/format";
type Row = {
  id: number;
  version: number;
  plate_number: string;
  project_name: string;
  removed_at: string;
  expires_at: string;
  full_name: string;
};
export default function Recycle() {
  return (
    <AdminList<Row>
      path="bin"
      title={bi("Səbət", "Корзина")}
      sub={bi(
        "Super Admin silinən qeydi 30 gün ərzində əvvəlki statusu ilə bərpa edə bilər.",
        "Суперадминистратор может восстановить прежний статус записи в течение 30 дней.",
      )}
      labels={[
        "№",
        bi("NV nömrəsi", "Госномер"),
        bi("Layihə", "Проект"),
        bi("Silən", "Удалил"),
        bi("Silinib", "Удалено"),
        bi("Bərpa müddətinin sonu", "Восстановить до"),
      ]}
      cells={(r) => [
        r.id,
        r.plate_number,
        r.project_name,
        r.full_name,
        fmtDT(r.removed_at),
        fmtDT(r.expires_at),
      ]}
      action={(r) => ({
        label: bi("Bərpa et", "Восстановить"),
        question: bi(
          `№${r.id} qeydi bərpa edilsin?`,
          `Восстановить запись №${r.id}?`,
        ),
        data: { id: r.id, version: r.version },
      })}
    />
  );
}
