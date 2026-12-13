import { WindowedRows } from "@/components/sb/windowed-body";
import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { ArrowLeft, CheckCircle2, Hourglass, LogOut as ExitIcon, XCircle } from "lucide-react";
import { getGetSettingsQueryKey, useGetSettings } from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { fmtDT } from "@/lib/format";
import { useLocalTrips, useOffline } from "@/lib/offline/hooks";
import { findTrip, type LocalTrip } from "@/lib/offline/local-trip";
import { offline } from "@/lib/offline/runtime";
import type { OfflineOp, OpState } from "@/lib/offline/types";
import { t, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, Page, Pill, SkeletonBlock, SkeletonRows } from "@/components/sb/ui";
import { ExitDialog } from "@/components/sb/exit-dialog";
import { ReceiptView } from "./receipt";

const STATE_LABEL: Record<OpState, TKey> = { pending: "off.state.pending", applied: "off.state.applied", closed: "off.state.closed" };
const STATE_TONE: Record<OpState, string> = { pending: "onsite", applied: "approved", closed: "rejected" };
const KIND_LABEL: Record<OfflineOp["kind"], TKey> = { record: "off.kind.record", exit: "off.kind.exit", print: "off.kind.print" };

function StatePill({ state, testId }: { state: OpState; testId?: string }) {
  return <Pill tone={STATE_TONE[state]} testId={testId}>{t(STATE_LABEL[state])}</Pill>;
}

/** Why an operation is where it is, in words: the server's reason, Admin's note, or whose sign-in it waits for. */
function opNote(op: OfflineOp, myId: number): string | null {
  if (op.state === "closed") return op.note ? t("off.w.adminNote", { note: op.note }) : op.reason ?? null;
  if (op.state !== "pending") return null;
  if (op.userId !== myId) return t("off.w.otherUser", { name: op.userName });
  return op.lastError ? t("off.w.refused", { reason: op.lastError }) : null;
}

function tripNotes(trip: LocalTrip, myId: number): string[] {
  return [...new Set(trip.ops.map((o) => opNote(o, myId)).filter((x): x is string => !!x))];
}

/** What was done to the trip on this computer, e.g. «Yeni qeyd · Çıxış». */
function tripKinds(trip: LocalTrip): string {
  return [...new Set(trip.ops.map((o) => o.kind))].map((k) => t(KIND_LABEL[k])).join(" · ");
}

/** Everything made on this computer that is not simply saved yet: waiting to be sent (with the reason when the server refused it), or closed by the earlier Admin check. */
export default function Waiting() {
  const { session } = useAuth();
  const { ready } = useOffline();
  const [, go] = useLocation();
  const trips = useLocalTrips();
  const rows = trips.filter((x) => x.state !== "applied").reverse();

  return (
    <Page title={t("nav.waiting")} sub={t("off.w.sub")}>
      <section className="sb-card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <h2 className="sb-section">{t("nav.waiting")}</h2>
          <span className="rounded bg-[#e4effe] px-2 py-0.5 text-[13.5px] font-bold text-[#1e6fd9]" data-testid="text-waiting-total">{rows.length}</span>
        </div>
        {!ready ? <SkeletonRows rows={4} /> : !rows.length ? (
          <EmptyState title={t("off.w.empty")} text={t("off.w.emptyText")} icon={<CheckCircle2 size={20} />} />
        ) : (
          <div className="overflow-x-auto">
            <table className="sb-table w-full">
              <thead>
                <tr>
                  {[t("off.w.receipt"), t("rec.plate"), t("off.w.what"), t("off.w.when"), t("rec.operator"), t("off.w.state")].map((h, i) => <th key={i} className="px-4 py-2.5">{h}</th>)}
                </tr>
              </thead>
              <WindowedRows columns={6} items={rows}>
                {(trip) => {
                  const notes = tripNotes(trip, session.user.id);
                  return (
                    <tr key={trip.key} className="sb-click align-top" onClick={() => go(`/waiting/${trip.key}`)} data-testid={`row-waiting-${trip.key}`} data-state={trip.state}>
                      <td className="whitespace-nowrap px-4 py-2.5 font-semibold" data-testid="text-waiting-receipt">{trip.record.receiptNo ?? "—"}</td>
                      <td className="px-4 py-2.5 font-semibold tracking-[.3px]">{trip.record.plateNumber}</td>
                      <td className="px-4 py-2.5 text-[#30465f]">{tripKinds(trip)}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-[#657990]">{fmtDT(trip.ops[0]?.occurredAt)}</td>
                      <td className="max-w-[160px] truncate px-4 py-2.5">{trip.ops[0]?.userName ?? "—"}</td>
                      <td className="min-w-[200px] px-4 py-2.5">
                        <StatePill state={trip.state} testId="pill-waiting-state" />
                        {notes.map((n) => <p key={n} className="mt-1 max-w-[340px] whitespace-normal text-[12px] leading-snug text-[#8a5f12]" data-testid="text-waiting-note">{n}</p>)}
                      </td>
                    </tr>
                  );
                }}
              </WindowedRows>
            </table>
          </div>
        )}
      </section>
    </Page>
  );
}

const NOTICE: Record<OpState, { key: TKey; icon: typeof Hourglass; cls: string }> = {
  pending: { key: "off.r.pending", icon: Hourglass, cls: "border-[#cfe0f6] bg-[#edf4fe] text-[#1f5aa8]" },
  closed: { key: "off.r.closed", icon: XCircle, cls: "border-[#f0d6d3] bg-[#fdf3f2] text-[#a4413a]" },
  applied: { key: "off.r.applied", icon: CheckCircle2, cls: "border-[#cfe8dd] bg-[#eef8f3] text-[#26775e]" },
};

/**
 * The receipt of a trip that has something kept on this computer, shown from
 * what is kept here: the number it was given when it was written and the
 * weights that were read. Printing it again notes the print and changes
 * nothing else.
 */
export function WaitingReceipt() {
  const { key = "" } = useParams<{ key: string }>();
  const { can, session } = useAuth();
  const { ready, online } = useOffline();
  const [, go] = useLocation();
  const trips = useLocalTrips();
  const settings = useGetSettings({ query: { queryKey: getGetSettingsQueryKey(), staleTime: 60_000 } });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [exitOpen, setExitOpen] = useState(false);
  const trip = findTrip(trips, key);

  // Saved on the server and the server answers: the receipt is shown from the server from now on.
  const savedId = trip && trip.state === "applied" && online && trip.serverRecordId != null && trip.serverRecordId > 0 ? trip.serverRecordId : null;
  const savedHref = savedId ? (can("records.print") ? `/records/${savedId}/receipt` : `/records/${savedId}`) : null;
  useEffect(() => {
    if (savedHref) go(savedHref, { replace: true });
  }, [savedHref, go]);

  const back = <Link href="/waiting" className="inline-flex items-center gap-1 text-[12.5px] text-[#647b96]" data-testid="link-back-waiting"><ArrowLeft size={12} />{t("nav.waiting")}</Link>;

  if (!ready || savedHref) return <SkeletonBlock className="mx-auto h-[600px] w-[148mm]" />;
  if (!trip) {
    return (
      <Page title={t("receipt.title")} actions={back}>
        <div className="sb-card"><EmptyState title={t("off.r.notFound")} text={t("off.r.notFoundText")} /></div>
      </Page>
    );
  }

  const print = async () => {
    setErr(null);
    setBusy(true);
    const op = await offline.logPrint(trip.recordOp ? { recordClientKey: trip.recordOp.clientKey } : { recordId: trip.record.id, about: trip.record });
    setBusy(false);
    // Like a saved record's receipt: a print that cannot be noted is not made.
    if (!op) return setErr(t("off.r.printFail"));
    window.print();
  };

  const n = NOTICE[trip.state];
  const canExit = can("records.exit") && !!trip.recordOp && trip.recordOp.state !== "closed" && !trip.record.exitAt;
  const notice = (
    <div className="no-print mb-3 space-y-2">
      <div className={cn("flex items-start gap-2 rounded-md border px-3 py-2 text-[12.5px]", n.cls)} data-testid="notice-waiting-state" data-state={trip.state}>
        <n.icon size={14} className="mt-px shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{t(n.key)}</p>
          {tripNotes(trip, session.user.id).map((x) => <p key={x} className="mt-0.5" data-testid="text-waiting-reason">{x}</p>)}
        </div>
        {canExit && <Btn onClick={() => setExitOpen(true)} testId="button-waiting-exit"><ExitIcon size={12} />{t("detail.registerExit")}</Btn>}
      </div>
      <div className="rounded-md border border-[#dce5ef] bg-[#fcfdff] px-3 py-2" data-testid="list-waiting-ops">
        <div className="sb-label mb-1">{t("off.w.what")}</div>
        <ul className="space-y-1 text-[12px] text-[#30465f]">
          {trip.ops.map((op) => (
            <li key={op.clientKey} className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="row-waiting-op" data-kind={op.kind} data-state={op.state}>
              <b>{t(KIND_LABEL[op.kind])}</b>
              <span>· {op.userName} · {fmtDT(op.occurredAt)}</span>
              <StatePill state={op.state} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );

  return (
    <>
      <ReceiptView
        back={back}
        record={trip.record}
        settings={settings.data}
        prints={trip.prints}
        onPrint={can("records.print") && trip.state !== "closed" ? () => void print() : null}
        busy={busy}
        error={err}
        notice={notice}
      />
      <ExitDialog record={exitOpen ? trip.record : null} onClose={() => setExitOpen(false)} />
    </>
  );
}
