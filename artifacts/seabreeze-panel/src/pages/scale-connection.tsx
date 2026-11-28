import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Cable, CheckCircle2, Copy, RefreshCw, ShieldAlert } from "lucide-react";
import {
  getGetScaleConnectionQueryKey, useConfirmScaleConnection, useUpdateScaleConnection,
  type ScaleConnection as StoredConnection, type ScaleConnectionUpdate,
} from "@workspace/api-client-react";
import { BAUD_RATES, DATA_BITS, FLOW_CONTROLS, MAX_DEVICE_ID, PARITIES, REQUEST_MODES, STOP_BITS, checkOfficial, type ParsedFrame } from "@workspace/scale";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { ScaleReadError, scaleLink, useScaleLines, useScaleLink, type RawLine, type TakenReading } from "@/lib/scale";
import { portSettings, useScaleConnection } from "@/lib/scale-connection";
import { apiErrorMessage, fmtDT, fmtKg } from "@/lib/format";
import { t, tk } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, Field, FormError, Modal, ModalFooter, Page, Section, SkeletonBlock } from "@/components/sb/ui";
import { LiveIndicator } from "@/components/sb/scale-read";

/** What a line of the port means, in the words of the indicator bar. */
function meaning(frame: ParsedFrame | null): string {
  if (!frame) return "—";
  const check = checkOfficial(frame);
  const state = check.ok ? t("scale.state.stable") : tk("scale.state", check.reason);
  return frame.type === "weight" ? `${t("sc.rawWeight", { kg: fmtKg(frame.weightKg) })} · ${state}` : state;
}

function linesAsText(lines: RawLine[]): string {
  return lines
    .map((l) => (l.portError ? `${l.count}\t${t("sc.rawPortError", { name: l.portError })}` : `${l.count}\t${l.hex}\t${l.text}\t${meaning(l.frame)}`))
    .join("\n");
}

export default function ScaleConnectionPage() {
  const { can } = useAuth();
  const mayConfigure = can("scale.configure");
  const q = useScaleConnection();
  const link = useScaleLink();
  const lines = useScaleLines();
  const { toast } = useToast();

  return (
    <Page title={t("nav.scale")} sub={t("sc.sub")}>
      {q.isLoading ? (
        <SkeletonBlock className="h-[420px]" />
      ) : q.isError || !q.data ? (
        <div className="sb-card"><ErrorState onRetry={() => q.refetch()} /></div>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_360px]">
          <div className="min-w-0 space-y-3">
            <Section title={t("sc.live")} testId="section-scale-live">
              <div className="px-4 pb-4"><LiveIndicator large /></div>
            </Section>

            <Section
              title={t("sc.raw")}
              testId="section-scale-raw"
              extra={
                <Btn
                  disabled={!lines.length}
                  onClick={() => {
                    void navigator.clipboard?.writeText(linesAsText(lines)).then(() => toast({ title: t("sc.rawCopied") }));
                  }}
                  testId="button-raw-copy"
                >
                  <Copy size={12} />{t("sc.rawCopy")}
                </Btn>
              }
            >
              {lines.length === 0 ? (
                <EmptyState title={t("sc.rawEmpty")} />
              ) : (
                <div className="max-h-[320px] overflow-auto border-t border-[#e7edf4]">
                  <table className="sb-table w-full" data-testid="table-raw-lines">
                    <thead>
                      <tr>
                        <th className="px-4 py-2">{t("sc.rawText")}</th>
                        <th className="px-2 py-2">{t("sc.rawHex")}</th>
                        <th className="px-2 py-2">{t("sc.rawMeaning")}</th>
                        <th className="px-4 py-2 text-right">{t("sc.rawCount")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l) => (
                        <tr key={l.id} data-testid="row-raw-line">
                          {l.portError ? (
                            <td colSpan={3} className="px-4 py-1.5 text-[#b6463f]">{t("sc.rawPortError", { name: l.portError })}</td>
                          ) : (
                            <>
                              <td className="px-4 py-1.5 font-mono text-[12px]">{l.text}</td>
                              <td className="px-2 py-1.5 font-mono text-[11.5px] text-[#60728a]">{l.hex}</td>
                              <td className={cn("px-2 py-1.5", l.frame && checkOfficial(l.frame).ok ? "text-[#227856]" : "text-[#8a5f12]")}>{meaning(l.frame)}</td>
                            </>
                          )}
                          <td className="px-4 py-1.5 text-right text-[#60728a]">{l.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>

            <Params stored={q.data} mayConfigure={mayConfigure} />
          </div>

          <div className="space-y-3">
            <Section title={t("sc.port")} testId="section-scale-port">
              <div className="space-y-2.5 px-4 pb-4">
                <p className="text-[12.5px] leading-relaxed text-[#30465f]" data-testid="text-port-state">{tk("sc.portText", link.status)}</p>
                {link.detail && (link.status === "busy" || link.status === "lost") && (
                  <p className="break-words text-[11.5px] text-[#7a8da4]" data-testid="text-port-detail">{t("sc.browserSaid", { text: link.detail })}</p>
                )}
                {link.status !== "unsupported" && (
                  <div className="flex flex-wrap gap-2">
                    <Btn variant={link.status === "no_port" ? "primary" : "default"} onClick={() => void scaleLink.choosePort()} testId="button-choose-port">
                      <Cable size={13} />{link.status === "no_port" || link.status === "searching" ? t("scale.choosePort") : t("scale.changePort")}
                    </Btn>
                    {(link.status === "busy" || link.status === "lost") && (
                      <Btn onClick={() => void scaleLink.reconnect()} testId="button-reconnect"><RefreshCw size={13} />{t("scale.reconnect")}</Btn>
                    )}
                  </div>
                )}
              </div>
            </Section>

            <Confirmation stored={q.data} mayConfigure={mayConfigure} />

            <Section title={t("sc.device")}>
              <p className="px-4 pb-4 text-[12.5px] leading-relaxed text-[#30465f]">{t("sc.deviceText")}</p>
            </Section>
          </div>
        </div>
      )}
    </Page>
  );
}

/** «Bağlantı yoxlanıldı»: until it is given, no scale record can be created. */
function Confirmation({ stored, mayConfigure }: { stored: StoredConnection; mayConfigure: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const m = useConfirmScaleConnection();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [taken, setTaken] = useState<TakenReading | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setRefusal(null);
    setErr(null);
    try {
      setTaken(await scaleLink.take("gross"));
    } catch (e) {
      setRefusal(tk("scale.refuse", e instanceof ScaleReadError ? e.reason : "no_data"));
    } finally {
      setBusy(false);
    }
  };

  const confirm = () => {
    if (!taken) return;
    m.mutate(
      { data: { rawHex: taken.rawHex, weightKg: taken.weightKg } },
      {
        onSuccess: (c) => {
          qc.setQueryData(getGetScaleConnectionQueryKey(), c);
          toast({ title: t("sc.confirmDone") });
          setTaken(null);
        },
        onError: (e) => setErr(apiErrorMessage(e)),
      },
    );
  };

  return (
    <Section title={t("sc.confirm")} testId="section-scale-confirm">
      <div className="space-y-2.5 px-4 pb-4">
        {stored.confirmedAt ? (
          <div className="rounded-md border border-[#bedfd2] bg-[#f1faf5] px-3 py-2" data-testid="status-scale-confirmed">
            <p className="flex items-center gap-1.5 text-[13px] font-semibold text-[#227856]"><CheckCircle2 size={14} />{t("sc.confirmed")}</p>
            <p className="mt-1 text-[12px] text-[#3f6b58]">{t("sc.confirmedBy", { who: stored.confirmedByName ?? "—", when: fmtDT(stored.confirmedAt) })}</p>
            {stored.confirmedKg != null && <p className="text-[12px] text-[#3f6b58]">{t("sc.confirmedKg", { kg: fmtKg(stored.confirmedKg) })}</p>}
          </div>
        ) : (
          <div className="rounded-md border border-[#f0dfb8] bg-[#fff8e8] px-3 py-2" data-testid="status-scale-unconfirmed">
            <p className="flex items-center gap-1.5 text-[13px] font-semibold text-[#8a5f12]"><ShieldAlert size={14} />{t("sc.notConfirmed")}</p>
            <p className="mt-1 text-[12px] text-[#8a5f12]">{t("sc.notConfirmedText")}</p>
          </div>
        )}
        {mayConfigure ? (
          <>
            <p className="text-[12px] leading-relaxed text-[#60728a]">{t("sc.confirmHint")}</p>
            {refusal && <p className="text-[12px] text-[#b6463f]" data-testid="text-confirm-refusal">{refusal}</p>}
            <Btn variant="primary" onClick={() => void start()} disabled={busy} testId="button-confirm-connection">
              <CheckCircle2 size={13} />{busy ? t("scale.reading") : t("sc.confirmBtn")}
            </Btn>
          </>
        ) : (
          <p className="text-[12px] text-[#60728a]">{t("sc.confirmAdminOnly")}</p>
        )}
      </div>
      <Modal open={!!taken} onClose={() => setTaken(null)} title={t("sc.confirmTitle")}>
        <div className="space-y-3">
          <p className="text-[13.5px] leading-relaxed text-[#30465f]" data-testid="text-confirm-ask">{t("sc.confirmAsk", { kg: taken ? fmtKg(taken.weightKg) : "" })}</p>
          <FormError message={err} />
          <ModalFooter>
            <Btn onClick={() => setTaken(null)}>{t("common.cancel")}</Btn>
            <Btn variant="primary" onClick={confirm} disabled={m.isPending} testId="button-confirm-connection-yes">{t("common.confirm")}</Btn>
          </ModalFooter>
        </div>
      </Modal>
    </Section>
  );
}

/** The serial settings. Everyone with access sees them; Admin and Super Admin change them. */
function Params({ stored, mayConfigure }: { stored: StoredConnection; mayConfigure: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const m = useUpdateScaleConnection();
  const [v, setV] = useState(() => portSettings(stored));
  const [err, setErr] = useState<string | null>(null);
  // What the server holds, as last seen: the form follows it unless the user has changed something.
  const seen = useRef(JSON.stringify(portSettings(stored)));
  useEffect(() => {
    const now = JSON.stringify(portSettings(stored));
    if (now !== seen.current) {
      seen.current = now;
      setV(portSettings(stored));
    }
  }, [stored]);

  const dirty = JSON.stringify(v) !== seen.current;
  const deviceOk = Number.isInteger(v.deviceId) && v.deviceId >= 0 && v.deviceId <= MAX_DEVICE_ID;

  const save = () => {
    setErr(null);
    const data: ScaleConnectionUpdate = { ...v };
    m.mutate(
      { data },
      {
        onSuccess: (c) => {
          qc.setQueryData(getGetScaleConnectionQueryKey(), c);
          toast({ title: t("sc.paramsSaved") });
        },
        onError: (e) => setErr(apiErrorMessage(e)),
      },
    );
  };

  const sel = "sb-input";
  return (
    <Section title={t("sc.params")} testId="section-scale-params">
      <form className="space-y-3 px-4 pb-4" onSubmit={(e) => { e.preventDefault(); if (mayConfigure && dirty && deviceOk) save(); }}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Field label={t("sc.baudRate")}>
            <select className={sel} disabled={!mayConfigure} value={v.baudRate} onChange={(e) => setV({ ...v, baudRate: Number(e.target.value) })} data-testid="select-baudRate">
              {BAUD_RATES.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </Field>
          <Field label={t("sc.dataBits")}>
            <select className={sel} disabled={!mayConfigure} value={v.dataBits} onChange={(e) => setV({ ...v, dataBits: Number(e.target.value) })} data-testid="select-dataBits">
              {DATA_BITS.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </Field>
          <Field label={t("sc.stopBits")}>
            <select className={sel} disabled={!mayConfigure} value={v.stopBits} onChange={(e) => setV({ ...v, stopBits: Number(e.target.value) })} data-testid="select-stopBits">
              {STOP_BITS.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </Field>
          <Field label={t("sc.parity")}>
            <select className={sel} disabled={!mayConfigure} value={v.parity} onChange={(e) => setV({ ...v, parity: e.target.value as typeof v.parity })} data-testid="select-parity">
              {PARITIES.map((p) => <option key={p} value={p}>{tk("sc.parity", p)}</option>)}
            </select>
          </Field>
          <Field label={t("sc.flowControl")}>
            <select className={sel} disabled={!mayConfigure} value={v.flowControl} onChange={(e) => setV({ ...v, flowControl: e.target.value as typeof v.flowControl })} data-testid="select-flowControl">
              {FLOW_CONTROLS.map((p) => <option key={p} value={p}>{tk("sc.flow", p)}</option>)}
            </select>
          </Field>
          <Field label={t("sc.requestMode")}>
            <select className={sel} disabled={!mayConfigure} value={v.requestMode} onChange={(e) => setV({ ...v, requestMode: e.target.value as typeof v.requestMode })} data-testid="select-requestMode">
              {REQUEST_MODES.map((p) => <option key={p} value={p}>{tk("sc.mode", p)}</option>)}
            </select>
          </Field>
          {v.requestMode === "request" && (
            <Field label={t("sc.deviceId")} error={deviceOk ? undefined : `0–${MAX_DEVICE_ID}`}>
              <input
                className={cn(sel, !deviceOk && "sb-err")}
                inputMode="numeric"
                disabled={!mayConfigure}
                value={Number.isNaN(v.deviceId) ? "" : v.deviceId}
                onChange={(e) => setV({ ...v, deviceId: e.target.value.trim() === "" ? Number.NaN : Number(e.target.value) })}
                data-testid="input-deviceId"
              />
            </Field>
          )}
        </div>
        <FormError message={err} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 text-[12px] text-[#60728a]">{mayConfigure ? t("sc.paramsNote") : t("sc.paramsReadOnly")}</p>
          {mayConfigure && (
            <Btn type="submit" variant="primary" disabled={m.isPending || !dirty || !deviceOk} testId="button-save-params">{t("sc.saveParams")}</Btn>
          )}
        </div>
      </form>
    </Section>
  );
}
