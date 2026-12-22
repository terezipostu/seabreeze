import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { getLang } from "@/i18n";
import { apiBase } from "@/lib/format";

export const bi = (az: string, ru: string) => (getLang() === "ru" ? ru : az);
export type Health = {
  at: number;
  live: boolean;
  cpu: number | null;
  ram: number;
  total: number;
  free: number | null;
  size: number | null;
  dbMs: number;
  ssl: number | null;
  bot: boolean | null;
  backup: number | null;
  syncAt: number | null;
  sync: boolean | null;
};
async function probe(path: string, method = "GET") {
  try {
    return await fetch(path, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(8500),
      redirect: "error",
    });
  } catch {
    return null;
  }
}
async function read() {
  const start = performance.now();
  const speed = probe(apiBase + "/healthz").then(async (r) => {
    if (!r?.ok) return null;
    const ok = await r.json().then(
      (v) => v.status === "ok",
      () => false,
    );
    return ok ? Math.round(performance.now() - start) : null;
  });
  const [api, page, stats] = await Promise.all([
    speed,
    probe(import.meta.env.BASE_URL, "HEAD"),
    probe(apiBase + "/ops/health"),
  ]);
  const health: Health | null = stats?.ok
    ? await stats.json().catch(() => null)
    : null;
  const problems: string[] = [];
  if (!page?.ok || !page.headers.get("Content-Type")?.includes("text/html"))
    problems.push(bi("Panelə bağlantı yoxdur", "Панель недоступна"));
  if (api === null) problems.push(bi("API cavab vermir", "API не отвечает"));
  if (!health && api !== null)
    problems.push(
      stats?.status === 401 || stats?.status === 403
        ? bi("Girişi yeniləyin", "Войдите заново")
        : bi("Baza və monitorla əlaqəni yoxlayın", "Проверьте БД и мониторинг"),
    );
  if (health?.bot === false)
    problems.push(bi("WhatsApp API cavab vermir", "WhatsApp API не отвечает"));
  if (health?.sync === false)
    problems.push(
      bi(
        "Daşınma sinxronizasiyasını yoxlayın",
        "Проверьте синхронизацию перевозок",
      ),
    );
  if (
    health?.live &&
    (!health.backup || health.at - health.backup > 36 * 3600000)
  )
    problems.push(
      bi(
        "Son 36 saatın nüsxəsi təsdiqlənmir",
        "Нет подтверждения копии за 36 часов",
      ),
    );
  if (health?.ssl && health.ssl - health.at < 7 * 86400000)
    problems.push(bi("SSL sertifikatını yeniləyin", "Обновите сертификат SSL"));
  return { api, health, problems };
}
export function useHealth() {
  return useQuery({
    queryKey: ["admin-monitor", getLang()],
    queryFn: read,
    retry: false,
    networkMode: "always",
    staleTime: 10000,
    refetchInterval: 30000,
    refetchIntervalInBackground: true,
    gcTime: 0,
  });
}
export function AdminAlerts() {
  const { data } = useHealth();
  const message = data?.problems.join(" · ");
  return message ? <Alert key={message} message={message} /> : null;
}
function Alert({ message }: { message: string }) {
  const [closed, setClosed] = useState(false);
  if (closed) return null;
  return (
    <aside
      role="alert"
      className="fixed inset-x-3 top-3 z-[9999] mx-auto flex max-w-2xl items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-950 shadow-lg"
    >
      <AlertTriangle className="shrink-0" size={18} />
      <span className="flex-1">{message}</span>
      <button
        type="button"
        className="p-1"
        aria-label={bi("Bağla", "Закрыть")}
        onClick={() => setClosed(true)}
      >
        <X size={16} />
      </button>
    </aside>
  );
}
