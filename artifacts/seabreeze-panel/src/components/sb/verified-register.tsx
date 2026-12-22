import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileSpreadsheet } from "lucide-react";
import { customFetch } from "@workspace/api-client-react";
import { getLang } from "@/i18n";
import { apiErrorMessage, fmtNum } from "@/lib/format";
import { matchesExpandedWarehouse, matchesOriginalRegister, originalWarehouseTotal, type RegisterCounts } from "@/lib/register-check";
import { Btn } from "./ui";

type Summary = {
  status: "absent" | "mapping" | "uploaded" | "validated" | "running" | "failed" | "done";
  expected: number;
  preparing: boolean;
  progress?: number;
  id?: number;
  counts?: RegisterCounts;
};

const path = "/api/imports/verified-register";

function RegisterSummary({ data }: { data: Summary }) {
  const ru = getLang() === "ru";
  const L = (az: string, rus: string) => (ru ? rus : az);
  const status = {
    absent: L("Sınaq bazasında bu fayl üzrə idxal yoxdur.", "Этот файл ещё не загружен в тестовую базу."),
    mapping: L("İdxal ayarları uyğun gəlmir. İdxal sessiyasını yoxlayın.", "Проверьте настройки импорта этого файла."),
    uploaded: L("Fayl yüklənib. İdxal tamamlanmayıb.", "Файл загружен. Импорт не завершён."),
    validated: L("Fayl yoxlanıb. İdxal tamamlanmayıb.", "Файл проверен. Импорт не завершён."),
    running: L("İdxal gedir", "Идёт импорт") + " · " + (data.progress ?? 0) + "%",
    failed: L("İdxal dayandı. İdxal sessiyasını yoxlayın.", "Импорт прерван. Проверьте сеанс импорта."),
    done: L("İdxalın nəticəsi", "Результат импорта"),
  };
  if (data.preparing) return <p>{L("Excel faylı yoxlanılır…", "Проверка файла Excel…")}</p>;
  const c = data.counts;
  if (!c) return <p>{status[data.status]}</p>;
  const matches = matchesOriginalRegister(data.expected, c);
  const expanded = matchesExpandedWarehouse(data.expected, c);
  const metrics = [
    [L("Excel sətirləri", "Строки Excel"), fmtNum(c.source) + " / " + fmtNum(data.expected)],
    [L("Fərqli sətir nömrələri", "Уникальные номера строк"), fmtNum(c.uniqueRows)],
    [L("Sətirlə bağlı unikal qeydlər", "Уникальные связанные записи"), fmtNum(c.linked)],
    [L("Əməliyyat növü təyin edilməyib", "Тип операции не определён"), fmtNum(c.unassigned)],
    [L("Növ xanası boş olub", "Тип не указан в файле"), fmtNum(c.unassignedBlank)],
    [L("Növ yazılıb, uyğunluq tapılmayıb", "Указанный тип не распознан"), fmtNum(c.unassignedOther)],
    [L("Tarix yoxdur", "Без даты"), fmtNum(c.undated)],
    [L("Ləğv olunub", "Отменено"), fmtNum(c.cancelled)],
    [L("Skyline və eyni layihənin digər yazılışları", "Skyline со всеми вариантами написания"), fmtNum(c.skyline)],
    [L("Mərkəzi Anbar · ilkin yoxlama", "Центральный склад · исходная проверка"), fmtNum(originalWarehouseTotal)],
    [
      L("Mərkəzi Anbar · hazırda bağlı / gözlənilən", "Центральный склад · сейчас связано / ожидается"),
      fmtNum(c.warehouseLinked) + " / " + fmtNum(c.warehouseExpected),
    ],
    [L("Anbar bağlantısı yoxdur", "Нет связи со складом"), fmtNum(c.warehouseMissing)],
    [L("Anbar istiqaməti fərqlidir", "Направление не совпадает"), fmtNum(c.warehouseWrong)],
    [L("Digər anbar bağlantıları", "Другие связи со складом"), fmtNum(c.warehouseOther)],
  ];
  return (
    <div data-testid="verified-register-result">
      <p className="font-semibold">
        {status.done}
        {c.firstDate && c.lastDate ? " · " + c.firstDate + " – " + c.lastDate : ""}
      </p>
      <dl className="mt-2 grid gap-x-5 gap-y-1 md:grid-cols-2">
        {metrics.map(([label, value]) => (
          <div className="flex justify-between gap-3 border-b border-blue-100 py-1" key={label}>
            <dt>{label}</dt>
            <dd className="whitespace-nowrap font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs">
        {L(
          "Yalnız bu fayla bağlı qeydlər yoxlanılıb. Skyline və anbar saylarına ləğv edilmiş qeydlər daxil deyil.",
          "Проверены только записи этого файла. Отменённые записи исключены из подсчётов Skyline и склада.",
        )}
      </p>
      {matches ? (
        <p className="mt-1 font-medium text-emerald-800">
          {L("Saylar və tarixlər orijinal Excel hesabatına uyğundur.", "Количество и даты совпадают с исходным отчётом Excel.")}
        </p>
      ) : expanded ? (
        <p className="mt-1 font-medium text-emerald-800">
          {L("İlkin yoxlamadan sonra əlavə anbar bağlantılarının sayı", "Дополнительные связи со складом после исходной проверки")}
          {" · "}{fmtNum(c.warehouseLinked - originalWarehouseTotal)}.
          {" "}{L("Hazırkı anbar bağlantılarının sayı və istiqamətləri uyğundur.", "Текущее количество связей и направления совпадают.")}
        </p>
      ) : (
        <p className="mt-1 font-medium text-amber-900">
          {L("Orijinal hesabatla fərq var. İdxalı və sonrakı düzəlişləri yoxlayın.", "Есть расхождения с исходным отчётом. Проверьте импорт и последующие изменения.")}
        </p>
      )}
      {c.unassigned > 0 && (
        <p className="mt-1 text-amber-900">
          {L(
            "Növü müəyyən edilməyən qeydlərin əsli saxlanılıb. Növləri sənədlər üzrə dəqiqləşdirin.",
            "Исходные строки без определённого типа сохранены. Сверьте типы с документами.",
          )}
        </p>
      )}
    </div>
  );
}

export function VerifiedRegister({ onOpen }: { onOpen: (id: number) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const ru = getLang() === "ru";
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const audit = useQuery({
    queryKey: [path],
    queryFn: ({ signal }) => customFetch<Summary>(path, { signal, responseType: "json", cache: "no-store" }),
    refetchInterval: (q) =>
      !q.state.error && (q.state.data?.preparing || q.state.data?.status === "running") ? 8000 : false,
    refetchOnWindowFocus: true,
    gcTime: 0,
    retry: false,
  });
  const data = audit.isError ? undefined : audit.data;
  const working = busy || data?.preparing || data?.status === "running" || audit.isPending;
  async function start() {
    if (!file || working || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const data = new FormData();
      data.append("file", file);
      const job = await customFetch<{ id: number }>(path, {
        method: "POST",
        body: data,
        responseType: "json",
      });
      setFile(null);
      if (input.current) input.current.value = "";
      onOpen(job.id);
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      lock.current = false;
      setBusy(false);
      void audit.refetch();
    }
  }
  return (
    <section className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-4" data-writing-skip="true">
      <h2 className="flex items-center gap-2 font-semibold text-blue-950">
        <FileSpreadsheet size={18} />
        {ru ? "Весовой пост · 1 января — 19 декабря 2026" : "Tərəzi postu · 1 yanvar – 19 dekabr 2026"}
      </h2>
      <div className="mt-2 mb-3 rounded-lg border border-blue-100 bg-white p-3 text-sm text-slate-800">
        <div role="status">
          {audit.isError ? (
            ru ? (
              "Не удалось проверить результат."
            ) : (
              "Nəticəni yoxlamaq mümkün olmadı."
            )
          ) : data ? (
            <RegisterSummary data={data} />
          ) : ru ? (
            "Проверка…"
          ) : (
            "Yoxlanılır…"
          )}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Btn
            onClick={() => void audit.refetch()}
            disabled={busy || audit.isFetching}
            testId="check-verified-register"
          >
            {ru ? "Обновить результат" : "Nəticəni yenilə"}
          </Btn>
          {data?.id && <Btn onClick={() => onOpen(data.id!)}>{ru ? "Открыть импорт" : "İdxalı aç"}</Btn>}
        </div>
      </div>
      {data && !data.preparing && ["absent", "failed", "uploaded", "validated"].includes(data.status) && (
        <>
          <p className="mt-1 mb-3 text-sm text-slate-700">
            {ru
              ? "Выберите исходный файл Excel. Система проверит 102 206 строк и перенесёт их только в тестовую базу. Повторная загрузка откроет тот же импорт."
              : "Orijinal Excel faylını seçin. Sistem 102 206 sətri yoxlayıb yalnız sınaq bazasına köçürəcək. Faylı yenidən seçsəniz, əvvəlki idxal açılacaq."}
          </p>
          <div className="flex flex-wrap gap-3 items-center">
            <input
              type="file"
              accept=".xlsx"
              ref={input}
              disabled={working}
              aria-label={ru ? "Отчёт Excel" : "Excel hesabatı"}
              className="max-w-full text-sm file:mr-2 file:rounded-md file:border file:border-blue-200 file:bg-white file:p-2"
              onChange={(e) => {
                setFile(e.currentTarget.files?.[0] ?? null);
                setError("");
              }}
            />
            <Btn
              variant="primary"
              disabled={!file || working}
              onClick={() => void start()}
              testId="start-verified-register"
            >
              {busy ? (ru ? "Проверка…" : "Yoxlanılır…") : ru ? "Загрузить в тестовую базу" : "Sınaq bazasına yüklə"}
            </Btn>
          </div>
        </>
      )}
      {busy && (
        <p role="status" className="mt-2 text-sm">
          {ru ? "Дождитесь открытия окна импорта." : "İdxal pəncərəsi açılanadək gözləyin."}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-800">
          {error}
        </p>
      )}
    </section>
  );
}
