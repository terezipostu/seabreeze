import { useLocation } from "wouter";

export const TV_PATH = "/tv";

/** What the wall screen is told when it is opened from a screen of the panel: where to go back to. */
export type TvOrigin = { from: string };

/**
 * Opens the wall screen from a button. Full screen is asked for here, inside
 * the click itself — a browser refuses it once the click is over. Where it is
 * refused (an embedded preview, an old browser) the screen opens in the
 * window and offers its own «Tam ekran» button.
 */
export function useOpenTv(): () => void {
  const [location, go] = useLocation();
  return () => {
    const root = document.documentElement;
    if (!document.fullscreenElement && typeof root.requestFullscreen === "function") {
      void root.requestFullscreen().catch(() => undefined);
    }
    go(TV_PATH, { state: { from: location } satisfies TvOrigin });
  };
}
