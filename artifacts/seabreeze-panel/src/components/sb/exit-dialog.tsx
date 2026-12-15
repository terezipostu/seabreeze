import { writing } from "@/components/sb/writing-assist";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetDashboardSummaryQueryKey, getGetRecordQueryKey, getGetShiftSummaryQueryKey, getListOnSiteVehiclesQueryKey, getListRecordsQueryKey,
  useRegisterExit, type TripRecord,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage, fmtKg, fromLocalInput, toLocalInput } from "@/lib/format";
import { type TakenReading } from "@/lib/scale";
import { exitProblem, weightsAfter } from "@/lib/exit-rule";
import { useOffline } from "@/lib/offline/hooks";
import { offline } from "@/lib/offline/runtime";
import { t } from "@/i18n";
import { Btn, Field, FormError, Input, Modal, ModalFooter } from "./ui";
import { LiveIndicator, ScaleReadField, UnconfirmedNotice, lastReading, useScaleReady } from "./scale-read";

export function ExitDialog({ record, onClose }: { record: TripRecord | null; onClose: () => void }) {
  if (!record) return null;
  return record.operationType === "scale" ? <ScaleExit record={record} onClose={onClose} /> : <PlainExit record={record} onClose={onClose} />;
}

type ExitData = { exitAt: string; note: string | null; readings?: TakenReading[] };

function useExit(record: TripRecord, onClose: () => void) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const m = useRegisterExit();
  const [err, setErr] = useState<string | null>(null);
  /** The exit is on the server: the lists that show the trip are read again. */
  const done = () => {
    qc.invalidateQueries({ queryKey: getGetRecordQueryKey(record.id) });
    for (const k of [getListOnSiteVehiclesQueryKey(), getListRecordsQueryKey(), getGetDashboardSummaryQueryKey(), getGetShiftSummaryQueryKey()]) qc.invalidateQueries({ queryKey: [k[0]] });
    toast({ title: t("detail.exitDone"), description: record.plateNumber });
    onClose();
  };
  const send = (data: ExitData) => {
    setErr(null);
    m.mutate({ id: record.id, data }, { onSuccess: done, onError: (e) => setErr(apiErrorMessage(e)) });
  };
  return { send, done, err, setErr, pending: m.isPending };
}

/** Closes an open trip of a document record: a time and a note. */
function PlainExit({ record, onClose }: { record: TripRecord; onClose: () => void }) {
  const [at, setAt] = useState(() => toLocalInput(new Date()));
  const [note, setNote] = useState("");
  const exit = useExit(record, onClose);
  const { online } = useOffline();
  const submit = () => {
    const exitAt = fromLocalInput(at);
    if (!exitAt) return exit.setErr(t("common.required"));
    exit.send({ exitAt, note: note.trim() || null });
  };
  return (
    <Modal open onClose={onClose} title={t("detail.exitTitle")} description={`${record.plateNumber} · #${record.id}`}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-3">
        <Field label={t("detail.exitTime")} required><Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} data-testid="input-exit-at" /></Field>
        <Field label={t("rec.note")}><Input value={note} onChange={(e) => setNote(e.target.value)} {...writing("text")} data-testid="input-exit-note" /></Field>
        <FormError message={online ? exit.err : t("off.exit.docOffline")} />
        <ModalFooter>
          <Btn onClick={onClose}>{t("common.cancel")}</Btn>
          <Btn type="submit" variant="primary" disabled={exit.pending || !online} testId="button-confirm-exit">{t("detail.registerExit")}</Btn>
        </ModalFooter>
      </form>
    </Modal>
  );
}

/**
 * Closes an open weighbridge trip. The truck is weighed again on the way out:
 * Brutto and Tara each have their own button, the weight taken at entry is
 * shown and may be read again. Every reading taken here is sent and kept; the
 * latest of each kind is the one used. An exit needs both weights — a weight
 * read at entry counts, so a record that has both needs no new reading.
 *
 * The exit is written to this computer first and then sent, so it is not lost
 * when the server cannot be reached: it stays under «Gözləyən qeydlər» with
 * its receipt and goes out when the connection is back.
 */
function ScaleExit({ record, onClose }: { record: TripRecord; onClose: () => void }) {
  const [at, setAt] = useState(() => toLocalInput(new Date()));
  const [note, setNote] = useState("");
  const [readings, setReadings] = useState<TakenReading[]>([]);
  const [readErr, setReadErr] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const exit = useExit(record, onClose);
  const { unconfirmed } = useScaleReady();
  const { toast } = useToast();
  const [, go] = useLocation();

  useEffect(() => {
    setReadings([]);
    setReadErr(undefined);
  }, [record.id]);

  const grossRead = lastReading(readings, "gross");
  const tareRead = lastReading(readings, "tare");
  const { gross, tare, net } = weightsAfter(record, readings);
  const onRead = (r: TakenReading) => { setReadings((all) => [...all, r]); setReadErr(undefined); };

  const submit = async () => {
    const exitAt = fromLocalInput(at);
    if (!exitAt) return exit.setErr(t("common.required"));
    const problem = exitProblem({ gross, tare });
    if (problem) return setReadErr(t(problem === "needBoth" ? "detail.exitNeedBoth" : "new.netNegative"));
    const data: ExitData = { exitAt, note: note.trim() || null, readings };
    exit.setErr(null);
    setBusy(true);
    const res = await offline.registerExit(record.id > 0 ? { recordId: record.id, about: record } : { recordClientKey: record.clientKey ?? "" }, data);
    setBusy(false);
    switch (res.kind) {
      case "saved":
        return exit.done();
      case "kept":
        toast({ title: t("off.exit.kept"), description: record.plateNumber });
        onClose();
        return go(`/waiting/${res.op.clientKey}`);
      case "rejected":
        return exit.setErr(res.message);
      case "already":
        return exit.setErr(t("off.exit.already"));
      default:
        // This browser cannot keep anything: a saved record's exit goes straight to the server, as it always did.
        return record.id > 0 ? exit.send(data) : exit.setErr(t("off.new.unavailable"));
    }
  };

  return (
    <Modal open onClose={onClose} title={t("detail.exitTitle")} description={record.id > 0 ? `${record.plateNumber} · #${record.id}` : record.plateNumber}>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-3">
        <Field label={t("detail.exitTime")} required><Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} data-testid="input-exit-at" /></Field>
        <div className="space-y-3 rounded-md border border-[#c6daf3] bg-[#f5f9fe] p-3">
          {unconfirmed ? <UnconfirmedNotice /> : <LiveIndicator />}
          <ScaleReadField
            kind="gross"
            label={t("rec.gross")}
            value={gross}
            reading={grossRead}
            taken={readings.filter((r) => r.kind === "gross").length}
            onRead={onRead}
            disabled={unconfirmed}
            hint={record.grossKg != null ? t("detail.exitAtEntry") : undefined}
            testId="input-exit-gross"
          />
          <ScaleReadField
            kind="tare"
            label={t("rec.tare")}
            value={tare}
            reading={tareRead}
            taken={readings.filter((r) => r.kind === "tare").length}
            onRead={onRead}
            disabled={unconfirmed}
            hint={record.tareKg != null ? t("detail.exitAtEntry") : undefined}
            testId="input-exit-tare"
          />
          {readErr && <p className="text-[12px] font-semibold text-[#b6463f]" data-testid="text-exit-weight-error">{readErr}</p>}
          <div className="flex items-center justify-between rounded-md border border-[#c0d7f6] bg-[#e2efff] px-3 py-2">
            <span className="text-[12.5px] font-semibold text-[#315b8e]">{t("rec.net")}</span>
            <span className={net != null && net < 0 ? "text-[22.5px] font-bold text-[#b6463f]" : "text-[22.5px] font-bold text-[#1763c5]"} data-testid="text-exit-net">{net == null ? "—" : fmtKg(net)}</span>
          </div>
          <p className="text-[11.5px] text-[#6e86a3]">{t("detail.exitWeightHint")}</p>
        </div>
        <Field label={t("rec.note")}><Input value={note} onChange={(e) => setNote(e.target.value)} {...writing("text")} data-testid="input-exit-note" /></Field>
        <FormError message={exit.err} />
        <ModalFooter>
          <Btn onClick={onClose}>{t("common.cancel")}</Btn>
          <Btn type="submit" variant="primary" disabled={exit.pending || busy} testId="button-confirm-exit">{t("detail.registerExit")}</Btn>
        </ModalFooter>
      </form>
    </Modal>
  );
}
