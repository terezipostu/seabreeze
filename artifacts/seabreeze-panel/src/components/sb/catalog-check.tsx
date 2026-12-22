import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Btn } from "@/components/sb/ui";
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

export function CatalogCheck() {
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
