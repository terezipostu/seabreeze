import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ShieldBan } from "lucide-react";
import { customFetch } from "@workspace/api-client-react";
import { getLang } from "@/i18n";
import { fmtKg } from "@/lib/format";
import { materialLookup, TARE_LIMIT_KG, weightAlerts, type WeightProfile } from "@/lib/scale-alerts";

type Kind = "plate" | "driver" | "company";
type Verdict = { mismatch: boolean; duplicate: boolean };
type Check<T> = { key:string; result?:T; failed?:boolean };

// Personal data stays in the request body, never in a URL or persisted query
// cache. A slower response from the previous truck must not be displayed.
function useCheck<T>(endpoint: string, input: object | null, online: boolean, wait: number) {
  const key = input ? JSON.stringify(input) : "";
  const [response, setResponse] = useState<Check<T>>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!key) { setResponse(undefined); return; }
    if (!online) return;
    const controller = new AbortController();
    let active = true;
    let deadline: number | undefined;
    const timer = window.setTimeout(() => {
      deadline = window.setTimeout(() => controller.abort(), 6000);
      void customFetch<T>("/api/checks/" + endpoint, {
        priority: "high", method: "POST", headers: { "Content-Type": "application/json" }, body: key,
        signal: controller.signal, responseType: "json", cache: "no-store",
      }).then(result => {
        if (active) setResponse({ key, result });
      }).catch(() => {
        if (active) setResponse(prev => prev?.key === key && prev.result ? { ...prev, failed:true } : { key, failed:true });
      }).finally(() => window.clearTimeout(deadline));
    }, wait);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.clearTimeout(deadline);
      controller.abort();
    };
  }, [online, endpoint, key, wait, revision]);
  useEffect(() => {
    if (!online || !key || endpoint !== "identity") return;
    // A decision can be added or withdrawn while this registration is open.
    // The server also performs its own fresh check at the moment of writing.
    const refresh = () => { if (document.visibilityState === "visible") setRevision(n => n + 1); };
    const timer = window.setInterval(refresh, 20000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [online, endpoint, key]);
  const current = response?.key === key ? response : undefined;
  return { result: current?.result, failed: !!key && ((!online && !current?.result) || current?.failed) };
}

type ReviewInput = {
  plateNumber: string; driverName: string; senderCompanyName: string; receiverCompanyName: string;
  companies: number[]; projectId?: number; kind: string; direction: string; documentNo: string;
  at: string | null; tareKg: number | null; grossKg: number | null;
};

export function useRegistrationReview(input: ReviewInput, online: boolean) {
  const { driverName, senderCompanyName, receiverCompanyName, ...details } = input;
  const identity = { plateNumber: input.plateNumber, driverName, senderCompanyName, receiverCompanyName };
  const active = Object.values(identity).some(Boolean);
  const restriction = useCheck<{blocked:Kind[]}>("identity", active ? identity : null, online, 160);
  const history = input.plateNumber || (input.projectId && input.companies.length);
  const anomalies = useCheck<Verdict>("registration", history ? details : null, online, 230);
  const blocked = restriction.result?.blocked;
  return { ...anomalies.result, blocked, restricted: Boolean(blocked?.length), failed: restriction.failed || anomalies.failed };
}

export function RegistrationReview({ review, products, lines }: {
  review: ReturnType<typeof useRegistrationReview>;
  products: readonly { name:string }[]; lines?: readonly { productName?: string }[];
}) {
  const ru = getLang() === "ru";
  const lookup = useMemo(() => materialLookup(products), [products]);
  const problems: string[] = [];
  if (review.failed) problems.push(ru ? "Проверка недоступна. Ограничения будут проверены сервером при записи." :
    "Yoxlama əlçatan deyil. Server qeydi qəbul edəndə qara siyahını yoxlayacaq.");
  if (review.duplicate) problems.push(ru ? "Возможный повтор операции. Проверьте время и номер документа." :
    "Əməliyyat təkrarlana bilər. Vaxtı və sənəd nömrəsini yoxlayın.");
  if (review.mismatch) problems.push(ru ? "Компания обычно работает с другим проектом. Проверьте выбор." :
    "Şirkət adətən başqa layihə üzrə qeyd olunur. Seçimi yoxlayın.");
  for (const line of lines ?? []) {
    const suggestion = lookup(line.productName ?? "");
    if (suggestion) problems.push(ru ? "Проверьте название материала. Возможно, «" + suggestion + "»?" :
      "Malın adını yoxlayın. «" + suggestion + "» nəzərdə tutulub?");
  }
  const names = ru ? { plate:"Номер автомобиля", driver:"Водитель", company:"Компания" } :
    { plate:"Avtomobil nömrəsi", driver:"Sürücü", company:"Şirkət" };
  if (!review.restricted && !problems.length) return null;
  return <div className="space-y-2 text-[12.5px] leading-5" data-testid="registration-review">
    {review.restricted && <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 font-semibold text-red-900">
      <ShieldBan className="mb-1" size={18} aria-hidden />
      {review.blocked?.map(k => names[k]).join(", ")}
      {ru ? " — в чёрном списке. Регистрация запрещена." : " qara siyahıdadır. Qeydiyyata icazə verilmir."}
    </div>}
    {!!problems.length && <ul role="status" className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950">
      {[...new Set(problems)].map(p => <li key={p} className="flex gap-2">
        <AlertTriangle size={15} aria-hidden className="mt-0.5 shrink-0" />{p}
      </li>)}
    </ul>}
  </div>;
}

export function WeightReview({ plate, exclude, online, gross, tare }: {
  plate:string; exclude?:number; online:boolean; gross?:number|null; tare?:number|null;
}) {
  const ru = getLang() === "ru";
  // Preload as soon as the plate is known, independent of the live indicator.
  const { result, failed } = useCheck<WeightProfile>("vehicle", plate ? { plateNumber:plate, exclude } : null, online, 140);
  const { invalid, tareDifference, unusualLoad } = weightAlerts(result, gross, tare);
  const kg = ru ? " кг" : " kq";
  if (!invalid && !result && !failed && tare != null && plate) {
    return <p role="status" className="text-xs text-slate-600">
      {ru ? "Сравниваем с предыдущими взвешиваниями…" : "Əvvəlki çəkilərlə müqayisə edilir…"}
    </p>;
  }
  if (!invalid && tareDifference == null && !unusualLoad && !failed) return null;
  return <div role="alert" data-testid="weight-review"
    className="space-y-1 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-[12.5px] leading-5 text-amber-950">
    {invalid && <p className="font-bold text-red-800">{ru ? "Брутто меньше тары." : "Brutto Taradan azdır."}</p>}
    {tareDifference != null && <div data-testid="tare-alert">
      <p className="font-bold text-red-800">{ru ? "Отклонение тары " : "Tara fərqi "}
        {tareDifference > 0 && "+"}{fmtKg(tareDifference)}{kg}</p>
      <p>{ru ? "Обычная тара " : "Adi tara "}{fmtKg(result?.tare)}{kg}
        {" · "}{ru ? "Допуск " : "Hədd "}±{TARE_LIMIT_KG}{kg}</p>
      <p>{ru ? "Сравнение с медианой замеров. Всего " + result?.nTare :
        "Əvvəlki " + result?.nTare + " ölçünün ortanca dəyəri ilə müqayisə edilib."}</p>
    </div>}
    {unusualLoad && <p className="font-semibold">{ru ? "Необычный вес груза. Медиана " :
      "Qeyri-adi yük çəkisi. Əvvəlki " + result?.nLoad + " yükün ortanca çəkisi "}{fmtKg(result?.load?.[1])}{kg}</p>}
    {failed && <p>{ru ? "История взвешиваний недоступна." : "Əvvəlki çəkiləri yoxlamaq mümkün olmadı."}</p>}
  </div>;
}
