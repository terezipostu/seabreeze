import { Link } from "wouter";
import { CloudOff, CloudUpload } from "lucide-react";
import { useAuth } from "@/lib/auth";
import type { LocalTrip } from "@/lib/offline/local-trip";
import { useOffline } from "@/lib/offline/hooks";
import { offline } from "@/lib/offline/runtime";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

/**
 * The line under the header that says how the panel stands with the server:
 * «oflayn» while it cannot be reached, and how many records made on this
 * computer still wait to be sent. With the server
 * reachable and nothing waiting there is no line at all.
 */
export function OfflineStrip({ trips }: { trips: readonly LocalTrip[] }) {
  const { session, tracksTrips } = useAuth();
  const { online, sending, usable } = useOffline();
  const pending = trips.filter((x) => x.state === "pending").length;
  // Only the signed-in user's own records can be sent from this session.
  const canSend = trips.some((x) => x.ops.some((o) => o.state === "pending" && o.userId === session.user.id));

  if (online && !pending) return null;

  const waitingLink = (label: string) =>
    tracksTrips && (
      <Link href="/waiting" className="shrink-0 rounded border border-current/25 px-2 py-1 text-[12px] font-bold hover:bg-white/50" data-testid="link-strip-waiting">
        {label}
      </Link>
    );

  if (!online) {
    return (
      <div className="no-print flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[#ecd9a8] bg-[#fff6dd] px-4 py-2 text-[12.5px] text-[#7a5410] sm:px-6" role="status" data-testid="strip-offline" data-state="offline">
        <CloudOff size={15} className="shrink-0" />
        <span className="min-w-0 flex-1 font-semibold">{t(usable ? "off.strip.offline" : "off.strip.offlineNoStore")}</span>
        {usable && waitingLink(t("off.strip.waiting", { n: pending }))}
      </div>
    );
  }

  return (
    <div
      className={cn("no-print flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2 text-[12.5px] sm:px-6", "border-[#cfe0f6] bg-[#edf4fe] text-[#1f5aa8]")}
      role="status"
      data-testid="strip-offline"
      data-state={sending ? "sending" : "pending"}
    >
      <CloudUpload size={15} className="shrink-0" />
      <span className="min-w-0 flex-1 font-semibold" data-testid="text-strip-count">
        {sending ? t("off.strip.sending", { n: pending }) : t("off.strip.pending", { n: pending })}
      </span>
      {canSend && !sending && (
        <button type="button" onClick={() => void offline.syncNow()} className="shrink-0 rounded border border-current/25 px-2 py-1 text-[12px] font-bold hover:bg-white/50" data-testid="button-strip-send">
          {t("off.strip.sendNow")}
        </button>
      )}
      {waitingLink(t("off.strip.open"))}
    </div>
  );
}
