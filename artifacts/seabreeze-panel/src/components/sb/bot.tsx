import { templateIndex } from "@/lib/registration-template-search";
import { searchWriting } from "@/components/sb/writing-assist";
import { useFilterDraft } from "@/lib/debounced-filter";
import { SearchField } from "@/components/sb/search-field";
import { useMemo, useState, type ReactNode } from "react";
import { Download, Eye, FileText, Image as ImageIcon, Search, X } from "lucide-react";
import type { BotMedia, BotRequest, BotSender } from "@workspace/api-client-react";
import { apiBase, fmtDT } from "@/lib/format";
import { t, tk } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, Field, Input, Modal } from "@/components/sb/ui";

/** Protected, cookie-checked routes of the server; never a public address. */
export const mediaViewUrl = (id: number) => `${apiBase}/bot/media/${id}`;
export const mediaDownloadUrl = (id: number) => `${apiBase}/bot/media/${id}/download`;

/** A release act that all three first approvers have approved still waits for the final decision: its pending status is shown as such. */
export const requestStatusKey = (r: { status: string; requestType: string }) => (r.status === "pending" && (r.requestType === "release_act" || r.requestType === "leadership_act") ? "awaiting_final" : r.status);
/** The Mərkəzi Anbar status line: who the request waits for, or how it ended (the same request number all along). */
export const warehouseStatusKey = (r: { status: string; waitingFor?: string | null }) => {
  if (r.status === "approved") return "wh.req.state.approved" as const;
  if (r.status === "cancelled") return "wh.req.state.cancelled" as const;
  return r.waitingFor === "chief" ? "wh.req.state.chief" as const : r.waitingFor === "leadership" ? "wh.req.state.leadership" as const : r.waitingFor === "final" ? "wh.req.state.final" as const : "wh.req.state.pending" as const;
};
export const dash = (v: string | null | undefined) => (v && v.trim() ? v : "—");

export function fmtSize(n: number): string {
  if (n < 1024) return t("bot.media.bytes", { n });
  if (n < 1024 * 1024) return t("bot.media.kb", { n: (n / 1024).toFixed(1) });
  return t("bot.media.mb", { n: (n / 1024 / 1024).toFixed(1) });
}

export function senderName(s: BotSender) {
  return `${s.firstName} ${s.lastName}`.trim();
}

export function Info({ label, children, testId, className }: { label: string; children: ReactNode; testId?: string; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="sb-label text-[11.5px]">{label}</div>
      <div className="mt-0.5 break-words text-[13.5px] font-semibold leading-[1.45]" data-testid={testId}>{children}</div>
    </div>
  );
}

const isImage = (m: BotMedia) => m.mimeType.startsWith("image/");
const isPdf = (m: BotMedia) => m.mimeType === "application/pdf";

/** A thumbnail / file tile that opens the image or PDF in a viewer; download goes through the protected route. */
export function MediaTile({ media, label }: { media: BotMedia; label?: string }) {
  const [open, setOpen] = useState(false);
  const viewable = isImage(media) || isPdf(media);
  return (
    <div className="flex w-full min-w-0 flex-col overflow-hidden rounded-md border border-[#dce5ef] bg-[#f7fafd] sm:w-[200px]" data-testid={`media-${media.id}`}>
      <button
        type="button"
        onClick={() => viewable && setOpen(true)}
        className="relative flex h-[120px] items-center justify-center bg-[#eaf1f9] text-[#6f93c4]"
        data-testid={`button-media-open-${media.id}`}
        disabled={!viewable}
      >
        {isImage(media) ? (
          <img src={mediaViewUrl(media.id)} alt={media.caption || t("bot.media.file")} className="h-full w-full object-cover" loading="lazy" />
        ) : isPdf(media) ? <FileText size={30} strokeWidth={1.4} /> : <ImageIcon size={30} strokeWidth={1.4} />}
        {viewable && <span className="absolute right-1.5 top-1.5 rounded bg-[#0b1f3a]/70 p-1 text-[#f4f8fd]"><Search size={11} /></span>}
      </button>
      <div className="space-y-1 px-2.5 py-2">
        {label && <div className="text-[11.5px] font-bold uppercase tracking-[.8px] text-[#1e6fd9]">{label}</div>}
        <div className="line-clamp-2 text-[12.5px] font-medium" data-testid={`text-media-caption-${media.id}`}>{dash(media.caption)}</div>
        <div className="text-[11.5px] text-[#788da7]">{fmtDT(media.createdAt)} · {fmtSize(media.size)}</div>
        <div className="flex gap-1.5 pt-1">
          <a href={mediaViewUrl(media.id)} target="_blank" rel="noopener noreferrer" className="inline-flex h-7 items-center gap-1 rounded border border-[#d7e1ed] bg-[#fcfdff] px-2 text-[12px] font-semibold text-[#30465f] hover:bg-[#eaf2fc]" data-testid={`link-media-view-${media.id}`}>
            <Eye size={11} />{t("bot.media.view")}
          </a>
          <a href={mediaDownloadUrl(media.id)} className="inline-flex h-7 items-center gap-1 rounded border border-[#d7e1ed] bg-[#fcfdff] px-2 text-[12px] font-semibold text-[#30465f] hover:bg-[#eaf2fc]" data-testid={`link-media-download-${media.id}`}>
            <Download size={11} />{t("bot.media.download")}
          </a>
        </div>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title={media.caption || t("bot.media.file")} wide>
        {isImage(media) ? (
          <img src={mediaViewUrl(media.id)} alt={media.caption || t("bot.media.file")} className="max-h-[75dvh] w-full rounded object-contain" data-testid="img-media-large" />
        ) : (
          <iframe src={mediaViewUrl(media.id)} title={media.caption || t("bot.media.file")} className="h-[75dvh] w-full rounded border border-[#dce5ef]" data-testid="frame-media-pdf" />
        )}
      </Modal>
    </div>
  );
}

export type DateFilter = { search: string; dateFrom: string; dateTo: string };

export function FilterBar({ initial, onApply, placeholder, items }: { items?: readonly BotRequest[]; initial: DateFilter; onApply: (v: DateFilter) => void; placeholder: string }) {
  const { draft: value, change: onChange, flush } = useFilterDraft(initial, onApply);
  const searchNames = useMemo(() => templateIndex((items ?? []).flatMap(r =>
    [r.sender.company ?? "", r.project ?? "", r.material ?? "", r.destination ?? ""]), [], "senders"), [items]);
  const empty = !value.search && !value.dateFrom && !value.dateTo;
  return (
    <div className="sb-card mb-3 grid grid-cols-1 gap-3 p-3 sm:grid-cols-[1fr_150px_150px_auto] sm:items-end">
      <div className="min-w-0">
        <label className="sb-label mb-1 block" htmlFor="bot-filter-search">{t("bot.req.search")}</label>
        <SearchField {...searchWriting("query", searchNames)} id="bot-filter-search" className="w-full" value={value.search} onCommit={flush} placeholder={placeholder} onChange={search => onChange({ ...value, search })} testId="input-search" />
      </div>
      <Field label={t("bot.req.dateFrom")}>
        <Input type="date" value={value.dateFrom} onChange={(e) => onChange({ ...value, dateFrom: e.target.value })} data-testid="input-date-from" />
      </Field>
      <Field label={t("bot.req.dateTo")}>
        <Input type="date" value={value.dateTo} onChange={(e) => onChange({ ...value, dateTo: e.target.value })} data-testid="input-date-to" />
      </Field>
      <Btn disabled={empty} onClick={() => onChange({ search: "", dateFrom: "", dateTo: "" })} testId="button-clear-filter">
        <X size={12} />{t("bot.req.clear")}
      </Btn>
    </div>
  );
}

/** Builds the list params, leaving out what is empty. */
export function filterParams(f: DateFilter, search: string, page: number) {
  return {
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(f.dateFrom ? { dateFrom: f.dateFrom } : {}),
    ...(f.dateTo ? { dateTo: f.dateTo } : {}),
    page,
  };
}

/** Who sent the request, when, and — once decided — who decided it, when and where. Same text in Tərəzi and Mərkəzi Anbar. */
export function RequestHistory({ request }: { request: BotRequest }) {
  const lines: { key: string; text: string; at: string }[] = [
    { key: "created", text: t("bot.hist.created", { name: senderName(request.sender) }), at: String(request.createdAt) },
  ];
  const stages = (request.approvals ?? []).filter(a => a.role !== "requester" && a.decidedAt && a.status !== "pending").sort((a,b) => String(a.decidedAt).localeCompare(String(b.decidedAt)));
  lines[0]!.text += " (WhatsApp-da)";
  for (const a of stages) lines.push({ key: `approval-${a.numberId}`, at: String(a.decidedAt), text: `${a.status === "cancelled" ? "Ləğv etdi" : a.step === 2 ? "Yekun təsdiqlədi" : "Təsdiqlədi"} — ${a.position ? a.position + ", " : ""}${a.name} (WhatsApp-da)` });
  if (request.decidedAt && !stages.some(a => a.name === request.decidedByName && new Date(String(a.decidedAt)).getTime() === new Date(String(request.decidedAt)).getTime())) {
    lines.push({
      key: "decided",
      text: t(request.status === "approved" ? "bot.hist.approved" : "bot.hist.cancelled", {
        name: request.decidedByName ?? "—",
        via: request.decidedVia ? tk("bot.req.via", request.decidedVia) : "—",
      }),
      at: String(request.decidedAt),
    });
  }
  return (
    <div className="mt-3 border-t border-[#e7edf4] pt-3" data-testid="request-history">
      <div className="sb-label mb-2 text-[11.5px]">{t("bot.hist.title")}</div>
      <ul className="space-y-1 text-[12.5px]">
        {lines.map((l) => <li key={l.key} data-testid={`history-${l.key}`}><span className="text-[#60758e]">{fmtDT(l.at)}</span> · {l.text}</li>)}
      </ul>
    </div>
  );
}
