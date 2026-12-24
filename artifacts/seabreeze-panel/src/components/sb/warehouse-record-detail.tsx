import { columnLabels } from "./column-labels";
import { useAuth } from "@/lib/auth";
import { getLang } from "@/i18n";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { customFetch, type CargoRecord, type TripRecord } from "@workspace/api-client-react";
import { useLabels } from "@/lib/meta";
import { fmtDT, fmtD, fmtKg } from "@/lib/format";
import { liveInterval } from "@/lib/live-updates";
import { t } from "@/i18n";
import { ErrorState, SkeletonRows } from "./ui";

type Detail = Pick<TripRecord, "id" | "operationType" | "status" | "direction" | "entryAt" | "exitAt" |
  "operationDate" | "createdByName" | "plateNumber" | "vehicleMake" | "driverName" | "senderCompanyName" |
  "receiverCompanyName" | "projectName" | "extraProjects" | "documentNo" | "receiptNo" | "originalReceiptNo" |
  "order1cNo" | "receivedBy" | "note"> & {
    lines: Pick<TripRecord["lines"][number],"id" | "productName" | "quantity" | "unit" | "unitText" | "documentWeightKg">[];
  };

export function WarehouseRecordDetail({ cargoId, records, initialId }: { cargoId: number; records: CargoRecord[]; initialId?: number }) {
  const [selected, select] = useState(initialId ?? records[0].recordId);
  const linked = records.find(r => r.recordId === selected) ?? records[0];
  const id = linked.recordId;
  const L = useLabels();
  const q = useQuery({
    queryKey: ["/api/cargo", cargoId, "records", id],
    queryFn: ({ signal }) => customFetch<Detail>(`/api/cargo/${cargoId}/records/${id}`, { signal }),
    retry: false, staleTime: 0, gcTime: 0, refetchInterval: liveInterval(30000),
  });
  const r = q.data;
  function field(label: string, value: ReactNode) {
    return <div className="min-w-0"><dt className="text-xs text-slate-500">{label}</dt>
      <dd className="break-words font-medium text-slate-900">{value == null || value === "" ? "—" : value}</dd></div>;
  }
  return <section data-testid="warehouse-record-detail" className="space-y-3 text-sm">
    <div className="flex flex-wrap gap-2">
      {records.map(l => <button type="button" key={l.recordId} aria-pressed={l.recordId === id}
        onClick={() => select(l.recordId)}
        className="rounded-md border px-3 py-1.5 font-semibold aria-pressed:border-blue-600 aria-pressed:bg-blue-50 aria-pressed:text-blue-800">
        {t("wh.card.record", { id: l.recordId })} · {l.plateNumber || "—"}
      </button>)}
    </div>
    {q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : !r || r.id !== id ? <SkeletonRows rows={4} /> :
      <div className="space-y-3">
        <dl className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-3">
          {field(t("rec.type"), L.op(r.operationType))}
          {field(t("rec.direction"), L.dir(r.direction))}
          {field(t("common.status"), L.status(r.status))}
          {field(t("wh.overview.date"), fmtD(r.operationDate))}
          {field(t("rec.entryAt"), fmtDT(r.entryAt))}
          {field(t("rec.exitAt"), fmtDT(r.exitAt))}
          {field(t("rec.plate"), r.plateNumber)}
          {field(t("rec.make"), r.vehicleMake)}
          {field(t("rec.driver"), r.driverName)}
          {field(t("rec.sender"), r.senderCompanyName)}
          {field(t("rec.receiver"), r.receiverCompanyName)}
          {field(t("rec.project"), [r.projectName, ...(r.extraProjects ?? []).map(p => p.name)].filter(Boolean).join(" · "))}
          {field(t("rec.receiptNo"), [r.receiptNo, r.originalReceiptNo].filter((s,i,a) => s && a.indexOf(s) === i).join(" / "))}
          {field(t("rec.documentNo"), r.documentNo)}
          {field(t("rec.operator"), r.createdByName)}
          {r.order1cNo && field("1C", r.order1cNo)}
          {r.receivedBy && field(t("rec.receivedBy"), r.receivedBy)}
        </dl>
        <dl className="grid grid-cols-2 gap-2 rounded-lg bg-blue-50 p-3 sm:grid-cols-4">
          {field(t("rec.gross"), fmtKg(linked.grossKg))}
          {field(t("rec.tare"), fmtKg(linked.tareKg))}
          {field(t("rec.net"), fmtKg(linked.netKg))}
          {field(t("rec.docWeight"), fmtKg(linked.documentWeightKg))}
        </dl>
        <div className="overflow-auto rounded-lg border">
          <table className="sb-stacked w-full text-left text-xs" style={columnLabels([t("rec.product"), t("rec.quantity"), t("rec.unit"), t("rec.docWeight")])}>
            <thead className="bg-slate-50 text-slate-600"><tr>
              <th className="p-2">{t("rec.product")}</th><th className="p-2 text-right">{t("rec.quantity")}</th>
              <th className="p-2">{t("rec.unit")}</th><th className="p-2 text-right">{t("rec.docWeight")}</th>
            </tr></thead>
            <tbody>{r.lines.map(line => <tr key={line.id} className="border-t">
              <td className="p-2 [overflow-wrap:anywhere]">{line.productName || "—"}</td>
              <td className="p-2 text-right tabular-nums">{line.quantity ?? "—"}</td>
              <td className="p-2">{line.unitText || (line.unit ? L.unit(line.unit) : "—")}</td>
              <td className="p-2 text-right">{fmtKg(line.documentWeightKg)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {r.note && <div className="whitespace-pre-wrap break-words rounded-lg border p-3"><b>{t("rec.note")}</b><br/>{r.note}</div>}
      </div>}
  </section>;
}

type DispatchItem = {
  name: string; quantity: number | null; unit: string | null; unitText: string | null;
  note: string | null; review: string | null;
};

export function WarehouseDispatchDetail({ id }: { id: number }) {
  const L = useLabels();
  const ru = getLang() === "ru";
  const q = useQuery({
    queryKey: ["/api/cargo", id, "dispatch-items"],
    queryFn: ({ signal }) => customFetch<DispatchItem[]>(`/api/cargo/${id}/dispatch-items`, { signal }),
    retry: false, gcTime: 0,
  });
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  if (!q.data) return <SkeletonRows rows={2} />;
  return <div className="mt-3 overflow-auto rounded-lg border" data-testid="wh-dispatch-items">
    <table className="sb-stacked w-full text-left text-sm" style={columnLabels([t("rec.product"), t("rec.quantity"), t("rec.unit"), t("rec.note")])}>
      <caption className="p-2 text-left font-semibold">{ru ? "По акту" : "Akt üzrə"}</caption>
      <thead className="bg-slate-50 text-xs"><tr>
        <th className="p-2">{t("rec.product")}</th><th className="p-2 text-right">{t("rec.quantity")}</th>
        <th className="p-2">{t("rec.unit")}</th><th className="p-2">{t("rec.note")}</th>
      </tr></thead>
      <tbody>{q.data.map((line, i) => <tr key={i} className="border-t">
        <td className="p-2 [overflow-wrap:anywhere]">{line.name}</td>
        <td className="p-2 text-right">{line.quantity ?? "—"}</td>
        <td className="p-2">{line.unitText || (line.unit ? L.unit(line.unit) : "—")}</td>
        <td className="whitespace-pre-wrap p-2">{line.note}{line.review && <div className="text-amber-800">{ru ? "Требует проверки" : "Dəqiqləşdirilməlidir"}</div>}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

type RepairReport = {
  summary: { recordsChanged: number; botChanged: number; cargoChanged: number; goodsChanged: number;
    goodsAdded: number; goodsExamined: number; totalsPreserved: number; review: number };
  corrected: { cargoId: number; recordId: number }[];
  reviews: { cargoId?:number | null; kind: "cargo" | "line"; id: number; recordId?: number; reason: string }[];
};

export function WarehouseRepairReport({ onOpen }: { onOpen: (id:number, recordId?: number) => void }) {
  const { session } = useAuth();
  const ru = getLang() === "ru";
  const [opened, toggle] = useState(false);
  const [count, more] = useState(20);
  const [show, showMore] = useState(20);
  const allowed = ["admin", "super_admin"].includes(session.user.role);
  const q = useQuery({
    queryKey: ["/api/cargo/repair/report", session.user.id],
    queryFn: ({ signal }) => customFetch<RepairReport | null>("/api/cargo/repair/report", { signal }),
    enabled: allowed && opened, retry: false, gcTime: 0,
  });
  if (!allowed) return null;
  const s = q.data?.summary;
  return <details className="mb-3 rounded-lg border bg-white px-4 py-2.5 text-sm" onToggle={e => toggle(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold text-blue-800">{ru ? "Результат проверки актов и товаров" : "Akt və mal yoxlamasının nəticəsi"}</summary>
    {opened && (q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : q.isLoading ? <SkeletonRows rows={2} /> : s ? <>
      <p className="mt-3">{ru ? "Выход · Записи" : "Çıxışa dəyişən qeydlər"} {s.recordsChanged} · {ru ? "Заявки" : "Müraciətlər"} {s.botChanged} · {ru ? "Грузы" : "Yüklər"} {s.cargoChanged}</p>
      <p className="mt-1">{ru ? "Проверено строк" : "Yoxlanmış mal sətirləri"} {s.goodsExamined} · {ru ? "Исправлено" : "Düzəldilib"} {s.goodsChanged} · {ru ? "Добавлено" : "Əlavə edilib"} {s.goodsAdded} · {ru ? "Сохранено итогов" : "Ümumi miqdarı saxlanıb"} {s.totalsPreserved}</p>
      {!!q.data?.corrected?.length && <div className="mt-3">
        <p className="font-semibold">{ru ? "Записи с исправленными товарами" : "Mal sətirləri düzəldilmiş qeydlər"} · {q.data.corrected.length}</p>
        <div className="mt-1 flex flex-wrap gap-1.5">{q.data.corrected.slice(0,count).map(item =>
          <button type="button" key={item.recordId} className="rounded border border-blue-200 px-2 py-1 text-blue-800 hover:bg-blue-50"
            onClick={() => onOpen(item.cargoId,item.recordId)}>{t("wh.card.record",{ id:item.recordId })}</button>)}
          {q.data.corrected.length > count && <button type="button" onClick={() => more(count+50)} className="text-blue-700 underline">{ru ? "Показать ещё" : "Daha çox göstər"}</button>}
        </div>
      </div>}
      <p className="my-2 font-semibold">{ru ? "При переносе отмечено для проверки" : "Yeniləmə zamanı yoxlama üçün ayrılıb"} · {s.review}</p>
      <ul className="max-h-52 overflow-auto">{q.data!.reviews.slice(0,show).map(item => {
        const text = item.kind === "cargo" ? (ru ? "Разные направления" : "Müxtəlif istiqamətlər") :
          item.reason === "source_unit" ? (ru ? "Уточните единицу измерения" : "Ölçü vahidini dəqiqləşdirin") :
          item.reason === "missing_unit" ? (ru ? "Единица не указана" : "Mənbədə vahid göstərilməyib") :
          item.reason === "unnamed_amount" ? (ru ? "Количество без наименования" : "Miqdarın hansı mala aid olduğu bilinmir") :
          item.reason === "number_format" ? (ru ? "Уточните формат числа" : "Rəqəmin yazılışını dəqiqləşdirin") :
          item.reason === "changed_source" ? (ru ? "Исходные данные изменились" : "İlkin məlumat dəyişib") :
          item.reason === "specification" ? (ru ? "Проверьте описание товара" : "Malın təsvirini dəqiqləşdirin") :
          item.reason === "line_weight" ? (ru ? "Общий вес" : "Ortaq çəki") :
          item.reason.includes("conflict") ? (ru ? "Расхождение количества" : "Miqdar uyğunsuzluğu") :
          (ru ? "Уточните товар и количество" : "Malı və miqdarı dəqiqləşdirin");
        return <li key={item.kind+item.id} className="border-t py-1.5">
          {item.kind === "cargo" ? <button type="button" className="font-medium text-blue-700 underline" onClick={() => onOpen(item.id)}>
            {ru ? "Груз" : "Yük"} #{item.id}</button> :
            <button type="button" className="font-medium text-blue-700 underline disabled:text-slate-600 disabled:no-underline"
              disabled={!item.cargoId} onClick={() => item.cargoId && onOpen(item.cargoId,item.recordId)}>
              {t("wh.card.record",{ id: item.recordId! })} · {ru ? "строка" : "sətir"} #{item.id}</button>}
          {" · "}{text}
        </li>;
      })}</ul>
      {s.review > show && <button type="button" className="text-blue-700 underline" onClick={() => showMore(show + 50)}>{ru ? "Показать ещё" : "Daha çox göstər"}</button>}
    </> : <p>{ru ? "Нет данных" : "Məlumat yoxdur"}</p>)}
  </details>;
}
