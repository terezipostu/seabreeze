import { useRef, useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import { customFetch } from "@workspace/api-client-react";
import { getLang } from "@/i18n";
import { apiErrorMessage } from "@/lib/format";
import { Btn } from "./ui";

export function VerifiedRegister({ onOpen }: { onOpen: (id: number) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const ru = getLang() === "ru";
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  async function start() {
    if (!file || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const data = new FormData();
      data.append("file", file);
      const job = await customFetch<{ id: number }>("/api/imports/verified-register", {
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
    }
  }
  return (
    <section className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-4" data-writing-skip="true">
      <h2 className="flex items-center gap-2 font-semibold text-blue-950">
        <FileSpreadsheet size={18} />
        {ru ? "Весовой пост · 1 января — 19 декабря 2026" : "Tərəzi postu · 1 yanvar – 19 dekabr 2026"}
      </h2>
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
          disabled={busy}
          aria-label={ru ? "Отчёт Excel" : "Excel hesabatı"}
          className="max-w-full text-sm file:mr-2 file:rounded-md file:border file:border-blue-200 file:bg-white file:p-2"
          onChange={(e) => {
            setFile(e.currentTarget.files?.[0] ?? null);
            setError("");
          }}
        />
        <Btn
          variant="primary"
          disabled={!file || busy}
          onClick={() => void start()}
          testId="start-verified-register"
        >
          {busy ? (ru ? "Проверка…" : "Yoxlanılır…") : ru ? "Загрузить в тестовую базу" : "Sınaq bazasına yüklə"}
        </Btn>
      </div>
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
