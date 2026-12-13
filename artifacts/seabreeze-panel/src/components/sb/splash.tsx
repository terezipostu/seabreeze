import { useLayoutEffect } from "react";
import { t } from "@/i18n";

const logo = `${import.meta.env.BASE_URL}images/seabreeze-logo-alpha.png`;

// The session decision can arrive before the route module. Dismiss the
// brand layer when the destination (or a retry screen) actually mounts.
export function useEntryReady(ready = true) {
  useLayoutEffect(() => {
    if (ready) document.getElementById("boot")?.dispatchEvent(new Event("sb:ready"));
  }, [ready]);
}

export function Splash({ error, onRetry }: { error?: boolean; onRetry?: () => void }) {
  useEntryReady(!!error);
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#F3F7FC] px-6" data-testid="screen-splash">
      <div className="sb-enter flex flex-col items-center px-6 py-8">
        <img src={logo} alt="SeaBreeze Construction" width={720} height={226} className="sb-splash-logo h-[72px] w-auto" />
        <div className="mt-5 max-w-[320px] text-center text-[12.5px] font-semibold leading-snug text-[#687d97]">{t("app.name")}</div>
        {error ? (
          <div className="mt-4 text-center">
            <p className="text-[12.5px] text-[#a4413a]">{t("common.errorText")}</p>
            <button onClick={onRetry} className="mt-3 text-[12.5px] font-semibold text-[#1e6fd9]" data-testid="button-splash-retry">
              {t("common.retry")}
            </button>
          </div>
        ) : (
          <div className="mt-5 h-[3px] w-40 overflow-hidden rounded bg-[#e3ecf7]">
            <div className="sb-splash-progress h-full w-1/3 animate-[sb-slide_1.1s_ease-in-out_infinite] rounded bg-[#1e6fd9]" />
          </div>
        )}
      </div>
      <style>{`@keyframes sb-slide{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}`}</style>
    </div>
  );
}
