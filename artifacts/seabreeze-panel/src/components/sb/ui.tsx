import { useReadIntent, type PrepareRead } from "@/lib/use-read-intent";
import { DateTimeField } from "./date-time-field";
import { useRef, type ReactNode, type ComponentPropsWithRef } from "react";
import { Link } from "wouter";
import { AlertTriangle, ChevronLeft, ChevronRight, Inbox, RotateCw } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

type BtnProps = Pick<ComponentPropsWithRef<"button">,
  "onPointerEnter" | "onFocus" | "onPointerLeave" | "onPointerDown" | "onBlur" | "onKeyDown"
> & {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "default" | "danger" | "ghost";
  type?: "button" | "submit";
  className?: string;
  disabled?: boolean;
  testId?: string;
  title?: string;
  expanded?: boolean;
};

export function btnClass(variant: BtnProps["variant"] = "default", className = "") {
  const v =
    variant === "primary"
      ? "border-[#1e6fd9] bg-[#1E6FD9] text-[#f8fbff] hover:bg-[#185fbd]"
      : variant === "danger"
        ? "border-[#ecc9c6] bg-[#fdf4f3] text-[#b0463f] hover:bg-[#fbe8e6]"
        : variant === "ghost"
          ? "border-transparent bg-transparent text-[#30465f] hover:bg-[#eaf2fc]"
          : "border-[#d7e1ed] bg-[#fcfdff] text-[#30465f] hover:bg-[#eaf2fc]";
  return cn(
    "sb-command inline-flex h-8 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md border px-3 text-[12.5px] font-semibold transition-colors active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50",
    v,
    className,
  );
}

export function Btn({ children, onClick, variant = "default", type = "button", className, disabled, testId, title, expanded, ...intent }: BtnProps) {
  return (
    <button {...intent} type={type} title={title} aria-expanded={expanded} disabled={disabled} onClick={onClick} data-testid={testId} className={btnClass(variant, className)}>
      {children}
    </button>
  );
}

export function LinkBtn({ href, children, variant = "default", className, testId }: { href: string; children: ReactNode; variant?: BtnProps["variant"]; className?: string; testId?: string }) {
  return (
    <Link href={href} data-testid={testId} className={btnClass(variant, className)}>
      {children}
    </Link>
  );
}

export function Section({ title, extra, children, className = "", testId }: { title: ReactNode; extra?: ReactNode; children: ReactNode; className?: string; testId?: string }) {
  return (
    <section className={cn("sb-card flex flex-col", className)} data-testid={testId}>
      <div className="sb-section-head flex items-center justify-between gap-2 px-4 py-3">
        <h2 className="sb-section">{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

const statusTone: Record<string, string> = {
  active: "bg-[#e5f4ee] text-[#26775e]",
  cancelled: "bg-[#fbeceb] text-[#b65a54]",
  pending_check: "bg-[#fff3db] text-[#9b6b14]",
  archive_import: "bg-[#edf0f5] text-[#6a7d93]",
  pending: "bg-[#fff3db] text-[#9b6b14]",
  approved: "bg-[#e5f4ee] text-[#26775e]",
  rejected: "bg-[#fbeceb] text-[#b65a54]",
  onsite: "bg-[#e4effe] text-[#1763c5]",
};

export function Pill({ tone, children, testId }: { tone: string; children: ReactNode; testId?: string }) {
  return (
    <span data-testid={testId} className={cn("inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11.5px] font-medium leading-none", statusTone[tone] ?? statusTone.archive_import)}>
      {children}
    </span>
  );
}

export function Field({ label, required, span = "", children, error, hint }: { label: ReactNode; required?: boolean; span?: string; children: ReactNode; error?: string; hint?: ReactNode }) {
  return (
    <label className={cn("block min-w-0", span)}>
      <span className="sb-label mb-1 block">
        {label}
        {required && <span className="ml-1 text-[#1e6fd9]">*</span>}
      </span>
      {children}
      {error && <span className="mt-1 block text-[11.5px] text-[#b6463f]">{error}</span>}
      {hint && !error && <span className="mt-1 block text-[11.5px] text-[#7a8da4]">{hint}</span>}
    </label>
  );
}

export function Input(props: ComponentPropsWithRef<"input">) {
  const className = cn("sb-input", props.className);
  const kind = (["date", "time", "datetime-local"] as const).find(type => type === props.type);
  if (kind) {
    return <DateTimeField {...props} type={kind} className={className} />;
  }
  return <input {...props} className={className} />;
}

export function FormGroup({ number, title, children, extra }: { number: string; title: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section className="sb-card p-3">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="flex h-5 w-5 items-center justify-center rounded bg-[#e9f1fc] text-[10px] font-bold text-[#1e6fd9]">{number}</span>
        <h2 className="text-[12.5px] font-bold">{title}</h2>
        {extra && <div className="ml-auto">{extra}</div>}
      </div>
      {children}
    </section>
  );
}

export function Page({ title, sub, actions, children }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="sb-enter">
      <div className="sb-page-head mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-[25px] font-bold leading-8 tracking-[-.7px] sm:text-[27px]" data-testid="text-page-title">{title}</h1>
          {sub && <p className="mt-0.5 text-[12.5px] text-[#73849a]">{sub}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export function EmptyState({ title, text, icon, action }: { title: string; text?: string; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center" data-testid="state-empty">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-[#d7e5f7] bg-[#eef4fd] text-[#6f93c4]">
        {icon ?? <Inbox size={20} strokeWidth={1.6} />}
      </div>
      <b className="text-[14.5px]">{title}</b>
      {text && <p className="mt-1.5 max-w-[360px] text-[12.5px] text-[#788da7]">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ onRetry, text }: { onRetry?: () => void; text?: string }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center" data-testid="state-error">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-[#f0d6d3] bg-[#fdf3f2] text-[#b65a54]">
        <AlertTriangle size={20} strokeWidth={1.6} />
      </div>
      <b className="text-[14.5px]">{t("common.errorTitle")}</b>
      <p className="mt-1.5 text-[12.5px] text-[#788da7]">{text ?? t("common.errorText")}</p>
      {onRetry && (
        <Btn className="mt-4" onClick={onRetry} testId="button-retry">
          <RotateCw size={13} />
          {t("common.retry")}
        </Btn>
      )}
    </div>
  );
}

export { SkeletonRows } from "./motion-skeleton";
export { SkeletonBlock } from "@/components/ui/skeleton";

/** `summary` replaces the left-hand line where the rows are not records (a report counts rows). */
export function Pager({ page, pageSize, total, shown, onPage, onPrepare, summary }: { onPrepare?: PrepareRead<number>; page: number; pageSize: number; total: number; shown: number; onPage: (p: number) => void; summary?: string }) {
  const footer = useRef<HTMLElement>(null);
  const go = (next: number) => {
    // Only explicit paging starts at the top of the list. Refresh and Back
    // keep the existing per-page view memory.
    if (window.matchMedia("(max-width: 63.999rem)").matches) {
      const list = footer.current?.closest("section, .sb-card");
      const start = list?.querySelector("table, [role=list]") ?? list;
      if (start && start.getBoundingClientRect().top < 0) start.scrollIntoView({ block: "start" });
    }
    onPage(next);
  };
  const intent = useReadIntent(onPrepare);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <footer ref={footer} className="sb-pager flex flex-wrap items-center justify-between gap-2 border-t border-[#dce5ef] px-4 py-2.5 text-[11.5px] text-[#798da5]">
      <span data-testid="text-paging">{summary ?? t("common.pageOf", { shown, total })}</span>
      <div className="flex items-center gap-2">
        <Btn className="h-7 px-2" {...intent(page - 1, page <= 1)} disabled={page <= 1} title={t("common.prev")} onClick={() => go(page - 1)} testId="button-prev-page">
          <ChevronLeft size={13} />
        </Btn>
        <span className="rounded bg-[#e2edfc] px-2 py-1 font-semibold text-[#1e6fd9]">{t("common.page", { page, pages })}</span>
        <Btn className="h-7 px-2" {...intent(page + 1, page >= pages)} disabled={page >= pages} title={t("common.next")} onClick={() => go(page + 1)} testId="button-next-page">
          <ChevronRight size={13} />
        </Btn>
      </div>
    </footer>
  );
}

export function Modal({ open, onClose, title, description, children, wide }: { open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; wide?: boolean }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={cn("border-[#dce5ef] bg-[#fcfdff] p-5 text-[#0b1f3a] sm:rounded-xl", wide ? "max-w-[720px]" : "max-w-[440px]")}>
        <DialogHeader>
          <DialogTitle className="text-[18px] font-bold tracking-[-.3px]">{title}</DialogTitle>
          {description && <DialogDescription className="text-[12.5px] text-[#6f8298]">{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function ModalFooter({ children }: { children: ReactNode }) {
  return <div className="sb-modal-footer mt-4 flex justify-end gap-2 border-t border-[#e3eaf3] pt-3">{children}</div>;
}

export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <div className="mt-3 flex items-start gap-2 rounded-md border border-[#f0d6d3] bg-[#fdf3f2] px-3 py-2 text-[12.5px] text-[#a4413a]" data-testid="text-form-error">
      <AlertTriangle size={13} className="mt-px shrink-0" />
      {message}
    </div>
  );
}

export function Stat({ label, value, tone, testId }: { label: string; value: ReactNode; tone?: "blue" | "amber" | "green"; testId?: string }) {
  return (
    <div className="flex items-center justify-between gap-2 px-4 py-1">
      <span className="text-[11.5px] text-[#70829a]">{label}</span>
      <b data-testid={testId} className={cn("text-[23.5px] tracking-[-.6px]", tone === "blue" && "text-[#1e6fd9]", tone === "amber" && "text-[#b08126]", tone === "green" && "text-[#26775e]")}>
        {value}
      </b>
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { key: T; label: ReactNode }[] }) {
  return (
    <div className="sb-filter-tabs mb-3 flex gap-5 overflow-x-auto border-b border-[#d6e1ee]">
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          aria-pressed={value === it.key}
          data-testid={`tab-${it.key}`}
          onClick={() => onChange(it.key)}
          className={cn("flex shrink-0 items-center gap-2 border-b-2 pb-2 text-[13.5px] font-semibold transition-colors", value === it.key ? "border-[#1e6fd9] text-[#1e6fd9]" : "border-transparent text-[#75879d] hover:text-[#30465f]")}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

export function KV({ label, value, testId }: { label: string; value: ReactNode; testId?: string }) {
  return (
    <div className="min-w-0">
      <div className="sb-label text-[11.5px]">{label}</div>
      <div className="mt-0.5 truncate text-[13.5px] font-semibold" data-testid={testId}>{value ?? "—"}</div>
    </div>
  );
}
