import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { RefreshCw, Search } from "lucide-react";
import { Btn, Page } from "@/components/sb/ui";
import { apiBase } from "@/lib/format";
import { refreshScale } from "@/lib/live-updates";
import { bi } from "./admin-alerts";

type Action = {
  label: string;
  question: string;
  data: Record<string, unknown>;
};
export function AdminList<T extends { id: number }>({
  path,
  title,
  sub,
  labels,
  cells,
  action,
}: {
  path: "devices" | "bin";
  title: string;
  sub: string;
  labels: string[];
  cells: (r: T) => ReactNode[];
  action: (r: T) => Action | null;
}) {
  const qc = useQueryClient(),
    url = apiBase + "/ops/" + path;
  const [pending, setPending] = useState(false),
    [problem, setProblem] = useState(""),
    [search, setSearch] = useState("");
  const q = useQuery<T[]>({
    queryKey: [url],
    refetchInterval: 30000,
    retry: false,
    gcTime: 0,
    queryFn: async () => {
      const r = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) throw new Error();
      return r.json();
    },
  });
  const fail = bi(
    "Əməliyyat təsdiqlənmədi. Siyahını yeniləyin.",
    "Нет подтверждения. Обновите список.",
  );
  const submit = async (a: Action) => {
    if (pending || !window.confirm(a.question)) return;
    setPending(true);
    setProblem("");
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(a.data),
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) setProblem((await r.json()).error || fail);
      else if (path === "bin") void refreshScale(qc);
    } catch {
      setProblem(fail);
    } finally {
      await q.refetch();
      setPending(false);
    }
  };
  const term = search.trim().toLocaleLowerCase("az");
  const rows = (q.data ?? []).filter(
    (r) =>
      !term ||
      Object.values(r).join(" ").toLocaleLowerCase("az").includes(term),
  );
  return (
    <Page
      title={title}
      sub={sub}
      actions={
        <Btn disabled={q.isFetching} onClick={() => void q.refetch()}>
          <RefreshCw size={14} />
          {bi("Yenilə", "Обновить")}
        </Btn>
      }
    >
      <label className="mb-3 flex max-w-sm items-center gap-2 rounded-md border bg-white px-3 py-2 text-sm">
        <Search size={15} />
        <input
          className="w-full"
          type="search"
          placeholder={bi("Axtar", "Поиск")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      {(problem || q.isError) && (
        <p className="mb-3 text-sm text-red-700" role="alert">
          {problem || fail}
        </p>
      )}
      <div className="sb-card overflow-x-auto">
        <table className="w-full whitespace-nowrap text-left text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              {labels.map((l) => (
                <th key={l} className="px-4 py-3 font-medium">
                  {l}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const a = action(r);
              return (
                <tr key={r.id} className="border-t border-slate-100">
                  {cells(r).map((c, i) => (
                    <td key={i} className="px-4 py-3">
                      {c || "—"}
                    </td>
                  ))}
                  <td className="px-4 text-right">
                    {a && (
                      <Btn
                        disabled={pending || q.isError}
                        onClick={() => void submit(a)}
                      >
                        {a.label}
                      </Btn>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && !q.isError && (
          <div className="p-10 text-center text-sm text-slate-600">
            {q.isFetching
              ? bi("Yüklənir…", "Загрузка…")
              : bi("Məlumat yoxdur", "Нет данных")}
          </div>
        )}
      </div>
    </Page>
  );
}
