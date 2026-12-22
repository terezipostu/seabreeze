import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Btn } from "@/components/sb/ui";
import { useAuth } from "@/lib/auth";
import { apiBase, fmtNum } from "@/lib/format";

type Counts = {
  records: number;
  companies: number;
  projects: number;
  templates: number;
  vehicles: number;
};
type Report = {
  applied: boolean;
  check: string;
  catalog: Counts & { targets: (Counts & { target: string })[] };
  warehouse: {
    eligible: number;
    linked: number;
    missing: number;
    created: number;
    historical: number;
    historicalDateMismatch: number;
    unlinked: number;
    directionMismatch: number;
    cancelledCargo: number;
    dateFixable: number;
    datesFixed: number;
    earliest: string | null;
    latest: string | null;
  };
};

type GoodsReport = {
  source: number;
  linked: number;
  pending: number;
  planned: number;
  records: number;
  split: number;
  added: number;
  notesAdded?: number;
  already: number;
  skipped: number;
  skippedRows: number[];
  manual: number;
  check: string;
};

export function CatalogCheck() {
  const { session } = useAuth();
  return (
    <>
      {typeof window !== "undefined" && window.location.origin === "https://test.sbconstruction.az" &&
        session.user.role === "super_admin" && <GoodsCheck />}
      <CatalogReport />
    </>
  );
}

function GoodsCheck() {
  const qc = useQueryClient();
  const [packet, setPacket] = useState("");
  const [hidden, setHidden] = useState(false);
  const [report, setReport] = useState<GoodsReport | null>(null);
  const [applied, setApplied] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  function reset() {
    setPacket("");
    setHidden(false);
    setReport(null);
    setApplied(false);
    setError("");
  }

  async function readFile(file: File) {
    reset();
    setBusy("Fayl oxunur…");
    try {
      const text = (await file.text()).replace(/\s+/g, "");
      if (!text) throw new Error();
      setPacket(text);
      setHidden(true);
    } catch {
      setError("Paket oxunmadı. Mətn faylını yoxlayın.");
    } finally {
      setBusy("");
    }
  }

  async function run(apply: boolean) {
    if (busy || !packet || (apply && (!report?.check || applied || !report.records))) return;
    setHidden(true);
    setBusy(apply ? "Sınaq bazası yenilənir…" : "Mal sətirləri yoxlanılır…");
    setError("");
    setReport(null);
    setApplied(false);
    try {
      const response = await fetch(`${apiBase}/ops/goods-maintenance`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packet, apply, preview: apply ? report?.check : undefined }),
      });
      if (!response.ok) {
        setError(response.status === 409
          ? "Arxivdəki məlumatları yenidən yoxlayın. Dəyişiklik saxlanmadı."
          : response.status === 400 || response.status === 413
            ? "Paket qəbul edilmədi. Düzəliş paketini yoxlayın."
            : "Nəticə təsdiqlənmədi. Paketi yenidən yoxlayın.");
        return;
      }
      const data: GoodsReport = await response.json();
      if (!data.check || !Array.isArray(data.skippedRows) || !Number.isInteger(data.records)) throw new Error();
      setReport(data);
      setApplied(apply);
      if (apply) void qc.invalidateQueries();
    } catch {
      setError("Nəticə təsdiqlənmədi. Paketi yenidən yoxlayın.");
    } finally {
      setBusy("");
    }
  }

  return (
    <details className="sb-card p-4 mt-3 text-sm">
      <summary className="font-semibold cursor-pointer">Excel-də mal sətirlərinin düzəlişi · Sınaq</summary>
      <p className="my-3 text-slate-600">
        Paketdəki mal adlarını, miqdarları və vahidləri əvvəlcə yoxlayın.
        Düzəlişlər yalnız təsdiqdən sonra sınaq bazasına yazılır.
      </p>
      {!hidden ? (
        <div className="space-y-2">
          <label className="block font-medium" htmlFor="goods-packet">Düzəliş paketi</label>
          <textarea
            id="goods-packet"
            className="w-full rounded border px-3 py-2"
            placeholder="Paketin mətnini buraya yapışdırın"
            rows={3}
            wrap="off"
            spellCheck={false}
            autoComplete="off"
            disabled={!!busy}
            value={packet}
            onChange={(e) => {
              setPacket(e.target.value.replace(/\s+/g, ""));
              setError("");
            }}
          />
          <label className="flex flex-wrap items-center gap-2 text-slate-600">
            və ya paket faylını seçin
            <input
              className="max-w-full text-xs"
              type="file"
              accept=".txt,.b64,.base64,text/plain"
              disabled={!!busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void readFile(file);
              }}
            />
          </label>
        </div>
      ) : <p className="text-slate-600">Düzəliş paketi seçilib.</p>}
      <div className="my-3 flex flex-wrap items-center gap-2">
        <Btn disabled={!!busy || !packet} onClick={() => void run(false)}>
          {report || error ? "Paketi yenidən yoxla" : "Paketi yoxla"}
        </Btn>
        {hidden && <Btn disabled={!!busy} onClick={reset}>Başqa paket seç</Btn>}
        {busy && <span role="status">{busy}</span>}
      </div>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {report && (
        <div className="space-y-3">
          <div role="status" className="space-y-2">
            <p className="font-semibold">
              {applied
                ? `Sınaq bazasında ${fmtNum(report.records)} qeyd yeniləndi.`
                : report.records
                  ? `İlkin yoxlama · ${fmtNum(report.records)} qeyd yenilənəcək.`
                  : "Bu paket üzrə yenilənəcək qeyd yoxdur."}
            </p>
            <dl className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
              {([
                ["Excel sətirləri", report.source],
                ["Qeydlə əlaqəli sətirlər", report.linked],
                ["Gözləyən sətirlər", report.pending],
                ["Paketdəki sətirlər", report.planned],
                ["Artıq uyğun olanlar", report.already],
                ["Əllə yoxlanmalı", report.manual],
                ["Bir neçə mala ayrılan qeydlər", report.split],
                ["Əlavə mal sətirləri", report.added],
                ["Ötürülən sətirlər", report.skipped],
                ["Əlavə izahlar", report.notesAdded],
              ] as const).map(([key, value]) => value != null && (
                <div key={key} className="flex justify-between gap-3 border-b border-slate-100 py-1.5">
                  <dt className="text-slate-600">{key}</dt>
                  <dd className="font-medium tabular-nums">{fmtNum(value)}</dd>
                </div>
              ))}
            </dl>
          </div>
          {report.skippedRows.length > 0 && (
            <details className="text-amber-800">
              <summary className="cursor-pointer">Dəyişdirilməyən Excel sətirlərinin nömrələri</summary>
              <p className="mt-1 max-h-32 overflow-auto">{report.skippedRows.join(", ")}</p>
            </details>
          )}
          {!applied && report.records > 0 && (
            <Btn variant="primary" disabled={!!busy} onClick={() => void run(true)}>
              Mal düzəlişlərini sınaq bazasına tətbiq et
            </Btn>
          )}
        </div>
      )}
    </details>
  );
}

function CatalogReport() {
  const [list, setList] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const qc = useQueryClient();
  async function run(apply: boolean) {
    if (pending || (apply && (!report || report.applied))) return;
    setPending(true);
    setError("");
    try {
      const res = await fetch(`${apiBase}/ops/catalog-maintenance`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ list, apply, check: report?.check }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Yoxlama baş tutmadı.");
      setReport(data);
      if (apply) void qc.invalidateQueries();
    } catch (e) {
      setReport(null);
      setError(
        e instanceof Error
          ? e.message
          : "Nəticə təsdiqlənmədi. Əvvəlcə yenidən yoxlayın.",
      );
    } finally {
      setPending(false);
    }
  }
  const w = report?.warehouse;
  return (
    <details className="sb-card p-4 mt-3 text-sm">
      <summary className="font-semibold cursor-pointer">
        Adlar və Mərkəzi Anbar · Sınaq yoxlaması
      </summary>
      <p className="my-3 text-slate-600">
        Təsdiqlənmiş siyahını daxil edin. Hər sətrin ilk adı yekun yazılışdır.
        Yoxlama bazada dəyişiklik saxlamır.
      </p>
      <textarea
        aria-label="Birləşdirmə siyahısı"
        className="w-full rounded border px-3 py-2"
        rows={8}
        maxLength={2048}
        spellCheck={false}
        disabled={pending}
        value={list}
        onChange={(e) => {
          setList(e.target.value);
          setReport(null);
          setError("");
        }}
      />
      <div className="flex items-center gap-2 my-2">
        <Btn disabled={pending || !list.trim()} onClick={() => void run(false)}>
          Adları və yükləri yoxla
        </Btn>
        {report && !report.applied && (
          <Btn
            disabled={pending}
            variant="primary"
            onClick={() => void run(true)}
          >
            Sınaq bazasına tətbiq et
          </Btn>
        )}
        {pending && <span role="status">Yoxlanılır…</span>}
      </div>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {report && w && (
        <div role="status" className="space-y-2">
          <p className="font-semibold">
            {report.applied ? "Sınaq bazasında təsdiqləndi" : "İlkin yoxlama"} ·{" "}
            {fmtNum(report.catalog.records)} fərqli tərəzi qeydi
          </p>
          <div className="overflow-auto">
            <table className="sb-table w-full">
              <thead>
                <tr>
                  {[
                    "Yekun ad",
                    "Qeyd",
                    "Şirkət",
                    "Layihə",
                    "Şablon",
                    "Maşın sahibi",
                  ].map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.catalog.targets.map((t) => (
                  <tr key={t.target}>
                    <td>{t.target}</td>
                    {[
                      t.records,
                      t.companies,
                      t.projects,
                      t.templates,
                      t.vehicles,
                    ].map((n, i) => (
                      <td key={i}>{fmtNum(n)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Anbar üzrə {fmtNum(w.eligible)} qeyd · İdxaldan{" "}
            {fmtNum(w.historical)} · {w.earliest} – {w.latest}
          </p>
          <p>
            Bağlı {fmtNum(w.linked + w.created)} · Yeni {fmtNum(w.created)} ·
            Çatışmayan {fmtNum(w.missing - w.created)} · Tarixi düzəldilən{" "}
            {w.datesFixed}
          </p>
          <p>
            Əllə ayrılmış {w.unlinked} · İstiqamət fərqi {w.directionMismatch} ·
            Ləğv edilmiş yük {w.cancelledCargo} · Tarix fərqi{" "}
            {w.historicalDateMismatch - w.datesFixed}
          </p>
        </div>
      )}
    </details>
  );
}
