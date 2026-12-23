import { WeightReview } from "./registration-review";
import { operatorExitReading } from "@workspace/scale";
import { useAuth } from "@/lib/auth";
import { writing } from "@/components/sb/writing-assist";
import { useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useRegisterExit, type TripRecord,
} from "@workspace/api-client-react";
import { refreshScale } from "@/lib/live-updates";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage, fmtKg, fromLocalInput, toLocalInput, recordDisplayNo } from "@/lib/format";
import { type TakenReading } from "@/lib/scale";
import { exitProblem, weightsAfter } from "@/lib/exit-rule";
import { useOffline } from "@/lib/offline/hooks";
import { offline } from "@/lib/offline/runtime";
import { t } from "@/i18n";
import { Btn, Field, FormError, Input, Modal, ModalFooter } from "./ui";
import { LiveIndicator, ScaleReadField, UnconfirmedNotice, lastReading, useScaleReady } from "./scale-read";

export function ExitDialog({ record, onClose }: { record: TripRecord | null; onClose: () => void }) {
  if (!record) return null;
  return record.operationType === "scale" ? <ScaleExit key={record.clientKey ?? record.id} record={record} onClose={onClose} /> : <PlainExit key={record.id} record={record} onClose={onClose} />;
}

type ExitData = { version: number; exitAt: string; note: string | null; readings?: TakenReading[] };

function useExit(record: TripRecord, onClose: () => void) {
  const { session } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  // A background refresh must never silently advance this form's lock.
  const [version] = useState(record.version);
  const m = useRegisterExit({ request: { priority: "high" } });
  const [err, setErr] = useState<string | null>(null);
  /** The exit is on the server: the lists that show the trip are read again. */
  const done = () => {
    void refreshScale(qc);
    toast({ title: t("detail.exitDone"), description: record.plateNumber });
    onClose();
  };
  const send = (data: ExitData) => {
    setErr(null);
    m.mutate({ id: record.id, data }, { onSuccess: done, onError: (e) => setErr(apiErrorMessage(e)) });
  };
  const role = session.user.role;
  return { send, done, version, err, setErr, pending: m.isPending, role, displayNo: recordDisplayNo(record, role) };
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
    exit.send({ version: exit.version, exitAt, note: note.trim() || null });
  };
  return (
    <Modal open onClose={onClose} title={t("detail.exitTitle")} description={`${record.plateNumber} · #${exit.displayNo}`}>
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
 * The operator keeps the original weighing and reads its missing counterpart.
 * Both weights are required before the trip can be closed.
 *
 * The exit is written to this computer first and then sent, so it is not lost
 * when the server cannot be reached: it stays under «Gözləyən qeydlər» with
 * its receipt and goes out when the connection is back.
 */
function ScaleExit({ record, onClose }: { record: TripRecord; onClose: () => void }) {
  const { online } = useOffline();
  const [openedAt] = useState(() => new Date());
  const [at, setAt] = useState(() => toLocalInput(openedAt));
  const [note, setNote] = useState("");
  const [readings, setReadings] = useState<TakenReading[]>([]);
  const [readErr, setReadErr] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const exit = useExit(record, onClose);
  const { unconfirmed } = useScaleReady();
  const { toast } = useToast();
  const [, go] = useLocation();

  // ScaleExit is keyed by trip. A pending record receiving its server ID
  // must not clear the weight already captured for the same trip.
  const requiredKind = operatorExitReading(exit.role, record);
  const grossRead = lastReading(readings, "gross");
  const tareRead = lastReading(readings, "tare");
  const { gross, tare, net } = weightsAfter(record, readings);
  const onRead = (r: TakenReading) => {
    if (busy || exit.pending || (requiredKind && r.kind !== requiredKind)) return;
    if ((r.kind === "gross" ? record.grossKg : record.tareKg) != null) return;
    setReadings(all => all.some(sample => sample.kind === r.kind) ? all : [...all, r]);
    setReadErr(undefined);
  };

  const submit = async () => {
    // Keep seconds when entry and exit are in the same displayed minute,
    // even if the dialog was open long enough for that minute to pass.
    const now = new Date();
    let exitAt = fromLocalInput(at);
    if (exit.role === "op_1c") {
      if (at === toLocalInput(now)) exitAt = now.toISOString();
      else if (at === toLocalInput(openedAt)) exitAt = openedAt.toISOString();
    }
    if (!exitAt) return exit.setErr(t("common.required"));
    const problem = exitProblem({ gross, tare });
    if (problem) return setReadErr(t(problem === "needBoth" ? "detail.exitNeedBoth" : "new.netNegative"));
    const data: ExitData = { version: exit.version, exitAt, note: note.trim() || null, readings };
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
    <Modal open onClose={onClose} title={t("detail.exitTitle")} description={record.id > 0 ? `${record.plateNumber} · #${exit.displayNo}` : record.plateNumber}>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-3">
        <Field label={t("detail.exitTime")} required><Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} data-testid="input-exit-at" /></Field>
        <div className="space-y-3 rounded-md border border-[#c6daf3] bg-[#f5f9fe] p-3">
          {unconfirmed ? <UnconfirmedNotice /> : <LiveIndicator />}
          <ScaleReadField
            kind="gross"
            label={t("rec.gross")}
            value={gross}
            reading={grossRead}
            onRead={onRead}
            disabled={unconfirmed || busy || exit.pending}
            locked={record.grossKg != null || requiredKind === "tare"}
            hint={record.grossKg != null ? t("detail.exitAtEntry") : undefined}
            testId="input-exit-gross"
          />
          <ScaleReadField
            kind="tare"
            label={t("rec.tare")}
            value={tare}
            reading={tareRead}
            onRead={onRead}
            disabled={unconfirmed || busy || exit.pending}
            locked={record.tareKg != null || requiredKind === "gross"}
            hint={record.tareKg != null ? t("detail.exitAtEntry") : undefined}
            testId="input-exit-tare"
          />
          <WeightReview plate={record.plateNumber} exclude={record.id > 0 ? record.id : undefined}
            online={online} gross={gross} tare={tare} />
          {readErr && <p className="text-[12px] font-semibold text-[#b6463f]" data-testid="text-exit-weight-error">{readErr}</p>}
          <div className="flex items-center justify-between rounded-md border border-[#c0d7f6] bg-[#e2efff] px-3 py-2">
            <span className="text-[12.5px] font-semibold text-[#315b8e]">{t("rec.net")}</span>
            <span className={net != null && net < 0 ? "text-[22.5px] font-bold text-[#b6463f]" : "text-[22.5px] font-bold text-[#1763c5]"} data-testid="text-exit-net">{net == null ? "—" : fmtKg(net)}</span>
          </div>
          <p className="text-[11.5px] text-[#6e86a3]">{t(requiredKind === "tare" ? "new.readTare" : requiredKind === "gross" ? "new.readGross" : "detail.exitWeightHint")}</p>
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
