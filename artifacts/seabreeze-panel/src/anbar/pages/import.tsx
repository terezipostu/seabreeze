import { useRef, useState } from "react";
import { FileSpreadsheet, FileUp } from "lucide-react";
import { apiBase } from "@/lib/format";
import { getLang, t } from "@/i18n";
import { Btn, FormError, Page, Pill, btnClass } from "@/components/sb/ui";

type Row = { row: number; status: "accepted" | "duplicate" | "error"; reason: string | null; number: number | null };
type Result = {
  mode: "check" | "import"; totalRows: number; accepted: number; duplicates: number; errors: number;
  columns: { header: string; field: string | null }[]; rows: Row[]; numbers: number[];
};

/** Excel import of cargo into Mərkəzi Anbar: «Yoxla» judges the file and stores nothing, «İdxal et» stores the accepted rows. */
export default function WarehouseImport() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const run = async (mode: "check" | "import") => {
    if (!file || busy) return;
    setBusy(true); setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch(`${apiBase}/cargo/import?mode=${mode}`, { method: "POST", body: form, credentials: "include", headers: { "X-Language": getLang() } });
      const json = await response.json().catch(() => null) as (Result & { error?: string }) | null;
      if (!response.ok || !json) { setError(json?.error ?? t("wh.import.failed")); setResult(null); return; }
      setResult(json);
      if (mode === "import") { setFile(null); if (input.current) input.current.value = ""; }
    } catch {
      setError(t("wh.import.failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page
      title={t("wh.nav.import")}
      sub={t("wh.import.sub")}
      actions={<a href={`${apiBase}/cargo/import/template`} className={btnClass("default")} data-testid="link-import-template"><FileSpreadsheet size={13} />{t("wh.import.template")}</a>}
    >
      <section className="sb-card space-y-3 p-4">
        <input
          ref={input} type="file" accept=".xlsx" data-testid="input-import-file"
          onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); setError(null); }}
          className="block w-full text-[13px]"
        />
        <div className="flex flex-wrap gap-2">
          <Btn disabled={!file || busy} onClick={() => void run("check")} testId="button-import-check">{t("wh.import.check")}</Btn>
          <Btn variant="primary" disabled={!file || busy || (result?.mode === "check" && result.accepted === 0)} onClick={() => void run("import")} testId="button-import-run"><FileUp size={13} />{t("wh.import.run")}</Btn>
        </div>
        <FormError message={error} />
      </section>
      {result && (
        <section className="sb-card mt-3 space-y-3 p-4" data-testid="import-result">
          <div className="text-[13.5px] font-semibold" data-testid="text-import-summary">
            {t(result.mode === "import" ? "wh.import.doneSummary" : "wh.import.checkSummary", { total: result.totalRows, accepted: result.accepted, duplicates: result.duplicates, errors: result.errors })}
          </div>
          {result.mode === "import" && result.numbers.length > 0 && <div className="text-[12.5px] text-[#60758e]" data-testid="text-import-numbers">{t("wh.import.numbers", { list: result.numbers.slice(0, 30).join(", ") + (result.numbers.length > 30 ? "…" : "") })}</div>}
          <div className="text-[12px] text-[#60758e]">{t("wh.import.columns")}: {result.columns.map((c) => `${c.header} → ${c.field ?? "—"}`).join(" · ")}</div>
          {result.rows.some((r) => r.status !== "accepted") && (
            <div className="overflow-x-auto">
              <table className="sb-table w-full" data-testid="table-import-problems">
                <thead><tr><th className="px-3 py-2">{t("wh.import.row")}</th><th className="px-3 py-2">{t("wh.import.status")}</th><th className="px-3 py-2">{t("wh.import.reason")}</th></tr></thead>
                <tbody>
                  {result.rows.filter((r) => r.status !== "accepted").map((r) => (
                    <tr key={r.row}>
                      <td className="px-3 py-2 font-bold">{r.row}</td>
                      <td className="px-3 py-2"><Pill tone={r.status === "duplicate" ? "pending_check" : "rejected"}>{t(r.status === "duplicate" ? "wh.import.duplicate" : "wh.import.error")}</Pill></td>
                      <td className="px-3 py-2">{r.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </Page>
  );
}
