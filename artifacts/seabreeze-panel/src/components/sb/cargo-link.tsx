import { useState } from "react";
import { useFilterDraft } from "@/lib/debounced-filter";
import { SearchField } from "@/components/sb/search-field";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine, ArrowUpFromLine, ChevronRight } from "lucide-react";
import {
  getListCargoOptionsQueryKey, useLinkRecordCargo, useListCargoOptions, useUnlinkRecordCargo,
  type Cargo, type CargoDirection, type RecordCargoInput, type RecordDetail,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { apiErrorMessage } from "@/lib/format";
import { t, tk, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, FormError, Modal, ModalFooter, Section } from "@/components/sb/ui";
import {
  CARGO_DIRECTIONS, CargoDirectionTag, CargoStatusPill, cargoCardHref, cargoDirectionText, cargoStatusText, cargoTitle, invalidateCargo,
} from "@/components/sb/cargo";

/**
 * Mərkəzi Anbar (v2.6) — linking a Tərəzi record to a cargo.
 *
 * The same choice is made in two places: in the new-record form by whoever
 * writes the record, and on a saved record's card by Admin and Super Admin.
 * It is either a cargo that exists, or a new one opened here with its
 * direction; the server checks the choice again and refuses a cancelled cargo.
 */

type Picked = Pick<Cargo, "id" | "number" | "direction" | "list">;
type Mode = "none" | "existing" | "new";
export type CargoChoice = { mode: Mode; cargo: Picked | null; direction: CargoDirection | null };

export const NO_CARGO_CHOICE: CargoChoice = { mode: "none", cargo: null, direction: null };
const PICK_EXISTING: CargoChoice = { mode: "existing", cargo: null, direction: null };

/** What goes to the server with the choice; `null` when nothing is to be linked. */
export function cargoChoiceInput(c: CargoChoice): RecordCargoInput | null {
  if (c.mode === "existing" && c.cargo) return { cargoId: c.cargo.id };
  if (c.mode === "new" && c.direction) return { direction: c.direction };
  return null;
}

/** What the choice still lacks, as a dictionary key; `null` when it is complete (or nothing is to be linked). */
export function cargoChoiceProblem(c: CargoChoice): TKey | null {
  if (c.mode === "existing" && !c.cargo) return "wh.link.needCargo";
  if (c.mode === "new" && !c.direction) return "wh.link.needDirection";
  return null;
}

const optionText = (c: Picked) => t("wh.link.option", { n: c.number, dir: cargoDirectionText(c.direction), status: cargoStatusText(c.list) });

const segment = (on: boolean) =>
  cn(
    "flex min-h-[32px] items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-center text-[12px] font-semibold leading-tight transition-colors disabled:cursor-not-allowed disabled:opacity-55",
    on ? "border-[#1e6fd9] bg-[#e9f1fc] text-[#1e6fd9]" : "border-[#d7e1ed] bg-[#fcfdff] text-[#30465f] hover:bg-[#eaf2fc]",
  );

/**
 * `online` false: the list of cargo comes from the server, so nothing can be
 * chosen until the connection is back; what was chosen before stays as it is.
 * `exclude` leaves out the cargo the record is linked to already.
 */
export function CargoChoiceField({ value, onChange, allowNone = false, online = true, error, exclude }: {
  value: CargoChoice;
  onChange: (v: CargoChoice) => void;
  allowNone?: boolean;
  online?: boolean;
  error?: string | null;
  exclude?: number;
}) {
  const [applied, setApplied] = useState({ search: "" });
  const { draft, change, flush } = useFilterDraft(applied, setApplied);
  const params = applied.search ? applied : undefined;
  const options = useListCargoOptions(params, {
    query: { enabled: online && value.mode === "existing", queryKey: getListCargoOptionsQueryKey(params), staleTime: 15_000 },
  });
  const found: Picked[] = (options.data ?? []).filter((c) => c.id !== exclude);
  // The cargo chosen stays in the list even when the number typed afterwards no longer finds it.
  const picked = value.cargo;
  const list = picked && !found.some((c) => c.id === picked.id) ? [picked, ...found] : found;
  const modes: Mode[] = allowNone ? ["none", "existing", "new"] : ["existing", "new"];

  return (
    <div data-testid="field-cargo-choice">
      <div className={cn("grid gap-1.5", allowNone ? "grid-cols-3" : "grid-cols-2")} role="group" aria-label={t("wh.link.title")}>
        {modes.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={value.mode === m}
            disabled={!online}
            onClick={() => onChange(m === value.mode ? value : { mode: m, cargo: null, direction: null })}
            className={segment(value.mode === m)}
            data-testid={`button-cargo-mode-${m}`}
          >
            {t(`wh.link.${m}`)}
          </button>
        ))}
      </div>

      {value.mode === "existing" && (online ? (
        <div className="mt-2 space-y-2">
          {/* A cargo is found by its number, so nothing but digits can be typed. */}
          <SearchField
            value={draft.search} onCommit={flush}
            inputMode="numeric"
            maxLength={20}
            placeholder={t("wh.link.search")}
            aria-label={t("wh.link.search")}
            onChange={text => change({ search: text.replace(/\D/g, "") })}
            testId="input-cargo-option-search"
          />
          <select
            className={cn("sb-input", !!error && !picked && "sb-err")}
            value={picked ? String(picked.id) : ""}
            aria-label={t("wh.link.pickPh")}
            onChange={(e) => {
              const c = list.find((x) => String(x.id) === e.target.value) ?? null;
              onChange({ mode: "existing", cargo: c && { id: c.id, number: c.number, direction: c.direction, list: c.list }, direction: null });
            }}
            data-testid="select-cargo-option"
          >
            <option value="">{t("wh.link.pickPh")}</option>
            {list.map((c) => <option key={c.id} value={c.id}>{optionText(c)}</option>)}
          </select>
          {options.isError
            ? <p className="text-[12px] text-[#b6463f]" data-testid="text-cargo-options-error">{t("common.errorTitle")}. {t("common.errorText")}</p>
            : options.data && !list.length && <p className="text-[12px] text-[#7a8da4]" data-testid="text-cargo-no-options">{t("wh.link.noOptions")}</p>}
        </div>
      ) : picked && (
        <p className="mt-2 text-[12.5px] font-semibold" data-testid="text-cargo-picked">{optionText(picked)}</p>
      ))}

      {value.mode === "new" && (
        <div className="mt-2">
          <span className="sb-label mb-1 block">{t("wh.link.newDir")}</span>
          <div className="grid grid-cols-1 gap-1.5" role="group" aria-label={t("wh.link.newDir")}>
            {CARGO_DIRECTIONS.map((d) => {
              const Icon = d === "incoming" ? ArrowDownToLine : ArrowUpFromLine;
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={value.direction === d}
                  disabled={!online}
                  onClick={() => onChange({ mode: "new", cargo: null, direction: d })}
                  className={segment(value.direction === d)}
                  data-testid={`button-cargo-direction-${d}`}
                >
                  <Icon size={12} />{tk("wh.dir", d)}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!online && <p className="mt-2 text-[11.5px] leading-relaxed text-[#8a5f12]" data-testid="text-cargo-offline">{t("wh.link.offline")}</p>}
      {online && !error && cargoChoiceInput(value) && <p className="mt-2 text-[11.5px] text-[#7a8da4]">{t("wh.link.hint")}</p>}
      {error && <p className="mt-2 text-[12px] font-semibold text-[#b6463f]" data-testid="text-cargo-choice-error">{error}</p>}
    </div>
  );
}

/**
 * The cargo of a saved record, on the record's card. Every Tərəzi role sees
 * which cargo the record belongs to; Admin and Super Admin link it, move it
 * to another cargo or take it off. A cancelled record is linked to nothing
 * new, but a link it has can still be removed.
 */
export function RecordCargoSection({ record, onDone }: { record: Pick<RecordDetail, "id" | "status" | "cargo">; onDone: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const mayLink = can("cargo.link");
  const cancelled = record.status === "cancelled";
  const cargo = record.cargo;
  const [linkOpen, setLinkOpen] = useState(false);
  const [unlinkOpen, setUnlinkOpen] = useState(false);
  const [choice, setChoice] = useState<CargoChoice>(PICK_EXISTING);
  const [err, setErr] = useState<string | null>(null);
  const link = useLinkRecordCargo();
  const unlink = useUnlinkRecordCargo();

  // Whether it went through or was refused, what is on screen is read again: a refusal means it is out of date.
  const reread = () => { void invalidateCargo(qc); onDone(); };

  const save = () => {
    if (link.isPending) return;
    const problem = cargoChoiceProblem(choice);
    const data = cargoChoiceInput(choice);
    if (problem || !data) return setErr(t(problem ?? "wh.link.needCargo"));
    setErr(null);
    link.mutate({ id: record.id, data }, {
      onSuccess: (linked) => { toast({ title: t("wh.link.linked", { n: linked.number }) }); setLinkOpen(false); reread(); },
      onError: (e) => { setErr(apiErrorMessage(e)); reread(); },
    });
  };

  const remove = () => {
    if (unlink.isPending) return;
    setErr(null);
    unlink.mutate({ id: record.id }, {
      onSuccess: () => { toast({ title: t("wh.link.unlinked") }); setUnlinkOpen(false); reread(); },
      onError: (e) => { setErr(apiErrorMessage(e)); reread(); },
    });
  };

  if (!cargo && !mayLink) return null;

  return (
    <Section title={t("wh.link.title")} testId="section-record-cargo">
      <div className="space-y-2.5 px-4 pb-4">
        {cargo ? (
          <div className="rounded-md border border-[#e3eaf3] p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <b className="text-[13.5px]" data-testid="text-record-cargo">{cargoTitle(cargo)}</b>
              <CargoStatusPill list={cargo.list} testId="pill-record-cargo-status" />
            </div>
            <div className="mt-1.5 text-[12.5px]"><CargoDirectionTag direction={cargo.direction} testId="text-record-cargo-direction" /></div>
            <Link href={cargoCardHref(cargo.id)} className="mt-2 inline-flex items-center gap-0.5 text-[12px] font-semibold text-[#1e6fd9] hover:underline" data-testid="link-record-cargo">
              {t("wh.link.open")}<ChevronRight size={12} />
            </Link>
          </div>
        ) : (
          <p className="text-[12.5px] text-[#7a8da4]" data-testid="text-record-cargo-none">{t("wh.link.notLinked")}</p>
        )}
        {mayLink && cancelled && !cargo && <p className="text-[12px] text-[#8a99aa]" data-testid="text-record-cargo-cancelled">{t("wh.link.recordCancelled")}</p>}
        {mayLink && (!cancelled || cargo) && (
          <div className="flex flex-wrap gap-2">
            {!cancelled && (
              <Btn onClick={() => { setChoice(PICK_EXISTING); setErr(null); setLinkOpen(true); }} testId="button-cargo-link">
                {t(cargo ? "wh.link.changeBtn" : "wh.link.linkBtn")}
              </Btn>
            )}
            {cargo && <Btn variant="danger" onClick={() => { setErr(null); setUnlinkOpen(true); }} testId="button-cargo-unlink">{t("wh.link.unlinkBtn")}</Btn>}
          </div>
        )}
      </div>

      <Modal open={linkOpen} onClose={() => setLinkOpen(false)} title={t("wh.link.dialogTitle")} description={t("wh.link.dialogText", { id: record.id })}>
        {linkOpen && (
          <>
            <CargoChoiceField value={choice} onChange={(c) => { setChoice(c); setErr(null); }} exclude={cargo?.id} />
            <FormError message={err} />
            <ModalFooter>
              <Btn onClick={() => setLinkOpen(false)}>{t("common.cancel")}</Btn>
              <Btn variant="primary" disabled={link.isPending} onClick={save} testId="button-cargo-link-save">{t("wh.link.save")}</Btn>
            </ModalFooter>
          </>
        )}
      </Modal>

      <Modal open={unlinkOpen} onClose={() => setUnlinkOpen(false)} title={t("wh.link.unlinkTitle")}>
        {unlinkOpen && cargo && (
          <>
            <p className="text-[13px] leading-relaxed text-[#30465f]" data-testid="text-cargo-unlink-confirm">{t("wh.link.unlinkText", { id: record.id, n: cargo.number })}</p>
            <FormError message={err} />
            <ModalFooter>
              <Btn onClick={() => setUnlinkOpen(false)}>{t("common.cancel")}</Btn>
              <Btn variant="danger" disabled={unlink.isPending} onClick={remove} testId="button-cargo-unlink-confirm">{t("wh.link.unlinkBtn")}</Btn>
            </ModalFooter>
          </>
        )}
      </Modal>
    </Section>
  );
}
