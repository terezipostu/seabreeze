import { useState, useEffect } from "react";
import { getLang } from "@/i18n";
import { Btn, EmptyState, Pill } from "@/components/sb/ui";

export const L = (az: string, ru: string) => (getLang() === "ru" ? ru : az);
export const dateLabel = (day: string) => day.split("-").reverse().join(".");
export function localTime(iso: string) {
  return new Date(iso).toLocaleString(L("az-AZ", "ru-RU"), {
    timeZone: "Asia/Baku",
    dateStyle: "short",
    timeStyle: "short",
  });
}
export function bakuDay(days = 0) {
  return new Date(Date.now() + 3600000 * (4 + days * 24))
    .toISOString()
    .slice(0, 10);
}
export class PortalError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
// Separate from the panel's cached data and offline queue.
export async function portal<T>(
  route: string,
  account?: number,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/contractors" + route, {
    method: body ? "POST" : "GET",
    headers: {
      "X-Language": getLang(),
      ...(account ? { "X-Portal-Account": String(account) } : {}),
      ...(body
        ? { "Content-Type": "application/json", "X-Portal-Request": "1" }
        : {}),
    },
    cache: "no-store",
    credentials: "same-origin",
    signal,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 401 && account) window.location.replace("/podratci");
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new PortalError(
      data?.error ?? L("Əlaqə alınmadı", "Нет связи"),
      response.status,
    );
  return data as T;
}
export function useRead<T>(route: string, account?: number) {
  const [seq, change] = useState(0),
    key = [route, account, seq].join(":");
  const [result, set] = useState<{ key: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!route) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        portal<T>(route, account, undefined, controller.signal)
          .then((data) => {
            if (!controller.signal.aborted) set({ key, data });
          })
          .catch((error) => {
            if (!controller.signal.aborted) set({ key, error: message(error) });
          });
      },
      route.includes("q=") ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [route, account, key]);
  const current = result?.key === key ? result : undefined;
  return {
    data: current?.data,
    error: current?.error,
    loading: !!route && !current,
    refresh: () => change((v) => v + 1),
  };
}
export const message = (e: unknown) =>
  e instanceof PortalError
    ? e.message
    : L("Bağlantını yoxlayın", "Проверьте соединение");
export function Notice({
  loading,
  error,
  success,
}: {
  loading?: boolean;
  error?: string;
  success?: string;
}) {
  if (error)
    return (
      <p role="alert" className="mx-4 my-2 text-sm text-red-700">
        {error}
      </p>
    );
  if (!success && !loading) return null;
  return (
    <p role="status" className="mx-4 my-2 text-sm text-emerald-700">
      {success || L("Yüklənir…", "Загрузка…")}
    </p>
  );
}

export type Booking = {
  id: number;
  day: string;
  time: string;
  plate: string;
  material: string;
  status: "planned" | "arrived" | "cancelled";
  company?: string;
};
export type List<T> = { rows: T[]; more?: boolean };
export function BookingRows({
  rows,
  refresh,
  account,
}: {
  rows: Booking[];
  refresh: () => void;
  account?: number;
}) {
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  async function update(b: Booking, status: "arrived" | "cancelled") {
    if (
      pending ||
      !window.confirm(
        b.plate +
          " · " +
          dateLabel(b.day) +
          " " +
          b.time +
          "\n" +
          (status === "arrived"
            ? L("Gəlişi təsdiqləyirsiniz?", "Подтвердить прибытие?")
            : L("Rezervasiyanı ləğv edirsiniz?", "Отменить бронь?")),
      )
    )
      return;
    setError("");
    setPending(true);
    try {
      await portal(
        account ? "/cancel" : "/staff/status",
        account,
        account ? { id: b.id } : { id: b.id, status },
      );
      refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  }
  if (!rows.length)
    return <EmptyState title={L("Rezervasiya yoxdur", "Нет бронирований")} />;
  return (
    <>
      <Notice error={error} />
      {rows.map((b) => (
        <div
          key={b.id}
          className="flex flex-wrap gap-3 items-center px-4 py-3 border-t text-[13px]"
        >
          <div className="min-w-24 tabular-nums">
            <strong>{b.time}</strong>
            <div className="text-slate-500 text-xs">{dateLabel(b.day)}</div>
          </div>
          <div className="flex-1 min-w-40 break-words">
            <strong>{b.plate}</strong> · {b.material}
            {b.company && (
              <div className="text-slate-500 mt-1">{b.company}</div>
            )}
          </div>
          <Pill
            tone={
              b.status === "arrived"
                ? "active"
                : b.status === "planned"
                  ? "pending_check"
                  : "cancelled"
            }
          >
            {b.status === "arrived"
              ? L("Gəlib", "Прибыл")
              : b.status === "planned"
                ? L("Gözlənilir", "Ожидается")
                : L("Ləğv edilib", "Отменено")}
          </Pill>
          {b.status === "planned" && (
            <div className="flex gap-2">
              {!account && b.day <= bakuDay() && (
                <Btn
                  disabled={pending}
                  onClick={() => void update(b, "arrived")}
                >
                  {L("Gəldi", "Прибыл")}
                </Btn>
              )}
              {(!account ||
                Date.parse(b.day + "T" + b.time + ":00+04:00") >
                  Date.now()) && (
                <Btn
                  disabled={pending}
                  onClick={() => void update(b, "cancelled")}
                >
                  {L("Ləğv et", "Отменить")}
                </Btn>
              )}
            </div>
          )}
        </div>
      ))}
    </>
  );
}
