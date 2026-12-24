import { useDepartment } from "@/lib/department";
import { Dwell } from "@/components/sb/dwell";
import { useOpenedRecord } from "@/lib/open-record";
import { useCompanyNames } from "@/lib/writing/scale-companies";
import { isWritingChange, writing } from "@/components/sb/writing-assist";
import { mappedWritingKind } from "@/lib/writing";
import { refreshScale } from "@/lib/live-updates";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ban, CheckCircle2, Download, LogOut as ExitIcon, MessageSquarePlus, Pencil, Plus, Printer, RotateCcw, Trash2, Truck, X } from "lucide-react";
import {
  useCancelRecord, useCreateCorrectionRequest, useDeleteRecord, useRestoreRecord, useSelectFinalWeights, useUpdateRecord,
  type RecordDetail, type RecordUpdate, type Direction, type ScaleReading, type TripRecord,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { OP_TYPES_SELECTABLE, useLabels } from "@/lib/meta";
import { EditProjectRows } from "@/components/sb/edit-project-rows";
import { hasCompletedWeighing, ticketMass } from "@workspace/scale";
import { apiBase, apiErrorMessage, apiStatus, fmtD, fmtDT, fmtKg, fmtNum, fromLocalInput, recordDisplayNo, toLocalInput } from "@/lib/format";
import { applyNameCapitals } from "@/lib/person-name";
import { validAmount, emptyEditLine, linesPayload, toEditLines, type EditLine } from "@/lib/record-lines";
import { getLang, t, tk } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, btnClass, EmptyState, ErrorState, Field, FormError, Input, KV, LinkBtn, Modal, ModalFooter, Page, Pill, Section, SkeletonBlock } from "@/components/sb/ui";
import { DirectionTag, StatusBadge } from "@/components/sb/records";
import { ExitDialog } from "@/components/sb/exit-dialog";
import { ProfileName } from "@/components/sb/profile";
import { RecordCargoSection } from "@/components/sb/cargo-link";

/** A record that reached the server noticeably later than it was written was kept on the post's computer in between. */
function keptOffline(r: { createdAt: string; receivedAt?: string | null }): boolean {
  return !!r.receivedAt && new Date(r.receivedAt).getTime() - new Date(r.createdAt).getTime() > 60_000;
}

export default function RecordDetailPage() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const search = useSearch();
  const created = new URLSearchParams(search).get("created") === "1";
  const { can, canAny, canOpenCorrections, session } = useAuth();
  const L = useLabels();
  const [, go] = useLocation();
  const { destination } = useDepartment();
  const qc = useQueryClient();
  const { toast } = useToast();

  const q = useOpenedRecord(id);
  const showHistory = can("records.history");

  const [exitOpen, setExitOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [corrOpen, setCorrOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [showCreated, setShowCreated] = useState(created);

  const restore = useRestoreRecord({request:{headers:{"X-Record-Version":String(q.data?.version)}}});
  const isSuper = session.user.role === "super_admin";

  const refresh = () => {
    void refreshScale(qc);
  };

  if (q.isLoading) {
    return (
      <Page title={t("detail.title", { id })}>
        <div className="grid gap-3 lg:grid-cols-[1fr_320px]"><SkeletonBlock className="h-[480px]" /><SkeletonBlock className="h-[300px]" /></div>
      </Page>
    );
  }
  if (q.isError || !q.data) {
    const nf = apiStatus(q.error) === 404;
    return (
      <Page title={t("detail.title", { id })}>
        <div className="sb-card">{nf ? <EmptyState title={t("detail.notFound")} action={<LinkBtn href={destination("/records")}>{t("nav.records")}</LinkBtn>} /> : <ErrorState onRetry={() => q.refetch()} />}</div>
      </Page>
    );
  }

  const r = q.data;
  const displayNo = recordDisplayNo(r, session.user.role);
  const admin = isSuper || session.user.role === "admin";
  const eventAt = r.entryAt ?? r.exitAt ?? r.operationDate;
  const eventDay = toLocalInput(eventAt).slice(0, 10);
  const mass = ticketMass(r, r.lines);
  const fromQuantity = mass.documentKg != null && r.documentWeightKg == null;
  const history = r.history;
  const isScale = r.operationType === "scale" || r.weightSource === "scale" || mass.netKg != null;
  const cancelled = r.status === "cancelled";
  // Fields this operation type does not use are hidden unless an older record still carries a value.
  const typeRules = L.meta?.fieldRules?.[r.operationType] ?? {};
  const shown = (key: string, value: unknown) => typeRules[key] !== "absent" || (value != null && value !== "");
  // Per-line document weights only come from older records and archive imports; the form enters one weight per record.
  const lineWeights = r.lines.some((l) => l.documentWeightKg != null);

  return (
    <Page
      title={<span className="flex flex-wrap items-center gap-3">{t("detail.title", { id: displayNo })}<span className="text-[20.5px] font-semibold tracking-[.3px] text-[#30465f]">{r.plateNumber}</span></span>}
      sub={
        <span className="flex flex-wrap items-center gap-2">
          <Link href={destination("/records")} className="inline-flex items-center gap-1 text-[#647b96]" data-testid="link-back-records"><ArrowLeft size={12} />{t("nav.records")}</Link>
          <span className="text-[#b1bfcd]">/</span>{L.op(r.operationType)} · {t("rec.version", { v: r.version })}
        </span>
      }
      actions={
        <>
          {r.isOnSite && can("records.exit") && !cancelled && <Btn variant="primary" onClick={() => setExitOpen(true)} testId="button-register-exit"><ExitIcon size={13} />{t("detail.registerExit")}</Btn>}
          {admin && r.id > 0 && (
            <a className={btnClass()} data-testid="link-record-pdf" href={`${apiBase}/records/${r.id}/pdf`} download>
              <Download size={13} />{getLang() === "ru" ? "Скачать PDF" : "PDF yüklə"}
            </a>
          )}
          {can("records.print") && <LinkBtn href={`/records/${r.id}/receipt`} testId="link-print"><Printer size={13} />{t("detail.print")}</LinkBtn>}
          {can("corrections.create") && !cancelled && <Btn onClick={() => setCorrOpen(true)} testId="button-correction"><MessageSquarePlus size={13} />{t("detail.correction")}</Btn>}
          {can("records.edit") && !cancelled && <Btn onClick={() => setEditOpen(true)} testId="button-edit"><Pencil size={13} />{t("common.edit")}</Btn>}
          {can("records.cancel") && !cancelled && <Btn variant="danger" onClick={() => setCancelOpen(true)} testId="button-cancel-record"><Ban size={13} />{t("detail.cancelRec")}</Btn>}
          {can("records.cancel") && cancelled && (
            <Btn
              onClick={() => restore.mutate({ id: r.id }, { onSuccess: () => { refresh(); toast({ title: t("detail.restoreDone") }); }, onError: (e) => toast({ title: apiErrorMessage(e), variant: "destructive" }) })}
              disabled={restore.isPending}
              testId="button-restore"
            >
              <RotateCcw size={13} />{t("detail.restore")}
            </Btn>
          )}
          {can("records.delete") && <Btn variant="danger" onClick={() => setDeleteOpen(true)} testId="button-delete-record"><Trash2 size={13} />{t("detail.delete")}</Btn>}
        </>
      }
    >
      {showCreated && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#bedfd2] bg-[#e8f7ef] px-4 py-3 text-[#227856]" data-testid="banner-created">
          <span className="flex items-center gap-2 text-[13.5px] font-semibold"><CheckCircle2 size={16} />{t("new.saved", { id: displayNo })}</span>
          <div className="flex flex-wrap items-center gap-2">
            {admin && eventDay && eventDay !== toLocalInput(r.createdAt).slice(0, 10) && (
              <LinkBtn href={`/records?dateFrom=${eventDay}&dateTo=${eventDay}`} testId="link-created-day">
                {getLang() === "ru" ? "Записи за" : "Günün qeydləri"} {fmtD(eventAt)}
              </LinkBtn>
            )}
            {can("records.print") && <LinkBtn href={`/records/${r.id}/receipt`} testId="link-created-print"><Printer size={13} />{t("detail.print")}</LinkBtn>}
            {canAny("records.create.scale", "records.create.other") && <LinkBtn href={`/records/new?type=${r.operationType}`} variant="primary" testId="link-created-new"><Plus size={13} />{t("nav.newRecord")}</LinkBtn>}
            <button onClick={() => setShowCreated(false)} className="p-1" aria-label={t("common.close")}><X size={14} /></button>
          </div>
        </div>
      )}

      {cancelled && (
        <div className="mb-3 rounded-lg border border-[#f0d6d3] bg-[#fdf3f2] px-4 py-3 text-[12.5px] text-[#a4413a]" data-testid="banner-cancelled">
          <b>{L.status("cancelled")}</b> · {t("detail.cancelledInfo", { who: r.cancelledByName ?? "—", when: fmtDT(r.cancelledAt) })}
          {r.cancelReason && <div className="mt-1 text-[#7a3a35]">{t("common.reason")}: {r.cancelReason}</div>}
        </div>
      )}

      <div className="sb-trip-detail grid grid-cols-1 gap-3 lg:grid-cols-[1fr_320px]">
        <div className="space-y-3">
          <section className="sb-card p-4">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              {r.isOnSite
                ? <Pill tone="onsite" testId="status-record"><span className="h-1.5 w-1.5 rounded-full bg-[#1e6fd9]" />{t("rec.onSite")} · <Dwell start={r.entryAt} /></Pill>
                : <StatusBadge record={r} />}
              {r.pendingRequestCount > 0 && <Pill tone="pending">{L.status("pending_check")} · {r.pendingRequestCount}</Pill>}
              <span className="ml-auto"><DirectionTag dir={r.direction} /></span>
            </div>
            <h3 className="mb-2 text-[11.5px] font-bold uppercase tracking-[1.2px] text-[#687d97]">{t("detail.trip")}</h3>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <KV label={t("rec.type")} value={L.op(r.operationType)} />
              <KV label={t("rec.direction")} value={L.dir(r.direction)} />
              <KV label={t("rec.entryAt")} value={fmtDT(r.entryAt)} testId="text-entryAt" />
              <KV label={t("rec.exitAt")} value={r.exitAt ? fmtDT(r.exitAt) : r.isOnSite ? t("new.openTrip") : "—"} testId="text-exitAt" />
              {r.origin === "historical_excel" && <KV label={t("hist.operationDate")} value={fmtD(r.operationDate)} testId="text-operation-date" />}
            </div>
            <div className="my-4 border-t border-[#e7edf4]" />
            <h3 className="mb-2 text-[11.5px] font-bold uppercase tracking-[1.2px] text-[#687d97]">{t("detail.vehicle")}</h3>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <KV label={t("rec.plate")} value={r.vehicleId && can("vehicles.view") ? <Link href={`/vehicles/${r.vehicleId}`} className="text-[#1e6fd9]">{r.plateNumber}</Link> : r.plateNumber} testId="text-plate" />
              <KV label={t("rec.make")} value={r.vehicleMake ?? "—"} />
              <KV label={t("rec.driver")} value={r.driverId && can("vehicles.view") ? <Link href={`/drivers/${r.driverId}`} className="text-[#1e6fd9]">{r.driverName}</Link> : r.driverName ?? "—"} />
              {shown("driverPhone", r.driverPhone) && <KV label={t("rec.driverPhone")} value={r.driverPhone ?? "—"} />}
            </div>
            <div className="my-4 border-t border-[#e7edf4]" />
            <h3 className="mb-2 text-[11.5px] font-bold uppercase tracking-[1.2px] text-[#687d97]">{t("detail.parties")}</h3>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
              <KV label={t("rec.sender")} value={r.senderCompanyName ?? "—"} />
              <KV label={t("rec.receiver")} value={r.receiverCompanyName ?? "—"} />
              <KV label={t("rec.project")} value={r.projectName ?? "—"} />
              {r.extraProjects?.map((project, i) => (
                <KV key={project.id} label={`${t("rec.project")} ${i + 2}`} value={project.name} />
              ))}
            </div>
            <div className="my-4 border-t border-[#e7edf4]" />
            <h3 className="mb-2 text-[11.5px] font-bold uppercase tracking-[1.2px] text-[#687d97]">{t("detail.docs")}</h3>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {r.receiptNo && <KV label={t("rec.receiptNo")} value={r.receiptNo} testId="text-receiptNo" />}
              {r.originalReceiptNo && <KV label={t("hist.originalReceipt")} value={r.originalReceiptNo} testId="text-original-receipt" />}
              <KV label={t("hist.origin")} value={tk("hist.origin", r.origin)} testId="text-record-origin" />
              <KV label={t("rec.documentNo")} value={r.documentNo ?? "—"} testId="text-documentNo" />
              {/* Entered before the indicator was connected; kept as it was, no longer asked for. */}
              {r.order1cNo && <KV label={t("rec.order1c")} value={r.order1cNo} />}
              {shown("receivedBy", r.receivedBy) && <KV label={t("rec.receivedBy")} value={r.receivedBy ?? "—"} />}
              <KV
                label={t("rec.operator")}
                value={r.createdByName ? (
                  <>
                    <ProfileName userId={r.createdById} name={r.createdByName} className="block" testId="button-record-creator" />
                    <span className="block truncate text-[12px] font-medium text-[#60758e]">{fmtDT(r.createdAt)}</span>
                  </>
                ) : fmtDT(r.createdAt)}
              />
              {/* Written at the post without connection and delivered later: both times are part of the record. */}
              {keptOffline(r) && <KV label={t("off.d.label")} value={t("off.d.receivedAt", { at: fmtDT(r.receivedAt) })} testId="text-record-received" />}
            </div>
            {r.note && <p className="mt-4 rounded-md bg-[#f4f7fb] px-3 py-2 text-[12.5px] text-[#30465f]"><span className="sb-label mr-2">{t("rec.note")}:</span>{r.note}</p>}
          </section>

          <Section title={t("detail.lines")} extra={<span className="text-[11.5px] text-[#7a8da4]">{r.lines.length}</span>}>
            {!r.lines.length ? <p className="px-4 pb-4 text-[12.5px] text-[#7a8da4]">—</p> : (
              <div className="overflow-x-auto">
                <table className="sb-table sb-figure-rows sb-goods-rows w-full">
                  <thead><tr><th className="px-4 py-2">#</th><th className="px-4">{t("rec.product")}</th><th className="px-4 text-right">{t("rec.quantity")}</th><th className="px-4">{t("rec.unit")}</th>{lineWeights && <th className="px-4 text-right">{t("rec.docWeight")}</th>}</tr></thead>
                  <tbody>
                    {r.lines.map((l, i) => (
                      <tr key={l.id} data-testid={`row-line-${l.id}`}>
                        <td className="px-4 py-2 text-[#8292a8]">{i + 1}</td>
                        <td className="px-4 font-semibold">{l.productName}</td>
                        <td className="px-4 text-right" data-caption={t("rec.quantity")}>{l.quantity ?? "—"}</td>
                        <td className="px-4" data-caption={t("rec.unit")}>{l.unitText ?? (l.unit ? L.unit(l.unit) : "—")}</td>
                        {lineWeights && <td className="px-4 text-right" data-caption={t("rec.docWeight")}>{fmtKg(l.documentWeightKg)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          {r.source && <Section title={t("hist.source")} testId="section-record-source">
            <div className="space-y-3 px-4 pb-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <KV label={t("imp.file")} value={r.source.fileName} />
                <KV label={t("hist.sheet")} value={r.source.sheetName ?? "—"} />
                <KV label={t("imp.row")} value={r.source.rowNo ?? "—"} />
              </div>
              {r.source.hasFile ? can("imports.run") && <a className="inline-block text-[13.5px] font-semibold text-[#1e6fd9]" href={`${apiBase}/imports/${r.source.sessionId}/file`} data-testid="link-record-source-file">{t("hist.originalFile")}</a> : <p className="text-[12.5px] text-[#60758e]">{t("hist.noFileSource")}</p>}
              <div className="overflow-x-auto"><table className="sb-table sb-figure-rows w-full"><thead><tr><th className="px-3 py-2">{t("imp.header")}</th><th className="px-3">{t("hist.original")}</th><th className="px-3">{t("hist.correction")}</th></tr></thead><tbody>
                {r.source.cells.map((cell, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2">{r.source!.headers[i] || `#${i + 1}`}</td>
                    <td data-caption={t("hist.original")} className="px-3 !whitespace-normal break-words">{cell || "—"}</td>
                    <td data-caption={t("hist.correction")} className="px-3 !whitespace-normal break-words">{r.source!.fixes?.[String(i)] ?? "—"}</td>
                  </tr>
                ))}
              </tbody></table></div>
            </div>
          </Section>}

          {showHistory && <Section title={t("detail.history")}>
            <div className="px-4 pb-4">
              {!history.length ? <p className="text-[12.5px] text-[#7a8da4]">{t("detail.noHistory")}</p> : (
                <ol className="relative space-y-4 border-l border-[#dce5ef] pl-5">
                  {[...history].sort((a, b) => b.version - a.version).map((h) => (
                    <li key={h.id} className="relative" data-testid={`history-${h.id}`}>
                      <span className={cn("absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full border-2 border-[#fcfdff]", h.changeType === "cancel" ? "bg-[#c4554f]" : h.changeType === "create" || h.changeType === "import" ? "bg-[#1e6fd9]" : "bg-[#7e9cc0]")} />
                      <div className="flex flex-wrap items-baseline gap-x-2 text-[12.5px]">
                        <b>{tk("change", h.changeType)}</b>
                        <span className="text-[#7a8da4]">v{h.version} · {h.changedByName ?? "—"} · {fmtDT(h.changedAt)}</span>
                      </div>
                      {h.reason && <p className="mt-0.5 text-[12px] text-[#5a6d83]">{t("common.reason")}: {h.reason}</p>}
                      {h.changes.length > 0 && (
                        <div className="mt-1.5 space-y-1">
                          {h.changes.map((c, i) => (
                            <div key={i} className="flex flex-wrap items-center gap-1.5 text-[12px]">
                              <span className="font-medium text-[#30465f]">{L.field(c.field)}:</span>
                              <span className="rounded bg-[#fbeceb] px-1.5 py-0.5 text-[#9b4c46] line-through decoration-[#c79b97]">{c.before ?? "—"}</span>
                              <span className="text-[#8396ac]">→</span>
                              <span className="rounded bg-[#e5f4ee] px-1.5 py-0.5 text-[#26775e]">{c.after ?? "—"}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </Section>}
        </div>

        <div className="space-y-3">
          {isScale ? (
            <section className="sb-trip-weight overflow-hidden rounded-lg border border-[#bad1ee] bg-[#f9fcff]" data-testid="panel-weights">
              <div className="border-b border-[#d8e5f4] bg-[#e9f2fe] px-4 py-3 text-[13.5px] font-bold">{t("detail.weights")}</div>
              <div className="sb-trip-mass space-y-2 p-3">
                <div className="flex items-center justify-between rounded-md border border-[#dbe7f5] bg-[#fcfdff] px-3 py-2"><span className="sb-label">{t("rec.gross")}</span><b className="text-[22.5px] tracking-[-.5px]" data-testid="text-gross">{fmtKg(r.grossKg)}</b></div>
                <div className="flex items-center justify-between rounded-md border border-[#dbe7f5] bg-[#fcfdff] px-3 py-2"><span className="sb-label">{t("rec.tare")}</span><b className="text-[22.5px] tracking-[-.5px]" data-testid="text-tare">{fmtKg(r.tareKg)}</b></div>
                <div className="rounded-md border border-[#c0d7f6] bg-[#e2efff] p-3">
                  <div className="flex items-center justify-between"><span className="text-[12.5px] font-semibold text-[#315b8e]">{t("rec.net")}</span><span className="text-[10px] text-[#7194bf]">{t("new.netFormula")}</span></div>
                  <div className="mt-2 text-right text-[34px] font-bold leading-none tracking-[-1.5px] text-[#1763c5]" data-testid="text-net">{fmtKg(mass.netKg)}</div>
                </div>
                <p className="text-[11.5px] text-[#6e86a3]">{t("rec.weightSource")}: <b>{fromQuantity ? t("rec.fromQuantity") : L.ws(r.weightSource)}</b></p>
              </div>
            </section>
          ) : (
            <section className="sb-trip-weight sb-card p-4" data-testid="panel-weights">
              <div className="sb-label">{t("rec.docWeight")}</div>
              <div className="mt-1 text-[28px] font-bold tracking-[-1px]">{fmtKg(mass.kg)}</div>
              <p className="mt-2 text-[11.5px] text-[#6e86a3]">{t("rec.weightSource")}: <b>{fromQuantity ? t("rec.fromQuantity") : L.ws(r.weightSource)}</b></p>
            </section>
          )}

          {isScale && <Readings record={r} onDone={refresh} />}

          {can("cargo.view") && <RecordCargoSection record={r} onDone={refresh} />}

          {(r.receiptPrints.length > 0 || (r.receiptNo && can("records.print"))) && (
            <Section title={t("pr.title")} extra={<span className="text-[11.5px] text-[#7a8da4]">{r.receiptPrints.length}</span>} testId="section-prints">
              <div className="space-y-1.5 px-4 pb-4">
                {!r.receiptPrints.length && <p className="text-[12.5px] text-[#7a8da4]">{t("pr.empty")}</p>}
                {r.receiptPrints.map((p, i) => (
                  <div key={p.id} className="flex items-baseline justify-between gap-2 text-[12.5px]" data-testid="row-print">
                    <b>{i === 0 ? t("pr.first") : t("pr.again")}</b>
                    <span className="min-w-0 truncate text-[12px] text-[#60758e]">{p.printedByName} · {fmtDT(p.printedAt)}</span>
                  </div>
                ))}
              </div>
            </Section>
          )}

          <Section title={t("detail.requests")} extra={<span className="text-[11.5px] text-[#7a8da4]">{r.correctionRequests.length}</span>}>
            <div className="space-y-2 px-4 pb-4">
              {!r.correctionRequests.length && <p className="text-[12.5px] text-[#7a8da4]">{t("detail.noRequests")}</p>}
              {r.correctionRequests.map((c) => (
                <div key={c.id} className="rounded-md border border-[#e3eaf3] p-2.5" data-testid={`request-${c.id}`}>
                  <div className="flex items-center justify-between gap-2">
                    <b className="text-[12.5px]">{c.fieldLabel}</b>
                    <Pill tone={c.status}>{t(`corr.${c.status}` as "corr.pending")}</Pill>
                  </div>
                  <div className="mt-1 text-[12px]"><span className="text-[#9b4c46]">{c.beforeValue ?? "—"}</span> → <span className="text-[#26775e]">{c.afterValue ?? "—"}</span></div>
                  <p className="mt-1 text-[11.5px] text-[#6f8298]">{c.reason}</p>
                  <p className="mt-1 text-[10.5px] text-[#8a9bb0]">{c.requestedByName} · {fmtDT(c.createdAt)}</p>
                </div>
              ))}
              {canOpenCorrections && r.correctionRequests.length > 0 && <Link href="/corrections" className="block text-[11.5px] font-semibold text-[#1e6fd9]">{t("nav.corrections")} →</Link>}
            </div>
          </Section>

          {r.isOnSite && can("records.exit") && !cancelled && (
            <button onClick={() => setExitOpen(true)} className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#c6daf3] bg-[#e4effd] py-3 text-[13.5px] font-semibold text-[#1763c5]" data-testid="button-register-exit-side">
              <Truck size={15} />{t("detail.registerExit")}
            </button>
          )}
        </div>
      </div>

      {exitOpen && <ExitDialog record={r} onClose={() => setExitOpen(false)} />}
      {cancelOpen && <CancelDialog version={r.version} open={cancelOpen} onClose={() => setCancelOpen(false)} id={r.id} onDone={refresh} logged={!isSuper} />}
      {deleteOpen && <DeleteDialog version={r.version} open={deleteOpen} onClose={() => setDeleteOpen(false)} id={r.id} onDone={() => { refresh(); go("/records"); }} />}
      {corrOpen && <CorrectionDialog open onClose={() => setCorrOpen(false)} record={r} displayNo={displayNo} onDone={refresh} />}
      {editOpen && <EditDialog record={r} onClose={() => setEditOpen(false)} onDone={refresh} logged={!isSuper} />}
    </Page>
  );
}

/**
 * Every weight the indicator gave for this record, oldest first: the first
 * measurement, the later ones and the Brutto–Tara pair the calculation uses.
 * Nothing here can be typed or removed; a user who may edit records can only
 * choose another stored reading as the final one.
 */
function Readings({ record: r, onDone }: { record: RecordDetail; onDone: () => void }) {
  const { can } = useAuth();
  const { toast } = useToast();
  const m = useSelectFinalWeights({ request: { priority: "high" } });
  const chosenAt = useRef(r.version);
  const [pick, setPick] = useState<ScaleReading | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const mayChoose = r.operationType === "scale" && can("records.edit") && r.status !== "cancelled";
  const readings = [...r.readings].sort((a, b) => a.readAt.localeCompare(b.readAt) || a.id - b.id);
  const close = () => { setPick(null); setErr(null); };

  const choose = () => {
    if (!pick) return;
    setErr(null);
    m.mutate(
      { id: r.id, data: { version: chosenAt.current, ...(pick.kind === "gross" ? { grossReadingId: pick.id } : { tareReadingId: pick.id }) } },
      {
        onSuccess: () => { onDone(); toast({ title: t("rd.chosen") }); close(); },
        onError: (e) => { if (apiStatus(e) === 409) onDone(); setErr(apiErrorMessage(e)); },
      },
    );
  };

  return (
    <Section title={t("rd.title")} extra={<span className="text-[11.5px] text-[#7a8da4]">{readings.length}</span>} testId="section-readings">
      <div className="space-y-2 px-4 pb-4">
        {!readings.length && <p className="text-[12.5px] text-[#7a8da4]">{t("rd.empty")}</p>}
        {readings.map((x) => (
          <div key={x.id} className={cn("rounded-md border p-2.5", x.isFinal ? "border-[#c0d7f6] bg-[#f3f8ff]" : "border-[#e3eaf3]")} data-testid="row-reading" data-final={x.isFinal ? "1" : "0"}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-semibold">
                {tk("rd.kind", x.kind)}
                {x.isInitial && <span className="rounded bg-[#edf0f5] px-1.5 py-px text-[10px] font-semibold text-[#5a6d83]">{t("rd.initial")}</span>}
                {x.isFinal && <span className="rounded bg-[#dbe9fd] px-1.5 py-px text-[10px] font-semibold text-[#1763c5]">{t("rd.final")}</span>}
              </span>
              <b className="whitespace-nowrap text-[17px] tracking-[-.3px]">{fmtKg(x.weightKg)} <span className="text-[10.5px] font-medium text-[#7b8ea6]">{t("common.kg")}</span></b>
            </div>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 truncate text-[11.5px] text-[#6f8298]">{t("rd.by", { who: x.operatorName, when: fmtDT(x.readAt) })}</span>
              {mayChoose && !x.isFinal && (
                <button type="button" onClick={() => { chosenAt.current = r.version; setPick(x); }} className="text-[11.5px] font-semibold text-[#1e6fd9]" data-testid="button-choose-reading">{t("rd.choose")}</button>
              )}
            </div>
          </div>
        ))}
      </div>
      <Modal open={!!pick} onClose={close} title={t("rd.chooseTitle")} description={`#${r.id} · ${r.plateNumber}`}>
        <p className="text-[13.5px] leading-relaxed text-[#30465f]" data-testid="text-choose-reading">
          {pick ? t("rd.chooseText", { kind: tk("rd.kind", pick.kind), kg: fmtKg(pick.weightKg) }) : ""}
        </p>
        <FormError message={err} />
        <ModalFooter>
          <Btn onClick={close}>{t("common.cancel")}</Btn>
          <Btn variant="primary" onClick={choose} disabled={m.isPending} testId="button-confirm-reading">{t("common.confirm")}</Btn>
        </ModalFooter>
      </Modal>
    </Section>
  );
}

function CancelDialog({ version, open, onClose, id, onDone, logged }: { version: number; open: boolean; onClose: () => void; id: number; onDone: () => void; logged: boolean }) {
  const { toast } = useToast();
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const m = useCancelRecord({request:{headers:{"X-Record-Version":String(useRef(version).current)}}});
  const submit = () => {
    if (reason.trim().length < 3) return setErr(t("common.required"));
    m.mutate({ id, data: { reason: reason.trim() } }, {
      onSuccess: () => { onDone(); toast({ title: t("detail.cancelDone") }); setReason(""); onClose(); },
      onError: (e) => setErr(apiErrorMessage(e)),
    });
  };
  return (
    <Modal open={open} onClose={onClose} title={t("detail.cancelTitle")} description={t("detail.cancelText")}>
      <Field label={t("common.reason")} required hint={logged ? t("detail.logged") : undefined}>
        <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="sb-input" {...writing("text")} data-testid="input-cancel-reason" autoFocus />
      </Field>
      <FormError message={err} />
      <ModalFooter>
        <Btn onClick={onClose}>{t("common.cancel")}</Btn>
        <Btn variant="danger" onClick={submit} disabled={m.isPending} testId="button-confirm-cancel"><Ban size={13} />{t("detail.cancelRec")}</Btn>
      </ModalFooter>
    </Modal>
  );
}

function DeleteDialog({ version, open, onClose, id, onDone }: { version: number; open: boolean; onClose: () => void; id: number; onDone: () => void }) {
  const { toast } = useToast();
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const m = useDeleteRecord({request:{headers:{"X-Record-Version":String(useRef(version).current)}}});
  return (
    <Modal open={open} onClose={onClose} title={t("detail.deleteTitle")} description={t("detail.deleteText", { id })}>
      <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={String(id)} data-writing-off="" data-testid="input-delete-confirm" autoFocus />
      <FormError message={err} />
      <ModalFooter>
        <Btn onClick={onClose}>{t("common.cancel")}</Btn>
        <Btn
          variant="danger"
          disabled={confirm.trim() !== String(id) || m.isPending}
          onClick={() => m.mutate({ id }, { onSuccess: () => { toast({ title: t("detail.deleteDone") }); onClose(); onDone(); }, onError: (e) => setErr(apiErrorMessage(e)) })}
          testId="button-confirm-delete"
        >
          <Trash2 size={13} />{t("detail.delete")}
        </Btn>
      </ModalFooter>
    </Modal>
  );
}

function currentValue(r: TripRecord, field: string): string {
  const map: Record<string, unknown> = {
    ...r,
    senderCompany: r.senderCompanyName,
    receiverCompany: r.receiverCompanyName,
    project: r.projectName,
    productName: r.lines[0]?.productName,
    quantity: r.lines[0]?.quantity,
    unit: r.lines[0]?.unit,
  };
  const v = map[field];
  if (v == null) return "";
  if ((field === "entryAt" || field === "exitAt") && typeof v === "string") return fmtDT(v);
  return String(v);
}

function CorrectionDialog({ open, onClose, record, displayNo, onDone }: { open: boolean; onClose: () => void; record: RecordDetail; displayNo: number; onDone: () => void }) {
  const L = useLabels();
  const { toast } = useToast();
  const fields = L.meta?.correctableFields ?? [];
  const [field, setField] = useState("");
  const kind = mappedWritingKind(field);
  const companies = useCompanyNames(open && (kind === "company" || kind === "text"));
  const [val, setVal] = useState("");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const openedVersion = useRef(record.version).current;
  const m = useCreateCorrectionRequest({request:{headers:{"X-Record-Version":String(openedVersion)}}});
  useEffect(() => { if (open) { setField(fields[0] ?? ""); setVal(""); setReason(""); setErr(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const isDate = field === "entryAt" || field === "exitAt";
  const submit = () => {
    if (!field || reason.trim().length < 3) return setErr(t("common.required"));
    const afterValue = isDate ? fromLocalInput(val) : val.trim() || null;
    m.mutate({ data: { recordId: record.id, field, afterValue, reason: reason.trim() } }, {
      onSuccess: () => { toast({ title: t("detail.corrSent") }); onDone(); onClose(); },
      onError: (e) => setErr(apiErrorMessage(e)),
    });
  };
  return (
    <Modal open={open} onClose={onClose} title={t("detail.corrTitle")} description={`#${displayNo} · ${record.plateNumber}`}>
      <div className="space-y-3">
        <Field label={t("detail.corrField")} required>
          <select value={field} onChange={(e) => { setField(e.target.value); setVal(""); }} className="sb-input" data-testid="select-corr-field">
            {fields.map((f) => <option key={f} value={f}>{L.field(f)}</option>)}
          </select>
        </Field>
        <div className="rounded-md bg-[#f4f7fb] px-3 py-2 text-[12.5px]"><span className="sb-label mr-2">{t("detail.corrCurrent")}:</span><b>{currentValue(record, field) || "—"}</b></div>
        <Field label={t("detail.corrNew")}>
          {field === "direction" ? (
            <select value={val} onChange={(e) => setVal(e.target.value)} className="sb-input" data-testid="select-corr-value">
              <option value="">—</option>{["in", "out", "internal"].map((d) => <option key={d} value={d}>{L.dir(d)}</option>)}
            </select>
          ) : field === "unit" ? (
            <select value={val} onChange={(e) => setVal(e.target.value)} className="sb-input" data-testid="select-corr-value">
              <option value="">—</option>{(L.meta?.units ?? []).map((u) => <option key={u.key} value={u.key}>{u.label}</option>)}
            </select>
          ) : (
            <Input type={isDate ? "datetime-local" : "text"} value={val} onChange={(e) => setVal(e.target.value)} {...writing(kind, kind === "company" || kind === "text" ? companies.index : undefined)} data-testid="input-corr-value" />
          )}
        </Field>
        <Field label={t("common.reason")} required>
          <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="sb-input" {...writing("text")} data-testid="input-corr-reason" />
        </Field>
      </div>
      <FormError message={err} />
      <ModalFooter>
        <Btn onClick={onClose}>{t("common.cancel")}</Btn>
        <Btn variant="primary" onClick={submit} disabled={m.isPending} testId="button-send-correction">{t("detail.correction")}</Btn>
      </ModalFooter>
    </Modal>
  );
}


function EditDialog({ record: r, onClose, onDone, logged }: { record: RecordDetail; onClose: () => void; onDone: () => void; logged: boolean }) {
  const L = useLabels();
  const { toast } = useToast();
  const m = useUpdateRecord();
  const { session } = useAuth();
  const admin = session.user.role === "admin" || session.user.role === "super_admin";
  const [operationType, setOperationType] = useState(r.operationType);
  const [additionalProjectNames, setAdditionalProjectNames] = useState(() => r.extraProjects?.map(x => x.name) ?? []);
  const companies = useCompanyNames();
  const startVersion = useRef(r.version).current;
  const [rejected, setConflict] = useState(false);
  const conflict = rejected || r.version !== startVersion;
  const [err, setErr] = useState<string | null>(null);
  const s = (v: string | number | null | undefined) => (v == null ? "" : String(v));
  const [f, setF] = useState({
    vehicleMake: s(r.vehicleMake), direction: s(r.direction), entryAt: toLocalInput(r.entryAt), exitAt: toLocalInput(r.exitAt), plateNumber: r.plateNumber,
    driverName: s(r.driverName), driverPhone: s(r.driverPhone), senderCompanyName: s(r.senderCompanyName), receiverCompanyName: s(r.receiverCompanyName),
    projectName: s(r.projectName), documentNo: s(r.documentNo),
    documentWeightKg: s(r.documentWeightKg), receivedBy: s(r.receivedBy), note: s(r.note),
  });
  // The driver's name before the keystroke being handled (see `applyNameCapitals`).
  const driverBefore = useRef(f.driverName);
  const [lines, setLines] = useState<EditLine[]>(() => toEditLines(r.lines));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const n = (v: string) => (v.trim() ? Number(v.replace(/\s/g, "").replace(",", ".")) : null);
  const o = (v: string) => (v.trim() ? v.trim() : null);
  const historical = r.origin === "historical_excel" || r.status === "archive_import";
  const canSwitchScale = historical || hasCompletedWeighing(r);
  const changingType = operationType !== r.operationType;
  const fixedDirection = operationType === "release_act" ? "out" : operationType === "entry_decl" ? "in" : null;
  const direction = fixedDirection ?? f.direction;
  const useIndicator = !historical && r.weightSource === "scale";
  const rules = L.meta?.fieldRules?.[operationType];
  const noDocument = !historical && (operationType === "scale" || operationType === "machinery");
  const noDocWeight = noDocument || useIndicator;
  const requiredExit = !historical && operationType !== "scale" && (direction === "out" || useIndicator);
  const requiredEntry = !historical && (operationType === "scale" || direction !== "out");
  const ru = getLang() === "ru";
  const typeHint = canSwitchScale ? undefined : r.operationType === "scale"
    ? (ru ? "Сначала завершите взвешивание и оформите выезд." : "Növü dəyişmək üçün əvvəlcə tərəzi çəkisini və çıxışı tamamlayın.")
    : (ru ? "Без показаний индикатора выберите «Весовая квитанция» для бумажного документа." : "İndikator ölçüləri olmayan kağız sənəd üçün «Tərəzi qəbzi» seçin.");

  const submit = () => {
    if (conflict || m.isPending) return;
    setErr(null);
    if (lines.some(l => !l.productName.trim())) {
      setErr(ru ? "Заполните наименование товара или удалите пустую строку." : "Malın adını yazın və ya boş sətri silin.");
      return;
    }
    if (noDocument && f.documentNo.trim()) {
      setErr(ru ? "Для выбранного типа уберите номер документа." : "Seçilmiş növ üçün sənəd nömrəsini silin.");
      return;
    }
    if (noDocWeight && (f.documentWeightKg.trim() || lines.some(l => l.documentWeightKg.trim()))) {
      setErr(ru ? "Для выбранного типа уберите вес по документу." : "Seçilmiş növ üçün sənəd üzrə çəkini silin.");
      return;
    }
    if (!validAmount(f.documentWeightKg) || lines.some(l => !validAmount(l.quantity) || !validAmount(l.documentWeightKg))) {
      setErr(t("rec.massError"));
      return;
    }
    const data: RecordUpdate = {
      version: startVersion,
      ...(admin && changingType ? { operationType } : {}),
      direction: (direction || null) as Direction | null,
      // A minute-precision control must not truncate the original seconds.
      ...(f.entryAt !== toLocalInput(r.entryAt) ? { entryAt: fromLocalInput(f.entryAt) } : {}),
      ...(f.exitAt !== toLocalInput(r.exitAt) ? { exitAt: fromLocalInput(f.exitAt) } : {}),
      ...(f.plateNumber !== r.plateNumber ? { plateNumber: f.plateNumber.trim().toUpperCase() } : {}),
      ...(f.vehicleMake !== s(r.vehicleMake) ? { vehicleMake: o(f.vehicleMake) } : {}),
      ...(f.driverName !== s(r.driverName) ? { driverName: o(f.driverName) } : {}),
      ...(f.driverPhone !== s(r.driverPhone) ? { driverPhone: o(f.driverPhone) } : {}),
      ...(f.senderCompanyName !== s(r.senderCompanyName) ? { senderCompanyName: o(f.senderCompanyName) } : {}),
      ...(f.receiverCompanyName !== s(r.receiverCompanyName) ? { receiverCompanyName: o(f.receiverCompanyName) } : {}),
      ...(f.projectName !== s(r.projectName) ? { projectName: o(f.projectName) } : {}),
      ...(JSON.stringify(additionalProjectNames) !== JSON.stringify(r.extraProjects?.map(x => x.name) ?? [])
        ? { additionalProjectNames: additionalProjectNames.map(x => x.trim()).filter(Boolean) } : {}),
      ...(f.documentNo !== s(r.documentNo) ? { documentNo: o(f.documentNo) } : {}),
      ...(f.documentWeightKg !== s(r.documentWeightKg) ? { documentWeightKg: n(f.documentWeightKg) } : {}),
      ...(f.receivedBy !== s(r.receivedBy) ? { receivedBy: o(f.receivedBy) } : {}),
      ...(f.note !== s(r.note) ? { note: o(f.note) } : {}),
      ...(JSON.stringify(lines) !== JSON.stringify(toEditLines(r.lines)) ? { lines: linesPayload(lines) } : {}),
    };
    m.mutate({ id: r.id, data }, {
      onSuccess: () => { toast({ title: t("common.saved") }); onDone(); onClose(); },
      onError: (e) => {
        if (apiStatus(e) === 409 && (e as { data?: { versionConflict?: boolean } }).data?.versionConflict) setConflict(true);
        else setErr(apiErrorMessage(e));
      },
    });
  };

  return (
    <Modal open onClose={onClose} title={t("detail.editTitle")} description={`#${r.id} · ${L.op(r.operationType)} · v${startVersion}`} wide>
      {conflict && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-[#f0dfb8] bg-[#fff8e8] px-3 py-2 text-[12.5px] text-[#8a5f12]" data-testid="notice-conflict">
          {t("detail.conflict")}
          <Btn onClick={() => { onDone(); onClose(); }} testId="button-reload">{t("detail.reload")}</Btn>
        </div>
      )}
      <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
        <div className="sb-trip-edit grid grid-cols-2 gap-3 md:grid-cols-4">
          {admin && (
            <Field label={t("rec.type")} span="col-span-2" required hint={typeHint}>
              <select value={operationType} className="sb-input" data-testid="edit-operation-type"
                onChange={e => { setOperationType(e.target.value as RecordDetail["operationType"]); setErr(null); }}>
                {r.operationType === "unassigned" && <option value="unassigned">{L.op("unassigned")}</option>}
                {OP_TYPES_SELECTABLE.map(type => <option key={type} value={type}
                  disabled={!canSwitchScale && (type === "scale") !== (r.operationType === "scale")}>{L.op(type)}</option>)}
              </select>
            </Field>
          )}
          <Field label={t("rec.direction")} span="col-span-2" required={!historical}>
            <select value={direction} disabled={!!fixedDirection} onChange={set("direction")} className="sb-input" data-testid="edit-direction">{historical && <option value="">—</option>}{["in", "out", "internal"].map((d) => <option key={d} value={d}>{L.dir(d)}</option>)}</select>
          </Field>
          {useIndicator && operationType !== "scale" && (
            <p role="status" className="col-span-full rounded-md bg-[#e9f2fe] px-3 py-2 text-xs text-[#315b8e]">
              {ru ? "Номер квитанции и показания весов сохранятся. В отчётах вес будет учтён один раз."
                : "Qəbz nömrəsi və tərəzi ölçüləri saxlanılır. Çəki hesabatda bir dəfə hesablanır."}
            </p>
          )}
          <Field label={t("rec.entryAt")} required={requiredEntry}><Input type="datetime-local" value={f.entryAt} onChange={set("entryAt")} data-testid="edit-entryAt" /></Field>
          <Field label={t("rec.exitAt")} required={requiredExit}><Input type="datetime-local" value={f.exitAt} onChange={set("exitAt")} data-testid="edit-exitAt" /></Field>
          <Field label={t("rec.plate")}><Input value={f.plateNumber} onChange={set("plateNumber")} data-writing-off="" data-testid="edit-plate" /></Field>
          <Field label={t("rec.make")}><Input value={f.vehicleMake} onChange={set("vehicleMake")} data-writing-off="" data-testid="edit-make" /></Field>
          <Field label={t("rec.driver")} span="col-span-2">
            <Input
              value={f.driverName}
              onChange={(e) => {
                const fixed = isWritingChange(e.currentTarget) ? e.currentTarget.value : applyNameCapitals(e, driverBefore.current);
                driverBefore.current = fixed;
                setF((p) => ({ ...p, driverName: fixed }));
              }}
              autoCapitalize="words"
              {...writing("person")} data-testid="edit-driver"
            />
          </Field>
          <Field label={t("rec.driverPhone")} span="col-span-2"><Input value={f.driverPhone} onChange={set("driverPhone")} data-writing-off="" data-testid="edit-phone" /></Field>
          <Field label={t("rec.sender")} span="col-span-2"><Input value={f.senderCompanyName} onChange={set("senderCompanyName")} {...writing("company", companies.index)} data-testid="edit-sender" /></Field>
          <Field label={t("rec.receiver")} span="col-span-2"><Input value={f.receiverCompanyName} onChange={set("receiverCompanyName")} {...writing("company", companies.index)} data-testid="edit-receiver" /></Field>
          <Field label={t("rec.project")} span="col-span-2"><Input value={f.projectName} onChange={set("projectName")} {...writing("project")} data-testid="edit-project" /></Field>
          <EditProjectRows names={additionalProjectNames} onChange={setAdditionalProjectNames} />
          {(!noDocument || f.documentNo) && (
            <Field label={t("rec.documentNo")} required={!historical && rules?.documentNo === "required" && (operationType !== "invoice" || !!r.documentNo)}>
              <Input value={f.documentNo} onChange={set("documentNo")} data-writing-off="" data-testid="edit-docno" />
            </Field>
          )}
          {(!noDocWeight || f.documentWeightKg) && (
            <Field label={t("rec.docWeight")}><Input value={f.documentWeightKg} onChange={set("documentWeightKg")} className="text-right" data-writing-off="" data-testid="edit-docweight" /></Field>
          )}
          <Field label={t("rec.receivedBy")} span="col-span-2"><Input value={f.receivedBy} onChange={set("receivedBy")} {...writing("person")} data-testid="edit-receivedby" /></Field>
        </div>
        <div>
          <div className="sb-label mb-1">{t("detail.lines")}</div>
          <div className="space-y-2">
            {lines.map((l, i) => (
              <div key={i} className="sb-trip-line-edit grid grid-cols-[1fr_70px_90px_90px_24px] gap-2">
                <label className="contents">
                  <span className="hidden">{t("rec.product")}</span>
                  <Input {...writing("material")} value={l.productName} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, productName: e.target.value } : x)))} placeholder={t("rec.product")} data-testid={`edit-line-product-${i}`} />
                </label>
                <label className="contents">
                  <span className="hidden">{t("rec.quantity")}</span>
                  <Input inputMode="decimal" value={l.quantity} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} placeholder={t("rec.quantity")} className="text-right" />
                </label>
                <label className="contents">
                  <span className="hidden">{t("rec.unit")}</span>
                  <select value={l.unit} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))} className="sb-input">
                    {/* A historical line whose unit is not one of the panel's units: the source spelling stands for "none chosen". */}
                    <option value="">{l.unitText !== null && l.sourceUnit === "" ? l.unitText : "—"}</option>{(L.meta?.units ?? []).map((u) => <option key={u.key} value={u.key}>{u.key === l.sourceUnit && l.unitText !== null ? l.unitText : u.label}</option>)}
                  </select>
                </label>
                <label className="contents">
                  <span className="hidden">{t("rec.docWeight")}</span>
                  <Input inputMode="decimal" disabled={noDocWeight && !l.documentWeightKg} value={l.documentWeightKg} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, documentWeightKg: e.target.value } : x)))} placeholder={t("common.kg")} className="text-right" />
                </label>
                <button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} disabled={lines.length <= 1} className="text-[#b45b58] disabled:opacity-30" aria-label={t("new.removeLine")}><Trash2 size={13} /></button>
              </div>
            ))}
          </div>
          <button type="button" onClick={() => setLines((ls) => [...ls, emptyEditLine()])} className="sb-trip-add-line mt-1.5 text-[11.5px] font-semibold text-[#1e6fd9]">{t("new.addLine")}</button>
        </div>
        <Field label={t("rec.note")} hint={logged ? t("detail.logged") : undefined}><textarea rows={2} value={f.note} onChange={set("note")} className="sb-input" {...writing("text", companies.index)} data-testid="edit-note" /></Field>
      </div>
      <FormError message={err} />
      <ModalFooter>
        <Btn onClick={onClose}>{t("common.cancel")}</Btn>
        <Btn variant="primary" onClick={submit} disabled={m.isPending || conflict} testId="button-save-edit">{t("common.save")}</Btn>
      </ModalFooter>
    </Modal>
  );
}
