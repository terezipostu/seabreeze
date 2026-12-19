import { useRef, useState } from "react";
import { Link } from "wouter";
import { AlertTriangle, Cable, RefreshCw, Scale } from "lucide-react";
import { checkOfficial } from "@workspace/scale";
import { ScaleReadError, scaleLink, useScaleLink, type LinkSnapshot, type TakenReading, type WeighingKind } from "@/lib/scale";
import { useScaleConnection } from "@/lib/scale-connection";
import { useAuth } from "@/lib/auth";
import { fmtKg, fmtTime } from "@/lib/format";
import { t, tk } from "@/i18n";
import { cn } from "@/lib/utils";

/** What the indicator bar shows for a state of the port and its latest line. */
export function describeLive(link: LinkSnapshot): { kg: number | null; state: string; tone: "ok" | "warn" | "off" } {
  if (link.status !== "open") return { kg: null, state: tk("scale.state", link.status), tone: "off" };
  const frame = link.frame;
  if (!frame) return { kg: null, state: t("scale.state.no_data"), tone: "off" };
  const check = checkOfficial(frame);
  const kg = frame.type === "weight" ? frame.weightKg : null;
  if (check.ok) return link.canRead
    ? { kg, state: t("scale.state.stable"), tone: "ok" }
    : { kg, state: t("scale.state.unstable"), tone: "warn" };
  return { kg, state: tk("scale.state", check.reason), tone: "warn" };
}

/** The port states the operator has to do something about, with the sentence that says what. */
const NEEDS_ACTION = new Set(["unsupported", "no_port", "busy", "lost"]);

/**
 * The indicator as it is right now: its number and whether that number could
 * be taken. Shown next to every «Tərəzidən oxu» button, so the operator sees
 * the same thing the button will get.
 */
export function LiveIndicator({ large, className }: { large?: boolean; className?: string }) {
  const link = useScaleLink();
  const live = describeLive(link);
  return (
    <div className={className} data-testid="scale-live" data-status={link.status}>
      <div className={cn("flex items-center justify-between gap-3 rounded-md border px-3", large ? "py-4" : "py-2", live.tone === "ok" ? "border-[#bedfd2] bg-[#f1faf5]" : live.tone === "warn" ? "border-[#f0dfb8] bg-[#fffaf0]" : "border-[#d9e2ec] bg-[#f4f7fb]")}>
        <div className="min-w-0">
          <div className="sb-label !text-[11px]">{t("scale.indicator")}</div>
          <div className={cn("mt-1 flex items-center gap-1.5 font-semibold", large ? "text-[12px]" : "text-[10.5px]", live.tone === "ok" ? "text-[#227856]" : live.tone === "warn" ? "text-[#8a5f12]" : "text-[#60758e]")} data-testid="scale-live-state">
            <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", live.tone === "ok" ? "bg-[#2f9a72]" : live.tone === "warn" ? "bg-[#d19a2a]" : "bg-[#9fb0c3]")} />
            {live.state}
          </div>
        </div>
        <div className={cn("whitespace-nowrap text-right font-bold tracking-[-.6px]", large ? "text-[44px] leading-none" : "text-[22px]", live.kg == null && "text-[#a9b7c7]")}>
          <span data-testid="scale-live-kg">{live.kg == null ? "—" : fmtKg(live.kg)}</span>
          <span className={cn("ml-1 font-semibold tracking-normal text-[#7b8ea6]", large ? "text-[14px]" : "text-[10px]")}>{t("common.kg")}</span>
        </div>
      </div>
      {NEEDS_ACTION.has(link.status) && (
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 text-[10.5px] text-[#8a5f12]" data-testid="scale-live-problem">{tk("scale.refuse", link.status)}</p>
          {link.status === "no_port" && (
            <button type="button" onClick={() => void scaleLink.choosePort()} className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#c6daf3] bg-white px-2.5 text-[10.5px] font-semibold text-[#1763c5] hover:bg-[#eef5fe]" data-testid="button-scale-choose-port">
              <Cable size={12} />{t("scale.choosePort")}
            </button>
          )}
          {(link.status === "busy" || link.status === "lost") && (
            <button type="button" onClick={() => void scaleLink.reconnect()} className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#c6daf3] bg-white px-2.5 text-[10.5px] font-semibold text-[#1763c5] hover:bg-[#eef5fe]" data-testid="button-scale-reconnect">
              <RefreshCw size={12} />{t("scale.reconnect")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Whether an official weight may be taken at all: the connection has to be
 * confirmed at the post first. Also opens the port (see `useScaleConnection`).
 */
export function useScaleReady(): { unconfirmed: boolean } {
  const conn = useScaleConnection();
  return { unconfirmed: !!conn.data && !conn.data.confirmedAt };
}

/** Shown instead of a silent refusal while the connection has not been confirmed. */
export function UnconfirmedNotice() {
  const { can } = useAuth();
  return (
    <div className="rounded-md border border-[#f0dfb8] bg-[#fff8e8] px-3 py-2 text-[10.5px] text-[#8a5f12]" data-testid="notice-scale-unconfirmed">
      <p className="flex items-start gap-2"><AlertTriangle size={13} className="mt-px shrink-0" />{t("scale.unconfirmed")}</p>
      {can("scale.view") && (
        <Link href="/scale-connection" className="mt-1.5 inline-block font-semibold text-[#1e6fd9]" data-testid="link-scale-setup">{t("scale.setupLink")} →</Link>
      )}
    </div>
  );
}

type Props = {
  kind: WeighingKind;
  label: string;
  required?: boolean;
  /** The weight shown: the latest reading taken in this form, or the one the record already has. */
  value: number | null;
  /** The latest reading of this kind taken in this form. */
  reading: TakenReading | null;
  onRead: (r: TakenReading) => void;
  disabled?: boolean;
  /** Display the first weighing without offering another read. */
  locked?: boolean;
  error?: string;
  /** Shown under the field while nothing has been read in this form (e.g. "read at entry"). */
  hint?: string;
  testId: string;
};

/**
 * A weight that only the indicator can fill in. The button takes what the
 * indicator shows at that moment; when it cannot, the reason is shown and the
 * field keeps what it had.
 */
export function ScaleReadField({ kind, label, required, value, reading, onRead, disabled, locked, error, hint, testId }: Props) {
  const link = useScaleLink();
  const captured = useRef(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const blocked = !!disabled || !!locked || value != null || reading != null || !link.canRead;

  const read = () => {
    // Keep the guard synchronous even if two click events precede React's next render.
    if (blocked || captured.current) return;
    try {
      const sample = scaleLink.takeNow(kind, link);
      captured.current = true;
      onRead(sample);
    } catch (e) {
      captured.current = false;
      setRefusal(tk("scale.refuse", e instanceof ScaleReadError ? e.reason : "no_data"));
    }
  };

  const message = error ?? (reading || link.canRead ? null : refusal);
  const caption = t(kind === "gross" ? "rd.kind.gross" : "rd.kind.tare");
  const action = value == null ? t("scale.read") : caption;
  return (
    <div data-testid={`${testId}-field`}>
      <div className="sb-label mb-1 block !text-[11px]">
        {label} {required && <span className="text-[#1e6fd9]">*</span>}
      </div>
      <div className="flex items-stretch gap-2">
        <div
          className={cn(
            "flex h-[46px] min-w-0 flex-1 items-center justify-end rounded-md border bg-[#fcfdff] px-3 text-right text-[26px] font-semibold tracking-[-.6px]",
            message ? "border-[#c4554f]" : "border-[#cbdbee]",
            value == null && "text-[#a9b7c7]",
          )}
          data-testid={testId}
          aria-live="polite"
        >
          {value == null ? "—" : fmtKg(value)}
        </div>
        {!locked && (
          <button
            type="button"
            onClick={read}
            title={action}
            disabled={blocked}
            className={cn(
              "flex h-[46px] shrink-0 items-center gap-1.5 rounded-md px-3 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
              value == null ? "bg-[#1e6fd9] text-[#f6faff] enabled:hover:bg-[#185fbd]" : "border border-[#c6daf3] bg-white text-[#1763c5] hover:bg-[#eef5fe]",
            )}
            data-testid={`${testId}-read`}
          >
            <Scale size={14} />
            {caption}
          </button>
        )}
      </div>
      {message ? (
        <span className="mt-1 block text-[10.5px] text-[#b6463f]" data-testid={`${testId}-error`}>{message}</span>
      ) : reading ? (
        <span className="mt-1 block text-[10px] text-[#6e86a3]" data-testid={`${testId}-meta`}>
          {t("scale.readAt", { time: fmtTime(reading.readAt) })}
        </span>
      ) : (
        <span className="mt-1 block text-[10px] text-[#8a99aa]">{hint ?? t("scale.notRead")}</span>
      )}
    </div>
  );
}

/** The latest reading of a kind among the readings taken in a form. */
export function lastReading(readings: TakenReading[], kind: WeighingKind): TakenReading | null {
  for (let i = readings.length - 1; i >= 0; i--) if (readings[i]!.kind === kind) return readings[i]!;
  return null;
}
