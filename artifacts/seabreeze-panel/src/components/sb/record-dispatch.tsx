import { useQuery } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { t } from "@/i18n";
import { useSettledSearch } from "@/lib/debounced-filter";
import { dispatchProblem, type Dispatch, type DispatchChoice } from "@/lib/record-dispatch";
import { Btn } from "./ui";

/** A plate narrows the list only. Even a single match needs a deliberate
 * choice, as the same truck may be doing an unrelated trip. */
export function useDispatchLookup(cargoId: number | undefined, plate: string, online: boolean) {
  const searchable = plate.length >= 2 && plate.length <= 50;
  const [settled] = useSettledSearch(searchable && !cargoId ? plate : "");
  const current = !!cargoId || (searchable && settled === plate);
  const search = cargoId ? "cargoId=" + cargoId : "plate=" + encodeURIComponent(settled);
  const endpoint = "/api/cargo/dispatches";
  const query = useQuery({
    queryKey: [endpoint, search],
    queryFn: ({ signal }) => customFetch<Dispatch[]>(endpoint + "?" + search, { signal, responseType: "json" }),
    enabled: online && current,
    retry: false,
    gcTime: 60_000,
  });
  const rows = current ? query.data : undefined;
  return {
    rows, error: current && query.isError, retry: query.refetch,
    loading: online && (!!cargoId || searchable) && (!current || query.isPending),
  };
}

type Lookup = ReturnType<typeof useDispatchLookup>;

function summary(act: Dispatch) {
  return [t("bot.req.title", { n: act.requestNumber }), act.documentNumber == null ? null :
    t("op.release_act") + " №" + act.documentNumber, act.plateNumber, act.products.join(", ")].filter(Boolean).join(" · ");
}

export function DispatchField({ choice, onChange, plate, lookup, online }: {
  choice: DispatchChoice; onChange: (value: DispatchChoice) => void;
  plate: string; lookup: Lookup; online: boolean;
}) {
  const { rows, error, loading, retry } = lookup;
  if (choice && "act" in choice) {
    const problem = dispatchProblem(choice, plate, lookup, online);
    return (
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#ccdef5] bg-[#eef5ff] p-2 text-[12px]" data-testid="selected-dispatch">
        <div className="min-w-0 flex-1 break-words">
          <b>{t("wh.name")}</b> · {summary(choice.act)}
          {problem && <div className="mt-1 font-semibold text-[#a34342]" role="alert">{t(problem)}</div>}
        </div>
        <Btn onClick={() => onChange(null)} testId="clear-dispatch">{t("common.cancel")}</Btn>
      </div>
    );
  }
  if (!online || !plate) return null;
  if (loading) return <div role="status" className="mt-2 text-xs text-[#526982]">{t("pick.searching")}</div>;
  if (!rows?.length && !error) return null;
  return (
    <div className="mt-2 space-y-1">
      {error && <div role="alert" className="flex items-center gap-2 text-xs">
        {t("common.errorTitle")} <Btn onClick={() => void retry()}>{t("common.retry")}</Btn>
      </div>}
      <label className="sb-label block" htmlFor="dispatch-act">{t("wh.dispatch.pick")}</label>
      <select id="dispatch-act" data-testid="select-dispatch" className="sb-input w-full min-w-0"
        value={choice?.skipPlate === plate ? "skip" : ""}
        onChange={e => {
          const value = e.target.value;
          const act = rows?.find(r => r.cargoId === Number(value));
          onChange(act ? { act } : value === "skip" ? { skipPlate: plate } : null);
        }}>
        <option value="" disabled>{t("wh.link.pickPh")}</option>
        {(rows ?? []).map(row => <option key={row.cargoId} value={row.cargoId}>{summary(row)}</option>)}
        <option value="skip">{t("wh.dispatch.skip")}</option>
      </select>
    </div>
  );
}
